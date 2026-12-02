import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from '../lib/supabase'
import { datum } from '../lib/format'
import { t } from '../lib/taal'
import type { Veiligheidsinstelling } from '../lib/veiligheid'

interface LogRij {
  id: number
  sleutel: string
  aan: boolean
  reden: string | null
  door_naam: string | null
  tijdstip: string
}

/** Veiligheid (alleen beheerders): schakelaars voor de controles tegen fraude en dubbele facturen. */
export default function Veiligheid() {
  const [instellingen, setInstellingen] = useState<Veiligheidsinstelling[]>([])
  const [log, setLog] = useState<LogRij[]>([])
  const [laden, setLaden] = useState(true)
  const [fout, setFout] = useState<string | null>(null)
  const [uitzetten, setUitzetten] = useState<Veiligheidsinstelling | null>(null)
  const [reden, setReden] = useState('')
  const [bezig, setBezig] = useState(false)
  const venster = useRef<HTMLDialogElement>(null)

  const laad = useCallback(async () => {
    const [i, l] = await Promise.all([
      db().from('veiligheidsinstellingen').select('*').order('volgorde'),
      db().from('veiligheidsinstellingen_log').select('*').order('tijdstip', { ascending: false }).limit(50),
    ])
    if (i.error) setFout(i.error.message)
    setInstellingen((i.data as Veiligheidsinstelling[]) ?? [])
    setLog((l.data as LogRij[]) ?? [])
    setLaden(false)
  }, [])

  useEffect(() => {
    void laad()
  }, [laad])

  async function zet(sleutel: string, aan: boolean, redenTekst: string | null) {
    setBezig(true)
    setFout(null)
    const { error } = await db().rpc('veiligheid_zetten', { p_sleutel: sleutel, p_aan: aan, p_reden: redenTekst })
    setBezig(false)
    if (error) return setFout(error.message)
    venster.current?.close()
    setUitzetten(null)
    await laad()
  }

  function wissel(i: Veiligheidsinstelling) {
    if (i.aan) {
      setUitzetten(i)
      setReden('')
      venster.current?.showModal()
    } else {
      void zet(i.sleutel, true, null)
    }
  }

  const naam = (sleutel: string) => instellingen.find((i) => i.sleutel === sleutel)?.naam ?? sleutel
  const moment = (iso: string) => `${datum(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}`

  return (
    <div className="instellingen veiligheid">
      <h2>{t('Veiligheid')}</h2>
      <p className="stil">
        {t('Controles tegen fraude en dubbele facturen. Een controle uitzetten kan alleen met een reden en wordt vastgelegd. De controle blijft de uitkomst berekenen, maar blokkeert of waarschuwt niet meer.')}
      </p>
      {fout && <p className="fout">{fout}</p>}
      {laden && <p className="stil">{t('Laden…')}</p>}

      <div className="veiligheid-lijst">
        {instellingen.map((i) => (
          <div key={i.sleutel} className={`veiligheid-rij ${i.aan ? '' : 'uit'}`}>
            <div className="veiligheid-tekst">
              <strong>{i.naam}</strong>
              <span className="stil klein">{i.omschrijving}</span>
              {i.bijgewerkt_op && (
                <span className="stil klein">
                  {t('Laatst gewijzigd: {moment} door {naam}', { moment: moment(i.bijgewerkt_op), naam: i.bijgewerkt_door_naam ?? '?' })}
                  {!i.aan && i.reden ? ` – ${t('reden: {reden}', { reden: i.reden })}` : ''}
                </span>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={i.aan}
              aria-label={i.naam}
              className={`schakel ${i.aan ? 'aan' : ''}`}
              disabled={bezig}
              onClick={() => wissel(i)}
            >
              <span className="schakel-bol" />
              <span className="schakel-tekst">{i.aan ? t('Aan') : t('Uit')}</span>
            </button>
          </div>
        ))}
      </div>

      <h3>{t('Wijzigingen')}</h3>
      {log.length === 0 ? (
        <p className="stil klein">{t('Nog geen wijzigingen.')}</p>
      ) : (
        <table className="veiligheid-log">
          <thead>
            <tr>
              <th>{t('Moment')}</th>
              <th>{t('Controle')}</th>
              <th>{t('Nieuwe stand')}</th>
              <th>{t('Door')}</th>
              <th>{t('Reden')}</th>
            </tr>
          </thead>
          <tbody>
            {log.map((r) => (
              <tr key={r.id}>
                <td>{moment(r.tijdstip)}</td>
                <td>{naam(r.sleutel)}</td>
                <td>{r.aan ? t('Aan') : t('Uit')}</td>
                <td>{r.door_naam ?? '?'}</td>
                <td>{r.reden ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <dialog ref={venster} className="venster" aria-labelledby="veiligheid-uit-titel" onCancel={(e) => bezig && e.preventDefault()} onClose={() => setUitzetten(null)}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (uitzetten) void zet(uitzetten.sleutel, false, reden)
          }}
        >
          <h2 id="veiligheid-uit-titel">{t('Controle uitzetten')}</h2>
          <p>{uitzetten?.naam}</p>
          <p className="stil klein">{t('Zonder deze controle kan een afwijkend IBAN of een dubbele factuur ongemerkt worden verwerkt. Geef een reden op; die wordt vastgelegd.')}</p>
          <label>
            {t('Reden')}
            <textarea rows={3} value={reden} onChange={(e) => setReden(e.target.value)} />
          </label>
          <div className="venster-knoppen">
            <button type="button" onClick={() => venster.current?.close()} disabled={bezig}>{t('Annuleren')}</button>
            <button type="submit" className="primair" disabled={bezig || reden.trim() === ''}>{bezig ? t('Bezig…') : t('Uitzetten')}</button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
