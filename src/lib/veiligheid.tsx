import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from './supabase'
import { t } from './taal'
import type { Factuur } from './types'

/** Kolommen die de database na elke wijziging opnieuw berekent (IBAN- en duplicaatcontrole). */
export const VEILIGHEID_KOLOMMEN =
  'iban_status, iban_referentie, iban_vrijgegeven_op, iban_gebeld_met, iban_vrijgave_notitie, dubbel_status, dubbel_van, dubbel_info, dubbel_vrijgegeven_op, dubbel_vrijgave_reden'

export interface Veiligheidsinstelling {
  sleutel: string
  naam: string
  omschrijving: string
  aan: boolean
  volgorde: number
  bijgewerkt_op: string | null
  bijgewerkt_door_naam: string | null
  reden: string | null
}

/** Welke controles aan staan. Een onbekende sleutel telt als aan (veilig standaard). */
export type Veiligheid = Record<string, boolean>

// eslint-disable-next-line react-refresh/only-export-components
export function useVeiligheid() {
  const [veiligheid, setVeiligheid] = useState<Veiligheid>({})
  useEffect(() => {
    let actueel = true
    db()
      .from('veiligheidsinstellingen')
      .select('sleutel, aan')
      .then(({ data }) => {
        if (!actueel || !data) return
        setVeiligheid(Object.fromEntries((data as { sleutel: string; aan: boolean }[]).map((r) => [r.sleutel, r.aan])))
      })
    return () => {
      actueel = false
    }
  }, [])
  return veiligheid
}

// eslint-disable-next-line react-refresh/only-export-components
export const staatAan = (v: Veiligheid, sleutel: string) => v[sleutel] !== false

/** Toont de IBAN- en duplicaatmelding van een factuur met de knoppen om ze vrij te geven. */
export function VeiligheidsPaneel({
  factuur,
  veiligheid,
  bewerkbaar,
  onGewijzigd,
}: {
  factuur: Factuur
  veiligheid: Veiligheid
  bewerkbaar: boolean
  onGewijzigd: () => void
}) {
  const ibanRood = staatAan(veiligheid, 'iban_controle') && (factuur.iban_status === 'afwijkend' || factuur.iban_status === 'ongeldig')
  const ibanInfo = staatAan(veiligheid, 'iban_controle') && factuur.iban_status === 'vrijgegeven'
  const dubbelAan =
    (factuur.dubbel_status === 'nummer' && staatAan(veiligheid, 'duplicaat_nummer')) ||
    (factuur.dubbel_status === 'bijna' && staatAan(veiligheid, 'duplicaat_bijna'))
  const dubbelRood = dubbelAan && factuur.dubbel_status === 'nummer' && !factuur.dubbel_vrijgegeven_op
  const toon = ibanRood || ibanInfo || dubbelAan
  if (!toon) return null

  return (
    <div className="veiligheid-paneel">
      {(ibanRood || ibanInfo) && (
        <div className={`melding ${ibanRood ? 'fout-vlak' : 'let-op-vlak'}`}>
          <strong>{t('IBAN-controle')}</strong>
          {factuur.iban_status === 'ongeldig' && (
            <p>{t('Het IBAN op de factuur ({iban}) is geen geldig IBAN. Controleer het op de PDF en pas het aan, of wijs de factuur af.', { iban: factuur.leverancier_iban ?? '' })}</p>
          )}
          {factuur.iban_status === 'afwijkend' && (
            <>
              <p>
                {t('Het IBAN op de factuur wijkt af van het bekende IBAN van deze leverancier.')}
              </p>
              <dl className="veiligheid-iban">
                <dt>{t('Op de factuur')}</dt>
                <dd>{factuur.leverancier_iban}</dd>
                <dt>{t('Bekend')}</dt>
                <dd>{factuur.iban_referentie}</dd>
              </dl>
              <p className="klein">
                {t('Bel de leverancier op een telefoonnummer uit BC of van eerdere correspondentie (niet uit deze mail of PDF) en vraag of het IBAN echt gewijzigd is.')}
              </p>
              {bewerkbaar && <IbanVrijgeven factuurId={factuur.id} nieuw={factuur.leverancier_iban ?? ''} oud={factuur.iban_referentie ?? ''} onKlaar={onGewijzigd} />}
            </>
          )}
          {factuur.iban_status === 'vrijgegeven' && (
            <p>
              {t('IBAN-wijziging vrijgegeven (telefonisch bevestigd met {naam}): {notitie}', {
                naam: factuur.iban_gebeld_met ?? '?',
                notitie: factuur.iban_vrijgave_notitie ?? '',
              })}
            </p>
          )}
        </div>
      )}

      {dubbelAan && (
        <div className={`melding ${dubbelRood ? 'fout-vlak' : 'let-op-vlak'}`}>
          <strong>{factuur.dubbel_status === 'nummer' ? t('Dubbele factuur') : t('Mogelijk dubbele factuur')}</strong>
          <p>{factuur.dubbel_info}</p>
          {factuur.dubbel_vrijgegeven_op ? (
            <p className="klein">{t('Vrijgegeven, reden: {reden}', { reden: factuur.dubbel_vrijgave_reden ?? '' })}</p>
          ) : (
            bewerkbaar && <DubbelVrijgeven factuurId={factuur.id} ernstig={factuur.dubbel_status === 'nummer'} onKlaar={onGewijzigd} />
          )}
        </div>
      )}
    </div>
  )
}

