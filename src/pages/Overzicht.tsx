import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../lib/supabase'
import { useAdministratie } from '../lib/administratie'
import { STAP_LABEL, stapLink, stapVan, useMijnRoute, type Stap } from '../lib/pijplijn'
import type { FactuurStatus } from '../lib/types'
import { t } from '../lib/taal'

interface Rij {
  status: FactuurStatus
  bc_bedrijf: string | null
  bc_crediteur_nr: string | null
  bc_fout: string | null
  bc_info: string | null
  ligt_bij: string | null
  goedgekeurd_op: string | null
  betaald_op: string | null
  aangemaakt_op: string
  beoordeeld_op: string | null
  iban_status: string | null
  dubbel_status: string | null
  dubbel_vrijgegeven_op: string | null
}

const DUIM = (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden>
    <path d="M2 10h4v11H2V10zm6 11V10l4-8c1.1 0 2 .9 2 2v4h6c1.1 0 2 .9 2 2 0 .2 0 .4-.1.6l-2.3 8.4c-.2.6-.7 1-1.4 1H8z" />
  </svg>
)

/** De tegels van de pijplijn. 'Naar BC' is geen tegel maar het aantal onderweg tussen Valideren en Concept in BC. */
const TEGELS: { stap: Stap; wie: string; icoon: ReactNode }[] = [
  { stap: 'valideren', get wie() { return t('door jou') }, icoon: '✎' },
  { stap: 'concept', get wie() { return t('inkoopadministratie') }, icoon: '▤' },
  { stap: 'goedkeuren', get wie() { return t('volgens de route') }, icoon: DUIM },
  { stap: 'geboekt', get wie() { return t('klaar') }, icoon: '✓' },
  { stap: 'betalen', get wie() { return t('wacht op betaling') }, icoon: '€' },
]

const dagen = (t: string) => Math.max(0, Math.floor((Date.now() - new Date(t).getTime()) / 864e5))

