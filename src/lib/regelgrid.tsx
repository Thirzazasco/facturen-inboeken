import { useState } from 'react'
import { BedragInvoer } from './invoer'
import { RekeningKeuze } from './grootboek'
import { CodeKeuze, useCodes } from './codes'
import { formatBedrag } from './format'
import { REGELTYPE_LABEL, type Factuurregel, type Grootboekrekening, type Regeltype } from './types'
import { gaatNaarBc, r2, regelBedragen } from './regelrekenen'
import { ORDERFACTUUR_MELDING } from './orderfactuur'
import { t } from './taal'
import { SelectieKnop } from './selectie'
import { plakTekst } from './selectietekst'

/** Btw-percentages die we aanbieden; een afwijkend percentage blijft zichtbaar. */
const BTW_PCT = [21, 9, 0]

interface Props {
  /** administratie van de factuur: bepaalt welke codes uit BC worden aangeboden */
  bedrijf: string | null
  regels: Factuurregel[]
  rekeningen: Grootboekrekening[]
  bewerkbaar: boolean
  /** tekst die in de PDF is geselecteerd; een pijltje naast de omschrijving van een regel neemt die over */
  selectie?: string
  /** factuur met inkooporder: regels komen uit de ontvangst in BC; grid standaard ingeklapt en zonder waarschuwingen */
  orderfactuur?: boolean
  /** totalen van de btw-regels van de factuur (excl., btw), voor het 'te coderen'-saldo */
  totaalExcl: number
  totaalBtw: number
  onWijzig: (id: string, wijziging: Partial<Factuurregel>, bruto?: number | null) => void
  onToevoegen: (na: string | null) => void
  onVerwijder: (r: Factuurregel) => void
  /** gekozen regels samenvoegen tot één Toeslag (artikel)-regel (per btw-percentage) met de gekozen code */
  onSamenvoegen: (ids: string[], code: string, omschrijving: string | null) => void
}

/**
 * Factuurregels en grootboek over de volle breedte, zoals de regelgrid in Blue10:
 * type | code | aantal | prijs | korting | btw | netto | bruto | btw-bedrag | omschrijving.
 */
/** Eerste versie: alleen regeltypen die naar BC gaan. Bestaande regels van een ander type blijven zichtbaar. */
const TYPES_NAAR_BC: Regeltype[] = ['grootboek', 'toeslag_artikel']