function IbanVrijgeven({ factuurId, nieuw, oud, onKlaar }: { factuurId: string; nieuw: string; oud: string; onKlaar: () => void }) {
  const venster = useRef<HTMLDialogElement>(null)
  const [gebeldMet, setGebeldMet] = useState('')
  const [notitie, setNotitie] = useState('')
  const [bevestigd, setBevestigd] = useState(false)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)

  const openen = useCallback(() => {
    setGebeldMet('')
    setNotitie('')
    setBevestigd(false)
    setFout(null)
    venster.current?.showModal()
  }, [])

  async function vrijgeven() {
    setBezig(true)
    setFout(null)
    const { error } = await db().rpc('iban_vrijgeven', { p_factuur: factuurId, p_gebeld_met: gebeldMet, p_notitie: notitie })
    setBezig(false)
    if (error) return setFout(error.message)
    venster.current?.close()
    onKlaar()
  }

  const kan = bevestigd && gebeldMet.trim() !== '' && notitie.trim() !== '' && !bezig

  return (
    <>
      <button type="button" onClick={openen}>{t('IBAN-wijziging vrijgeven…')}</button>
      <dialog ref={venster} className="venster" aria-labelledby="iban-vrijgeven-titel" onCancel={(e) => bezig && e.preventDefault()}>
        <form onSubmit={(e) => { e.preventDefault(); void vrijgeven() }}>
          <h2 id="iban-vrijgeven-titel">{t('IBAN-wijziging vrijgeven')}</h2>
          <dl className="veiligheid-iban">
            <dt>{t('Nieuw IBAN')}</dt>
            <dd>{nieuw}</dd>
            <dt>{t('Bekend IBAN')}</dt>
            <dd>{oud}</dd>
          </dl>
          <label>
            {t('Gesproken met')}
            <input value={gebeldMet} onChange={(e) => setGebeldMet(e.target.value)} placeholder={t('Naam en functie bij de leverancier')} />
          </label>
          <label>
            {t('Notitie')}
            <textarea
              rows={3}
              value={notitie}
              onChange={(e) => setNotitie(e.target.value)}
              placeholder={t('Gebruikt telefoonnummer en reden van de wijziging')}
            />
          </label>
          <label className="rij-vinkje">
            <input type="checkbox" checked={bevestigd} onChange={(e) => setBevestigd(e.target.checked)} />
            <span>
              {t('Ik heb het nieuwe IBAN telefonisch bevestigd via een telefoonnummer uit BC of eerdere correspondentie, niet uit de mail of PDF.')}
            </span>
          </label>
          {fout && <p className="fout klein">{fout}</p>}
          <div className="venster-knoppen">
            <button type="button" onClick={() => venster.current?.close()} disabled={bezig}>{t('Annuleren')}</button>
            <button type="submit" className="primair" disabled={!kan}>{bezig ? t('Bezig…') : t('Vrijgeven')}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

function DubbelVrijgeven({ factuurId, ernstig, onKlaar }: { factuurId: string; ernstig: boolean; onKlaar: () => void }) {
  const venster = useRef<HTMLDialogElement>(null)
  const [reden, setReden] = useState('')
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)

  async function vrijgeven() {
    setBezig(true)
    setFout(null)
    const { error } = await db().rpc('dubbel_vrijgeven', { p_factuur: factuurId, p_reden: reden })
    setBezig(false)
    if (error) return setFout(error.message)
    venster.current?.close()
    onKlaar()
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setReden('')
          setFout(null)
          venster.current?.showModal()
        }}
      >
        {ernstig ? t('Geen duplicaat: vrijgeven…') : t('Geen duplicaat…')}
      </button>
      <dialog ref={venster} className="venster" aria-labelledby="dubbel-vrijgeven-titel" onCancel={(e) => bezig && e.preventDefault()}>
        <form onSubmit={(e) => { e.preventDefault(); void vrijgeven() }}>
          <h2 id="dubbel-vrijgeven-titel">{t('Geen duplicaat')}</h2>
          <p className="stil klein">{t('Leg vast waarom deze factuur geen dubbele factuur is (bijvoorbeeld: andere periode, deelfactuur of leverancier hergebruikt het nummer). Dit komt in de historie.')}</p>
          <label>
            {t('Reden')}
            <textarea rows={3} value={reden} onChange={(e) => setReden(e.target.value)} />
          </label>
          {fout && <p className="fout klein">{fout}</p>}
          <div className="venster-knoppen">
            <button type="button" onClick={() => venster.current?.close()} disabled={bezig}>{t('Annuleren')}</button>
            <button type="submit" className="primair" disabled={bezig || reden.trim() === ''}>{bezig ? t('Bezig…') : t('Vrijgeven')}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}