export default function Overzicht() {
  const { bedrijven, inSelectie, naam } = useAdministratie()
  const { codes, voornaam } = useMijnRoute()
  const [rijen, setRijen] = useState<Rij[]>([])
  const [fout, setFout] = useState<string | null>(null)
  const [laden, setLaden] = useState(true)
  const [aanbevelingen, setAanbevelingen] = useState<{ bc_bedrijf: string }[]>([])

  useEffect(() => {
    db()
      .from('facturen')
      .select('status, bc_bedrijf, bc_crediteur_nr, bc_fout, bc_info, ligt_bij, goedgekeurd_op, betaald_op, aangemaakt_op, beoordeeld_op, iban_status, dubbel_status, dubbel_vrijgegeven_op')
      .then(({ data, error }) => {
        setFout(error?.message ?? null)
        setRijen((data as Rij[]) ?? [])
        setLaden(false)
      })
  }, [])

  useEffect(() => {
    db()
      .from('codering_aanbevelingen')
      .select('bc_bedrijf')
      .eq('zekerheid', 'zeker')
      .eq('geldig', true)
      .is('ingesteld_modus', null)
      .then(({ data }) => setAanbevelingen((data as { bc_bedrijf: string }[]) ?? []))
  }, [])

  const zichtbaar = useMemo(() => rijen.filter((r) => inSelectie(r.bc_bedrijf)), [rijen, inSelectie])
  const metStap = useMemo(() => zichtbaar.map((r) => ({ r, stap: stapVan(r) })), [zichtbaar])

  const aantal = (stap: Stap) => metStap.filter((x) => x.stap === stap).length
  const tevalideren = metStap.filter((x) => x.stap === 'valideren')
  const oudsteDagen = tevalideren.length ? Math.max(...tevalideren.map((x) => dagen(x.r.aangemaakt_op))) : null

  const fouten = zichtbaar.filter((r) => r.status === 'goedgekeurd' && r.bc_fout).length
  const onderweg = aantal('onderweg')
  const opMijnAkkoord = metStap.filter((x) => x.stap === 'goedkeuren' && x.r.ligt_bij && codes.includes(x.r.ligt_bij)).length
  const waarschuwingen = zichtbaar.filter((r) => r.status === 'in_bc' && r.bc_info && !r.bc_fout).length
  const zonderLeverancier = tevalideren.filter((x) => !x.r.bc_crediteur_nr).length
  const ibanAfwijkend = tevalideren.filter((x) => x.r.iban_status === 'afwijkend' || x.r.iban_status === 'ongeldig').length
  const mogelijkDubbel = tevalideren.filter((x) => (x.r.dubbel_status === 'nummer' || x.r.dubbel_status === 'bijna') && !x.r.dubbel_vrijgegeven_op).length
  const nieuweCodering = aanbevelingen.filter((r) => inSelectie(r.bc_bedrijf)).length
  const nogUitlezen = zichtbaar.filter((r) => r.status === 'ontvangen').length
  const afgewezen = zichtbaar.filter((r) => r.status === 'afgewezen').length
  const geenFactuur = zichtbaar.filter((r) => r.status === 'geen_factuur').length

  const doorloop = zichtbaar
    .filter((r) => r.beoordeeld_op)
    .map((r) => (new Date(r.beoordeeld_op!).getTime() - new Date(r.aangemaakt_op).getTime()) / 36e5)
  const gemUren = doorloop.length ? doorloop.reduce((a, b) => a + b, 0) / doorloop.length : null

  // Matrix: een rij per administratie in de selectie (plus 'onbekend' als er facturen zonder administratie zijn).
  const matrix = useMemo(() => {
    const codesInSelectie = bedrijven.filter((b) => inSelectie(b.code)).sort((a, b) => a.volgorde - b.volgorde).map((b) => b.code)
    if (metStap.some((x) => !x.r.bc_bedrijf)) codesInSelectie.push('')
    return codesInSelectie.map((code) => {
      const eigen = metStap.filter((x) => (x.r.bc_bedrijf ?? '') === code)
      const tel = (s: Stap) => eigen.filter((x) => x.stap === s).length
      return {
        code,
        valideren: tel('valideren'),
        concept: tel('concept'),
        goedkeuren: tel('goedkeuren'),
        geboekt: tel('geboekt'),
        betalen: tel('betalen'),
        fout: eigen.filter((x) => x.r.status === 'goedgekeurd' && x.r.bc_fout).length,
      }
    })
  }, [metStap, bedrijven, inSelectie])

  const totaal = matrix.reduce(
    (t, r) => ({ valideren: t.valideren + r.valideren, concept: t.concept + r.concept, goedkeuren: t.goedkeuren + r.goedkeuren, geboekt: t.geboekt + r.geboekt, betalen: t.betalen + r.betalen, fout: t.fout + r.fout }),
    { valideren: 0, concept: 0, goedkeuren: 0, geboekt: 0, betalen: 0, fout: 0 },
  )

  const cel = (n: number, naar: string) => (n > 0 ? <Link to={naar}>{n}</Link> : <span className="stil">0</span>)
  const link = (stap: Stap, code: string) => stapLink(stap, code || undefined)
  const lijstFouten = (code?: string) => `/documenten?status=goedgekeurd${code ? `&bedrijf=${encodeURIComponent(code)}` : ''}`

  return (
    <div className="dashboard">
      {fout && <p className="fout">{fout}</p>}
      <h2 className="dash-groet">{t('Hallo')}{voornaam ? ` ${voornaam}` : ''}</h2>

      <h3 className="dash-kop">{t('Wat moet je nu doen')}</h3>
      <div className="dash-acties">
        <Link to={stapLink('valideren')} className="dash-actie">
          <span className="dash-getal">{laden ? '…' : aantal('valideren')}</span>
          <span className="dash-titel">{t('Te valideren')}</span>
          <span className="stil klein">{oudsteDagen == null ? t('Niets te doen') : t('Oudste ligt er {tijd}', { tijd: oudsteDagen === 0 ? t('sinds vandaag') : oudsteDagen === 1 ? t('{n} dag', { n: oudsteDagen }) : t('{n} dagen', { n: oudsteDagen }) })}</span>
        </Link>
        <Link to="/documenten?stap=goedkeuren&mijn=1" className={`dash-actie ${opMijnAkkoord ? 'let-op' : ''}`}>
          <span className="dash-getal">{laden ? '…' : opMijnAkkoord}</span>
          <span className="dash-titel">{t('Wacht op jouw goedkeuring')}</span>
          <span className="stil klein">{codes.length ? t('Ligt bij {wie}', { wie: codes.join(', ') }) : t('Je staat nog niet in de route')}</span>
        </Link>
        <Link to={lijstFouten()} className={`dash-actie ${fouten ? 'fout-actie' : ''}`}>
          <span className="dash-getal">{laden ? '…' : fouten}</span>
          <span className="dash-titel">{t('Fout bij aanmaken in BC')}</span>
          <span className="stil klein">{fouten ? t('Opnieuw sturen of terug naar valideren') : t('Alles is aangemaakt')}</span>
        </Link>
      </div>

      <h3 className="dash-kop">{t('Waar staat het werk')}</h3>
      <section className="pijplijn" aria-label={t('Pijplijn')}>
        {TEGELS.map((tegel, i) => {
          const n = aantal(tegel.stap)
          return (
            <div key={tegel.stap} className="pijplijn-stap">
              {i > 0 && (
                <span className="pijl-tussen">
                  <span className="pijl" aria-hidden>→</span>
                  {i === 1 && (
                    <Link to={lijstFouten()} className={`onderweg ${fouten ? 'fout' : ''}`} title={t('Gevalideerd, wordt aangemaakt in BC')}>
                      {fouten ? t('{n} onderweg, {f} fout', { n: onderweg, f: fouten }) : t('{n} onderweg', { n: onderweg })}
                    </Link>
                  )}
                </span>
              )}
              <Link to={stapLink(tegel.stap)} className={`stap-tegel ${tegel.stap === 'valideren' ? 'actief' : ''}`}>
                {tegel.stap === 'concept' && fouten > 0 && <span className="stap-fout" title={t('{n} met fout bij aanmaken in BC', { n: fouten })}>!</span>}
                <span className="stap-icoon" aria-hidden>{tegel.icoon}</span>
                <span className="stap-aantal">{laden ? '…' : n}</span>
              </Link>
              <span className="stap-label">{STAP_LABEL[tegel.stap]}</span>
              <span className="stil klein">{tegel.wie}</span>
            </div>
          )
        })}
      </section>
      {nogUitlezen > 0 && <p className="stil klein">{nogUitlezen} {nogUitlezen === 1 ? t('document wordt') : t('documenten worden')} {t('nog uitgelezen.')}</p>}

      <h3 className="dash-kop">{t('Per administratie')}</h3>
      <table className="lijst dash-matrix">
        <thead>
          <tr>
            <th>{t('Administratie')}</th>
            <th className="getal">{t('Valideren')}</th>
            <th className="getal">{t('Concept in BC')}</th>
            <th className="getal">{t('Goedkeuren')}</th>
            <th className="getal">{t('Geboekt')}</th>
            <th className="getal">{t('Betalen')}</th>
            <th className="getal">{t('Met fout')}</th>
          </tr>
        </thead>
        <tbody>
          {matrix.map((r) => (
            <tr key={r.code || 'onbekend'}>
              <td>{r.code ? naam(r.code) : <span className="stil">{t('Onbekende administratie')}</span>}</td>
              <td className="getal">{cel(r.valideren, link('valideren', r.code))}</td>
              <td className="getal">{cel(r.concept, link('concept', r.code))}</td>
              <td className="getal">{cel(r.goedkeuren, link('goedkeuren', r.code))}</td>
              <td className="getal">{cel(r.geboekt, link('geboekt', r.code))}</td>
              <td className="getal">{cel(r.betalen, link('betalen', r.code))}</td>
              <td className={`getal ${r.fout ? 'fout' : ''}`}>{r.fout ? <Link to={lijstFouten(r.code || undefined)}>{r.fout}</Link> : <span className="stil">0</span>}</td>
            </tr>
          ))}
          <tr className="totaalrij">
            <td>{t('Totaal')}</td>
            <td className="getal">{totaal.valideren}</td>
            <td className="getal">{totaal.concept}</td>
            <td className="getal">{totaal.goedkeuren}</td>
            <td className="getal">{totaal.geboekt}</td>
            <td className="getal">{totaal.betalen}</td>
            <td className={`getal ${totaal.fout ? 'fout' : ''}`}>{totaal.fout}</td>
          </tr>
        </tbody>
      </table>

      <div className="dash-twee">
        <div>
          <h3 className="dash-kop">{t('Aandacht nodig')}</h3>
          <div className="dash-blok">
            <Link to="/codering" className="dash-rij">
              <span>{t('Codering: nieuwe aanbevelingen')}</span>
              <b>{nieuweCodering} ›</b>
            </Link>
            <Link to="/documenten?stap=concept" className="dash-rij">
              <span>{t('Waarschuwingen bij concepten in BC')}</span>
              <b>{waarschuwingen} ›</b>
            </Link>
            <Link to={stapLink('valideren')} className="dash-rij">
              <span>{t('Te valideren zonder herkende leverancier')}</span>
              <b>{zonderLeverancier} ›</b>
            </Link>
            <Link to={stapLink('valideren')} className={`dash-rij ${ibanAfwijkend ? 'dash-let-op' : ''}`}>
              <span>{t('Te valideren met afwijkend of ongeldig IBAN')}</span>
              <b>{ibanAfwijkend} ›</b>
            </Link>
            <Link to={stapLink('valideren')} className={`dash-rij ${mogelijkDubbel ? 'dash-let-op' : ''}`}>
              <span>{t('Te valideren met mogelijk dubbele factuur')}</span>
              <b>{mogelijkDubbel} ›</b>
            </Link>
          </div>
        </div>
        <div>
          <h3 className="dash-kop">{t('Afgehandeld en cijfers')}</h3>
          <div className="dash-blok">
            <Link to="/documenten?status=afgewezen" className="dash-rij">
              <span>{t('Afgewezen')}</span>
              <b>{afgewezen}</b>
            </Link>
            <Link to="/documenten?status=geen_factuur" className="dash-rij">
              <span>{t('Geen factuur')}</span>
              <b>{geenFactuur}</b>
            </Link>
            <div className="dash-rij">
              <span>{t('Gem. doorlooptijd tot beoordeling')}</span>
              <b>{gemUren == null ? '–' : gemUren < 48 ? t('{n} u', { n: gemUren.toFixed(1) }) : t('{n} d', { n: (gemUren / 24).toFixed(1) })}</b>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
