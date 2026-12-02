import { useCallback, useEffect, useMemo, useState } from 'react'
import { db } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useAdministratie } from '../lib/administratie'
import { RekeningKeuze } from '../lib/grootboek'
import { datum } from '../lib/format'
import type { Aanbeveling, CodeerModus, Grootboekrekening } from '../lib/types'
import { t } from '../lib/taal'

type Tab = 'zeker' | 'twijfel' | 'weinig' | 'negeren' | 'aan' | 'alle'

const TAB_LABEL: Record<Tab, string> = {
  get zeker() { return t('Aanbevolen') },
  get twijfel() { return t('Meerdere rekeningen') },
  get weinig() { return t('Te weinig historie') },
  get negeren() { return t('Eenmalig / intercompany') },
  get aan() { return t('Aangezet') },
  get alle() { return t('Alle') },
}

const MODUS_LABEL: Record<CodeerModus, string> = {
  get uit() { return t('Niet invullen') },
  get voorstellen() { return t('Voorstellen') },
  get automatisch() { return t('Automatisch invullen') },
}

const ZEKERHEID_UITLEG: Record<Aanbeveling['zekerheid'], string> = {
  get zeker() { return t('Eén rekening in minstens 80% van de regels, en minstens 3 boekingen') },
  get twijfel() { return t('Meerdere rekeningen in gebruik: kies zelf, of laat de leverancier uit') },
  get weinig() { return t('Minder dan 3 boekingen: nog te weinig om op te vertrouwen') },
  get negeren() { return t('Eenmalige crediteur of intercompany: geen vaste rekening') },
}

const sleutel = (a: Pick<Aanbeveling, 'bc_bedrijf' | 'bc_crediteur_nr'>) => `${a.bc_bedrijf}|${a.bc_crediteur_nr}`