export default function Regelgrid({ bedrijf, regels, rekeningen, bewerkbaar, selectie = '', orderfactuur = false, totaalExcl, totaalBtw, onWijzig, onToevoegen, onVerwijder, onSamenvoegen }: Props) {
  const [open, setOpen] = useState(!orderfactuur)
  const codes = useCodes(bedrijf)

  // Regels kiezen om samen te voegen tot één toeslagregel.
  const [gekozenIds, setGekozenIds] = useState<string[]>([])
  const [samenOpen, setSamenOpen] = useState(false)
  const [samenCode, setSamenCode] = useState<string | null>(null)
  const gekozen = gekozenIds.filter((id) => regels.some((r) => r.id === id))
  const kiesbaar = regels.filter((r) => r.regeltype !== 'opmerking')
  const gekozenRegels = regels.filter((r) => gekozen.includes(r.id))
  const gekozenNetto = r2(gekozenRegels.reduce((s, r) => s + regelBedragen(r).netto, 0))
  const verschillendeBtw = new Set(gekozenRegels.map((r) => r.btw_pct ?? '')).size > 1
  const toeslagCodes = codes.toeslag_artikel ?? []
  const wisKeuze = () => {
    setGekozenIds([])
    setSamenOpen(false)
    setSamenCode(null)
  }

  const som = regels.reduce(
    (s, r) => {
      const b = regelBedragen(r)
      return { netto: s.netto + b.netto, bruto: s.bruto + b.bruto, btw: s.btw + b.btw }
    },
    { netto: 0, bruto: 0, btw: 0 },
  )
  const tecoderen = {
    netto: r2(totaalExcl - som.netto),
    bruto: r2(totaalExcl + totaalBtw - som.bruto),
    btw: r2(totaalBtw - som.btw),
  }
  const open0 = !orderfactuur && (Math.abs(tecoderen.netto) >= 0.005 || Math.abs(tecoderen.bruto) >= 0.005 || Math.abs(tecoderen.btw) >= 0.005)
  const zonderGb = orderfactuur ? 0 : regels.filter((r) => r.regeltype === 'grootboek' && !r.grootboekrekening).length
  const nietNaarBc = orderfactuur ? 0 : regels.filter((r) => !gaatNaarBc(r) && r.regeltype !== 'opmerking').length

  return (
    <section className="paneel regelgrid" aria-label={t('Factuurregels en grootboek')}>
      <div className="paneel-kop">
        <button className="icoonknop" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={open ? t('Inklappen') : t('Uitklappen')}>
          {open ? '▾' : '▸'}
        </button>
        <strong>{t('Factuurregels en grootboek ({n})', { n: regels.length })}</strong>
        {orderfactuur && (
          <span className="label" title={t('De inkoopadministratie haalt de regels in BC op met Ontvangstregels ophalen; de regels hieronder zijn alleen ter info en gaan niet naar BC')}>
            {t(ORDERFACTUUR_MELDING)}
          </span>
        )}
        {zonderGb > 0 && (
          <span className="label" title={t('Regels zonder grootboekrekening worden niet naar BC gestuurd; die maakt de inkoopadministratie in BC af')}>
            {zonderGb} {t('zonder grootboek')}
          </span>
        )}
        {nietNaarBc > zonderGb && (
          <span className="label" title={t('Alleen grootboekregels (met rekening) en toeslagregels (met code) gaan naar BC. Andere typen, of een toeslag zonder code, maakt de inkoopadministratie in BC af')}>
            {nietNaarBc - zonderGb === 1 ? t('1 regel niet naar BC') : t('{n} regels niet naar BC', { n: nietNaarBc - zonderGb })}
          </span>
        )}
        {bewerkbaar && (
          <span className="kop-acties">
            <button onClick={() => onToevoegen(null)}>{t('+ Regel toevoegen')}</button>
          </span>
        )}
      </div>

      {open && bewerkbaar && kiesbaar.length > 0 && (
        <div className="regelgrid-balk">
          <span className="stil">
            {gekozen.length === 0 ? t('Vink regels aan om ze samen te voegen tot één toeslagregel (bv. Freight charges of Pallet costs).') : gekozen.length === 1 ? t('1 regel gekozen, netto {bedrag}', { bedrag: formatBedrag(gekozenNetto) }) : t('{n} regels gekozen, netto {bedrag}', { n: gekozen.length, bedrag: formatBedrag(gekozenNetto) })}
          </span>
          {gekozen.length > 0 && !samenOpen && (
            <>
              <button onClick={() => setSamenOpen(true)}>{t('Samenvoegen tot toeslag…')}</button>
              <button onClick={wisKeuze}>{t('Keuze wissen')}</button>
            </>
          )}
          {gekozen.length > 0 && samenOpen && (
            <>
              <CodeKeuze
                codes={toeslagCodes}
                waarde={samenCode}
                label={t('Toeslag uit BC')}
                placeholder={t('Kies toeslag, bv. 11 · Freight charges')}
                onChange={setSamenCode}
              />
              <button
                disabled={!samenCode}
                onClick={() => {
                  if (!samenCode) return
                  onSamenvoegen(gekozen, samenCode, toeslagCodes.find((x) => x.code === samenCode)?.omschrijving ?? null)
                  wisKeuze()
                }}
              >
                {t('Samenvoegen')}
              </button>
              <button onClick={() => setSamenOpen(false)}>{t('Annuleren')}</button>
              {verschillendeBtw && <span className="stil">{t('Verschillende btw-percentages: er komt één regel per percentage.')}</span>}
            </>
          )}
        </div>
      )}

      {open && (
        <div className="regelgrid-scroll">
          <table className="regels grid">
            <thead>
              <tr>
                <th className="vink-kol">
                  {bewerkbaar && kiesbaar.length > 1 && (
                    <input
                      type="checkbox"
                      checked={kiesbaar.every((r) => gekozen.includes(r.id))}
                      onChange={(e) => setGekozenIds(e.target.checked ? kiesbaar.map((r) => r.id) : [])}
                      aria-label={t('Alle regels kiezen')}
                    />
                  )}
                </th>
                <th className="knoppen-kol" />
                <th className="getal">#</th>
                <th>{t('Type')}</th>
                <th>{t('Code - omschrijving')}</th>
                <th className="getal">{t('Aantal')}</th>
                <th className="getal" title={t('Prijs per eenheid')}>{t('Prijs')}</th>
                <th className="getal">{t('Korting')}</th>
                <th>{t('Btw')}</th>
                <th className="getal">{t('Netto')}</th>
                <th className="getal">{t('Bruto')}</th>
                <th className="getal">{t('Btw-bedrag')}</th>
                <th>{t('Omschrijving')}</th>
              </tr>
            </thead>
            <tbody>
              {regels.length === 0 && (
                <tr>
                  <td colSpan={13} className="stil">
                    {t('Geen factuurregels.')}{bewerkbaar ? t(' Voeg een regel toe om te coderen.') : ''}
                  </td>
                </tr>
              )}
              {regels.map((r, i) => {
                const b = regelBedragen(r)
                const opm = r.regeltype === 'opmerking'
                return (
                  <tr key={r.id} className={r.regeltype === 'grootboek' && !r.grootboekrekening ? 'zonder-gb' : ''}>
                    <td className="vink-kol">
                      {bewerkbaar && !opm && (
                        <input
                          type="checkbox"
                          checked={gekozen.includes(r.id)}
                          onChange={(e) => setGekozenIds(e.target.checked ? [...gekozen, r.id] : gekozen.filter((x) => x !== r.id))}
                          aria-label={t('Regel {n} kiezen', { n: i + 1 })}
                        />
                      )}
                    </td>
                    <td className="knoppen-kol">
                      {bewerkbaar && (
                        <>
                          <button className="icoonknop klein" onClick={() => onVerwijder(r)} title={t('Regel verwijderen')} aria-label={t('Regel {n} verwijderen', { n: i + 1 })}>
                            −
                          </button>
                          <button className="icoonknop klein" onClick={() => onToevoegen(r.id)} title={t('Regel eronder toevoegen (met het nog te coderen bedrag)')} aria-label={t('Regel onder regel {n} toevoegen', { n: i + 1 })}>
                            +
                          </button>
                        </>
                      )}
                    </td>
                    <td className="getal stil">{i + 1}</td>
                    <td>
                      <select
                        disabled={!bewerkbaar}
                        value={r.regeltype}
                        onChange={(e) => onWijzig(r.id, { regeltype: e.target.value as Regeltype })}
                        aria-label={t('Type regel {n}', { n: i + 1 })}
                      >
                        {(Object.keys(REGELTYPE_LABEL) as Regeltype[]).filter((t) => TYPES_NAAR_BC.includes(t) || t === r.regeltype).map((t) => (
                          <option key={t} value={t}>{REGELTYPE_LABEL[t]}</option>
                        ))}
                      </select>
                    </td>
                    <td className="gb-cel">
                      {r.regeltype === 'grootboek' && (
                        <>
                          <RekeningKeuze
                            rekeningen={rekeningen}
                            waarde={r.grootboekrekening}
                            disabled={!bewerkbaar}
                            label={t('Grootboekrekening regel {n}', { n: i + 1 })}
                            onChange={(nr) => onWijzig(r.id, { grootboekrekening: nr })}
                          />
                          {r.grootboekrekening && r.voorstel_grootboek === r.grootboekrekening && r.bron_codering === 'historie' && (
                            <span
                              className={`label ${r.voorstel_modus === 'voorstellen' ? 'oranje' : ''}`}
                              title={t('Ingevuld volgens de goedgekeurde codering van deze leverancier (pagina Codering)')}
                            >
                              {r.voorstel_modus === 'voorstellen' ? 'voorstel' : 'automatisch'}
                            </span>
                          )}
                        </>
                      )}
                      {r.regeltype !== 'grootboek' && !opm && (
                        <CodeKeuze
                          codes={codes[r.regeltype] ?? []}
                          waarde={r.artikel_nr}
                          disabled={!bewerkbaar}
                          label={t('Code {a} regel {n}', { a: REGELTYPE_LABEL[r.regeltype].toLowerCase(), n: i + 1 })}
                          placeholder={t('Typ code of omschrijving…')}
                          onChange={(c) => onWijzig(r.id, { artikel_nr: c })}
                        />
                      )}
                      {opm && <span className="stil">{t('Tekstregel')}</span>}
                    </td>
                    <td className="getal">
                      {!opm && <BedragInvoer label={t('Aantal regel {n}', { n: i + 1 })} waarde={r.aantal} disabled={!bewerkbaar} onChange={(n) => onWijzig(r.id, { aantal: n })} />}
                    </td>
                    <td className="getal">
                      {!opm && <BedragInvoer label={t('Prijs per eenheid regel {n}', { n: i + 1 })} waarde={r.prijs} disabled={!bewerkbaar} onChange={(n) => onWijzig(r.id, { prijs: n })} />}
                    </td>
                    <td className="getal">
                      {!opm && (
                        <BedragInvoer
                          label={t('Korting % regel {n}', { n: i + 1 })}
                          waarde={r.korting_pct}
                          disabled={!bewerkbaar}
                          onChange={(n) => onWijzig(r.id, { korting_pct: n == null ? null : Math.min(100, Math.max(0, n)) })}
                        />
                      )}
                    </td>
                    <td>
                      {!opm && (
                        <select
                          className="pct"
                          disabled={!bewerkbaar}
                          value={r.btw_pct ?? ''}
                          onChange={(e) => onWijzig(r.id, { btw_pct: e.target.value === '' ? null : Number(e.target.value) })}
                          aria-label={t('Btw-percentage regel {n}', { n: i + 1 })}
                        >
                          <option value="">–</option>
                          {BTW_PCT.map((p) => (
                            <option key={p} value={p}>{p}%</option>
                          ))}
                          {r.btw_pct != null && !BTW_PCT.includes(Number(r.btw_pct)) && <option value={r.btw_pct}>{r.btw_pct}%</option>}
                        </select>
                      )}
                    </td>
                    <td className="getal">
                      {!opm && <BedragInvoer label={t('Netto regel {n}', { n: i + 1 })} waarde={r.bedrag_excl} disabled={!bewerkbaar} onChange={(n) => onWijzig(r.id, { bedrag_excl: n ?? 0 })} />}
                    </td>
                    <td className="getal">
                      {!opm && <BedragInvoer label={t('Bruto regel {n}', { n: i + 1 })} waarde={b.bruto} disabled={!bewerkbaar} onChange={(n) => onWijzig(r.id, {}, n ?? 0)} />}
                    </td>
                    <td className="getal">{!opm && formatBedrag(b.btw)}</td>
                    <td>
                      <div className="omschrijving-cel">
                        <input
                          disabled={!bewerkbaar}
                          value={r.omschrijving ?? ''}
                          title={r.omschrijving ?? ''}
                          aria-label={t('Omschrijving regel {n}', { n: i + 1 })}
                          onChange={(e) => onWijzig(r.id, { omschrijving: e.target.value || null })}
                        />
                        <SelectieKnop
                          selectie={selectie}
                          disabled={!bewerkbaar}
                          label={t('Omschrijving regel {n}', { n: i + 1 })}
                          onKies={(x, plus) => onWijzig(r.id, { omschrijving: plakTekst(r.omschrijving, x, plus) || null })}
                        />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            {regels.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={8} className="getal">{t('Totaal regels')}</td>
                  <td className="getal">{formatBedrag(r2(som.netto))}</td>
                  <td className="getal">{formatBedrag(r2(som.bruto))}</td>
                  <td className="getal">{formatBedrag(r2(som.btw))}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
          <div className={`tecoderen ${open0 ? 'let-op' : 'ok'}`} role="status">
            <span>{t('Te coderen:')}</span>
            <span className="getal">{formatBedrag(tecoderen.netto)}</span>
            <span className="getal">{formatBedrag(tecoderen.bruto)}</span>
            <span className="getal">{formatBedrag(tecoderen.btw)}</span>
            <span className="stil klein">{t('netto · bruto · btw (verschil tussen de btw-regels van de factuur en de regels hierboven)')}</span>
          </div>
        </div>
      )}
    </section>
  )
}