/** Voorstellen voor automatisch invullen van het grootboek: bekijken, aanzetten, aanpassen en zien of het leert. */
export default function Codering() {
  const { magWijzigen } = useAuth()
  const { inSelectie, naam } = useAdministratie()

  const [rijen, setRijen] = useState<Aanbeveling[]>([])
  const [rekeningen, setRekeningen] = useState<Grootboekrekening[]>([])
  const [tab, setTab] = useState<Tab>('zeker')
  const [zoek, setZoek] = useState('')
  const [laden, setLaden] = useState(true)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [melding, setMelding] = useState<string | null>(null)
  const [wijzig, setWijzig] = useState<string | null>(null)

  const laad = useCallback(async () => {
    const [a, g] = await Promise.all([
      db().from('codering_aanbevelingen').select('*').order('totaal', { ascending: false }).limit(3000),
      db()
        .from('grootboekrekeningen')
        .select('bc_bedrijf, nr, naam, categorie, type, direct_posting, geblokkeerd')
        .eq('type', 'Posting')
        .eq('direct_posting', true)
        .eq('geblokkeerd', false)
        .order('nr')
        .limit(5000),
    ])
    setFout(a.error?.message ?? g.error?.message ?? null)
    setRijen((a.data as Aanbeveling[]) ?? [])
    setRekeningen((g.data as Grootboekrekening[]) ?? [])
    setLaden(false)
  }, [])

  useEffect(() => {
    laad()
  }, [laad])

  const inBedrijf = useMemo(() => rijen.filter((r) => inSelectie(r.bc_bedrijf)), [rijen, inSelectie])

  const rekeningNaam = useCallback(
    (bedrijf: string, nr: string | null) => {
      if (!nr) return ''
      return rekeningen.find((r) => r.bc_bedrijf === bedrijf && r.nr === nr)?.naam ?? ''
    },
    [rekeningen],
  )

  const telling = useMemo(() => {
    const t: Record<Tab, number> = { zeker: 0, twijfel: 0, weinig: 0, negeren: 0, aan: 0, alle: inBedrijf.length }
    for (const r of inBedrijf) {
      if (r.ingesteld_modus && r.ingesteld_modus !== 'uit') t.aan++
      // wat al is ingesteld staat niet meer bij 'Aanbevolen'
      if (!r.ingesteld_modus) t[r.zekerheid]++
    }
    return t
  }, [inBedrijf])

  const resultaat = useMemo(() => {
    let overgenomen = 0
    let gecorrigeerd = 0
    for (const r of inBedrijf) {
      overgenomen += r.overgenomen
      gecorrigeerd += r.gecorrigeerd
    }
    const totaal = overgenomen + gecorrigeerd
    return { overgenomen, gecorrigeerd, totaal, pct: totaal ? Math.round((overgenomen / totaal) * 100) : null }
  }, [inBedrijf])

  const zichtbaar = useMemo(() => {
    const z = zoek.trim().toLowerCase()
    return inBedrijf.filter((r) => {
      if (tab === 'aan') {
        if (!r.ingesteld_modus || r.ingesteld_modus === 'uit') return false
      } else if (tab !== 'alle') {
        if (r.ingesteld_modus || r.zekerheid !== tab) return false
      }
      if (z && !`${r.crediteur_naam ?? ''} ${r.bc_crediteur_nr} ${r.aanbevolen} ${r.rekening_naam ?? ''}`.toLowerCase().includes(z)) return false
      return true
    })
  }, [inBedrijf, tab, zoek])

  const klaarVoorBulk = useMemo(() => inBedrijf.filter((r) => !r.ingesteld_modus && r.zekerheid === 'zeker' && r.geldig), [inBedrijf])

  async function bewaar(items: { bc_bedrijf: string; bc_crediteur_nr: string; grootboekrekening: string | null; modus: CodeerModus }[], tekst: string) {
    setBezig(true)
    setFout(null)
    setMelding(null)
    const { error } = await db().from('codeerregels').upsert(items, { onConflict: 'bc_bedrijf,bc_crediteur_nr' })
    setBezig(false)
    if (error) return setFout(error.message)
    setMelding(tekst)
    setWijzig(null)
    await laad()
  }

  const aanzetten = (r: Aanbeveling, rekening = r.aanbevolen, modus: CodeerModus = 'voorstellen') =>
    bewaar(
      [{ bc_bedrijf: r.bc_bedrijf, bc_crediteur_nr: r.bc_crediteur_nr, grootboekrekening: rekening, modus }],
      t('{a}: {b} met {rekening}', { a: r.crediteur_naam ?? r.bc_crediteur_nr, b: MODUS_LABEL[modus].toLowerCase(), rekening }),
    )

  const negeren = (r: Aanbeveling) =>
    bewaar(
      [{ bc_bedrijf: r.bc_bedrijf, bc_crediteur_nr: r.bc_crediteur_nr, grootboekrekening: null, modus: 'uit' }],
      t('{a}: wordt niet automatisch ingevuld', { a: r.crediteur_naam ?? r.bc_crediteur_nr }),
    )

  async function verwijder(r: Aanbeveling) {
    setBezig(true)
    const { error } = await db().from('codeerregels').delete().eq('bc_bedrijf', r.bc_bedrijf).eq('bc_crediteur_nr', r.bc_crediteur_nr)
    setBezig(false)
    if (error) return setFout(error.message)
    setMelding(t('{a}: terug naar niet ingesteld', { a: r.crediteur_naam ?? r.bc_crediteur_nr }))
    await laad()
  }

  function alleZekereAanzetten() {
    if (klaarVoorBulk.length === 0) return
    const ok = window.confirm(
      t('{length} leveranciers aanzetten op \'Voorstellen\'? De rekening wordt dan alvast ingevuld op nieuwe facturen, jij blijft ze controleren.', { length: klaarVoorBulk.length }),
    )
    if (!ok) return
    bewaar(
      klaarVoorBulk.map((r) => ({ bc_bedrijf: r.bc_bedrijf, bc_crediteur_nr: r.bc_crediteur_nr, grootboekrekening: r.aanbevolen, modus: 'voorstellen' as const })),
      t('{length} leveranciers aangezet op voorstellen', { length: klaarVoorBulk.length }),
    )
  }

  function acties(r: Aanbeveling) {
    if (!magWijzigen) return null
    const huidig = r.ingesteld_rekening ?? r.aanbevolen
    if (wijzig === sleutel(r)) {
      return (
        <div className="acties">
          <div className="rekening-keuze">
            <RekeningKeuze
              rekeningen={rekeningen.filter((g) => g.bc_bedrijf === r.bc_bedrijf)}
              waarde={huidig}
              onChange={(nr) => nr && aanzetten(r, nr, r.ingesteld_modus && r.ingesteld_modus !== 'uit' ? r.ingesteld_modus : 'voorstellen')}
            />
          </div>
          <button onClick={() => setWijzig(null)}>{t('Annuleren')}</button>
        </div>
      )
    }
    if (!r.ingesteld_modus) {
      return (
        <div className="acties">
          <button className="primair" disabled={bezig || !r.geldig} title={r.geldig ? '' : t('Deze rekening bestaat niet meer, is geblokkeerd of niet boekbaar')} onClick={() => aanzetten(r)}>
            {t('Aanzetten')}
          </button>
          <button disabled={bezig} onClick={() => setWijzig(sleutel(r))}>{t('Wijzigen')}</button>
          <button disabled={bezig} onClick={() => negeren(r)}>{t('Negeren')}</button>
        </div>
      )
    }
    return (
      <div className="acties">
        {r.ingesteld_modus !== 'uit' && (
          <select
            aria-label={t('Modus')}
            disabled={bezig}
            value={r.ingesteld_modus}
            onChange={(e) => aanzetten(r, huidig, e.target.value as CodeerModus)}
          >
            <option value="voorstellen">{MODUS_LABEL.voorstellen}</option>
            <option value="automatisch">{MODUS_LABEL.automatisch}</option>
          </select>
        )}
        {r.ingesteld_modus === 'uit' && <span className="stil">{MODUS_LABEL.uit}</span>}
        {r.ingesteld_modus !== 'uit' && <button disabled={bezig} onClick={() => setWijzig(sleutel(r))}>{t('Wijzigen')}</button>}
        <button disabled={bezig} onClick={() => verwijder(r)} title={t('Instelling verwijderen')}>
          {t('Terugzetten')}
        </button>
      </div>
    )
  }

  function leerAdvies(r: Aanbeveling) {
    if (r.ingesteld_modus === 'voorstellen' && r.overgenomen >= 10 && r.gecorrigeerd === 0) {
      return (
        <span className="label groen" title={t('De laatste 10 voorstellen zijn allemaal ongewijzigd overgenomen')}>
          {t('klaar voor automatisch')}
        </span>
      )
    }
    if (r.ingesteld_modus && r.ingesteld_modus !== 'uit' && r.gecorrigeerd >= 2) {
      return (
        <span className="label oranje" title={t('Dit voorstel is de laatste keren vaker aangepast: controleer of de rekening nog klopt')}>
          {t('vaak aangepast ({n}×)', { n: r.gecorrigeerd })}
        </span>
      )
    }
    return null
  }

  return (
    <div>
      <h2 className="paginatitel">{t('Codering: grootboek automatisch invullen')}</h2>
      <p className="stil codering-uitleg">
        {t('Op basis van de geboekte inkoopfacturen uit BC (laatste 12 maanden) en wat jij hier goedkeurt. Bij')} <strong>{t('Voorstellen')}</strong> {t('wordt de rekening alvast ingevuld met een oranje label en controleer je hem zelf; bij')} <strong>{t('Automatisch')}</strong> {t('staat hij er gewoon al in. Een factuur gaat nooit zonder jouw goedkeuring naar BC. Elke factuur die je goedkeurt telt mee: het systeem leert dus mee en meldt het als een voorstel vaak wordt aangepast.')}
      </p>

      <div className="codering-tegels">
        <div className="codering-tegel">
          <span className="groot">{telling.aan}</span>
          <span className="stil">{t('leveranciers aangezet')}</span>
        </div>
        <div className="codering-tegel">
          <span className="groot">{telling.zeker}</span>
          <span className="stil">{t('nieuwe aanbevelingen')}</span>
        </div>
        <div className="codering-tegel">
          <span className="groot">{resultaat.pct === null ? '–' : `${resultaat.pct}%`}</span>
          <span className="stil">
            {resultaat.totaal ? t('overgenomen ({overgenomen} van {totaal} regels)', { overgenomen: resultaat.overgenomen, totaal: resultaat.totaal }) : t('overgenomen: nog geen facturen verwerkt')}
          </span>
        </div>
      </div>

      <div className="balk">
        <div className="tabs">
          {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
            <button key={t} className={t === tab ? 'actief' : ''} onClick={() => setTab(t)}>
              {TAB_LABEL[t]} ({telling[t]})
            </button>
          ))}
        </div>
      </div>

      <div className="filters">
        <label>
          {t('Zoeken')}
          <input value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder={t('Leverancier of rekening')} />
        </label>
      </div>

      {magWijzigen && tab === 'zeker' && klaarVoorBulk.length > 0 && (
        <div className="bulkbalk">
          <button className="primair" disabled={bezig} onClick={alleZekereAanzetten}>
            {t('Alle {n} aanbevelingen aanzetten', { n: klaarVoorBulk.length })}
          </button>
          <span className="stil">{t('op \'Voorstellen\': je controleert nog elke factuur')}</span>
        </div>
      )}

      {fout && <p className="fout">{fout}</p>}
      {melding && <p className="ok balk-meld">{melding}</p>}

      {laden ? (
        <p className="stil">{t('Laden…')}</p>
      ) : zichtbaar.length === 0 ? (
        <p className="stil">
          {tab === 'aan' ? t('Nog geen leveranciers aangezet.') : t('Niets te tonen in deze selectie. Draait de sync "Facturen – BC grootboek en codeerhistorie sync" al?')}
        </p>
      ) : (
        <div className="tabel-scroll">
          <table className="lijst documenten codering">
            <thead>
              <tr>
                <th>{t('Leverancier')}</th>
                <th>{t('Administratie')}</th>
                <th>{t('Rekening')}</th>
                <th className="getal">{t('Aandeel')}</th>
                <th>{t('Laatst gebruikt')}</th>
                <th>{t('Status')}</th>
                <th>{t('Actie')}</th>
              </tr>
            </thead>
            <tbody>
              {zichtbaar.map((r) => {
                const rekening = r.ingesteld_rekening ?? r.aanbevolen
                const wijktAf = !!r.ingesteld_rekening && r.ingesteld_rekening !== r.aanbevolen
                return (
                  <tr key={sleutel(r)}>
                    <td title={ZEKERHEID_UITLEG[r.zekerheid]}>
                      {r.bc_crediteur_nr} - {r.crediteur_naam ?? t('(onbekend)')}
                    </td>
                    <td>{naam(r.bc_bedrijf)}</td>
                    <td>
                      <strong>{rekening}</strong> {rekeningNaam(r.bc_bedrijf, rekening) || r.rekening_naam}
                      {wijktAf && (
                        <span className="stil" title={t('Wat de historie het vaakst laat zien')}> {t('(historie: {aanbevolen})', { aanbevolen: r.aanbevolen })}</span>
                      )}
                      {!r.geldig && !r.ingesteld_rekening && <span className="label rood" title={t('Bestaat niet meer, is geblokkeerd of niet boekbaar')}>{t('ongeldig')}</span>}
                    </td>
                    <td className="getal" title={t('{aantal_top} van {totaal} regels, {aantal_rekeningen} rekening(en)', { aantal_top: r.aantal_top, totaal: r.totaal, aantal_rekeningen: r.aantal_rekeningen })}>
                      {Math.round(r.aandeel * 100)}% · {r.aantal_top}/{r.totaal}
                    </td>
                    <td>{datum(r.laatst_gebruikt)}</td>
                    <td>
                      {r.ingesteld_modus ? (
                        <>
                          {MODUS_LABEL[r.ingesteld_modus]}
                          {r.ingesteld_modus !== 'uit' && r.overgenomen + r.gecorrigeerd > 0 && (
                            <span className="stil"> · {t('{ok} ok, {aangepast} aangepast', { ok: r.overgenomen, aangepast: r.gecorrigeerd })}</span>
                          )}
                          {leerAdvies(r)}
                        </>
                      ) : (
                        <span className={`label ${r.zekerheid === 'zeker' ? 'groen' : r.zekerheid === 'twijfel' ? 'oranje' : ''}`}>
                          {TAB_LABEL[r.zekerheid]}
                        </span>
                      )}
                    </td>
                    <td>{acties(r)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

    </div>
  )
}
