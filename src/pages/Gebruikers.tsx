import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { db } from '../lib/supabase'
import { useAdministratie } from '../lib/administratie'
import {
  GEBRUIKERSROL_LABEL,
  NOTIFICATIE_LABEL,
  ZOEKRECHTEN_LABEL,
  type Bedrijfsrecht,
  type GebruikersRol,
  type Groepslid,
  type Notificatie,
  type RouteOntvanger,
  type Zoekrechten,
} from '../lib/types'
import { t } from '../lib/taal'

const NIEUWE_GEBRUIKER = 'nieuwe-gebruiker'
const NIEUWE_GROEP = 'nieuwe-groep'

interface Beheer {
  ontvangers: RouteOntvanger[]
  leden: Groepslid[]
  rechten: Bedrijfsrecht[]
}

/** Gebruikers- en groepenbeheer naar het voorbeeld van Blue10. Alleen voor rol Beheerder. */
export default function Gebruikers() {
  const { code } = useParams<{ code: string }>()
  const [data, setData] = useState<Beheer | null>(null)
  const [fout, setFout] = useState<string | null>(null)

  const laad = useCallback(async () => {
    const [o, l, r] = await Promise.all([
      db().from('route_ontvangers').select('*').order('naam'),
      db().from('groepsleden').select('*'),
      db().from('bedrijfsrechten').select('*'),
    ])
    const err = o.error ?? l.error ?? r.error
    if (err) return setFout(err.message)
    setFout(null)
    setData({
      ontvangers: (o.data as RouteOntvanger[]) ?? [],
      leden: (l.data as Groepslid[]) ?? [],
      rechten: (r.data as Bedrijfsrecht[]) ?? [],
    })
  }, [])

  useEffect(() => {
    laad()
  }, [laad])

  if (fout) return <div className="paneel"><p className="fout leeg">{fout}</p></div>
  if (!data) return <div className="paneel"><p className="stil leeg">{t('Laden…')}</p></div>
  if (!code) return <Overzicht data={data} onVerversen={laad} />
  const gekozen = decodeURIComponent(code)
  return <Editor key={gekozen} code={gekozen} data={data} onOpgeslagen={laad} />
}

/* ---------------------------------------------------------------- overzicht */

const Vink = ({ aan }: { aan: boolean | null }) =>
  aan === null ? null : <span className={aan ? 'vink-aan' : 'vink-uit'} aria-label={aan ? t('ja') : t('nee')}>{aan ? '✓' : '✕'}</span>

function TypeIcoon({ soort }: { soort: RouteOntvanger['soort'] }) {
  return soort === 'groep' ? (
    <svg width="20" height="16" viewBox="0 0 20 16" aria-label={t('Groep')} role="img">
      <circle cx="10" cy="5" r="3" fill="currentColor" />
      <circle cx="4" cy="6" r="2.2" fill="currentColor" opacity=".7" />
      <circle cx="16" cy="6" r="2.2" fill="currentColor" opacity=".7" />
      <path d="M4 15c0-3.2 2.7-5 6-5s6 1.8 6 5z" fill="currentColor" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-label={t('Gebruiker')} role="img">
      <circle cx="8" cy="5" r="3.2" fill="currentColor" />
      <path d="M2 15c0-3.4 2.7-5.2 6-5.2s6 1.8 6 5.2z" fill="currentColor" />
    </svg>
  )
}

type Filter = 'actief' | 'personen' | 'groepen' | 'inactief'
type SortKey = 'naam' | 'code' | 'email' | 'notificatie' | 'zoekrechten'

function Overzicht({ data, onVerversen }: { data: Beheer; onVerversen: () => void }) {
  const navigate = useNavigate()
  const [filter, setFilter] = useState<Filter>('actief')
  const [zoek, setZoek] = useState('')
  const [sorteer, setSorteer] = useState<{ key: SortKey; oplopend: boolean }>({ key: 'naam', oplopend: true })

  const rijen = useMemo(() => {
    const q = zoek.trim().toLowerCase()
    const waarde = (r: RouteOntvanger) =>
      sorteer.key === 'naam' ? r.naam
        : sorteer.key === 'code' ? r.code
        : sorteer.key === 'email' ? (r.email ?? '')
        : sorteer.key === 'notificatie' ? NOTIFICATIE_LABEL[r.notificatie]
        : r.soort === 'groep' ? '' : ZOEKRECHTEN_LABEL[r.zoekrechten]
    return data.ontvangers
      .filter((r) => {
        if (filter === 'inactief') return !r.actief
        if (!r.actief) return false
        if (filter === 'personen') return r.soort === 'persoon'
        if (filter === 'groepen') return r.soort === 'groep'
        return true
      })
      .filter((r) => !q || `${r.naam} ${r.code} ${r.email ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => waarde(a).localeCompare(waarde(b), 'nl') * (sorteer.oplopend ? 1 : -1))
  }, [data.ontvangers, filter, zoek, sorteer])

  const Kop = ({ k, children }: { k: SortKey; children: string }) => {
    const actief = sorteer.key === k
    return (
      <th aria-sort={actief ? (sorteer.oplopend ? 'ascending' : 'descending') : 'none'}>
        <button className="kop-sorteer" onClick={() => setSorteer({ key: k, oplopend: actief ? !sorteer.oplopend : true })}>
          {children} <span aria-hidden>{actief ? (sorteer.oplopend ? '↑' : '↓') : '↕'}</span>
        </button>
      </th>
    )
  }

  return (
    <div className="paneel gb">
      <div className="paneel-kop"><strong>{t('Overzicht gebruikers')}</strong></div>
      <div className="gb-toolbar">
        <button className="icoonknop" onClick={onVerversen} title={t('Verversen')} aria-label={t('Verversen')}>⟳</button>
        <button className="primair" onClick={() => navigate(`/gebruikers/${NIEUWE_GEBRUIKER}`)}>{t('+ Nieuwe gebruiker')}</button>
        <button className="primair" onClick={() => navigate(`/gebruikers/${NIEUWE_GROEP}`)}>{t('+ Nieuwe groep')}</button>
        <span className="gb-ruimte" />
        <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label={t('Filter')}>
          <option value="actief">{t('Alle gebruikers')}</option>
          <option value="personen">{t('Alleen gebruikers')}</option>
          <option value="groepen">{t('Alleen groepen')}</option>
          <option value="inactief">{t('Niet actief')}</option>
        </select>
        <input type="search" placeholder={t('Zoeken')} value={zoek} onChange={(e) => setZoek(e.target.value)} aria-label={t('Zoeken')} />
      </div>
      <div className="tabel-scroll">
        <table className="gebruikers">
          <thead>
            <tr>
              <th>{t('Type')}</th>
              <Kop k="naam">{t('Naam')}</Kop>
              <Kop k="code">{t('Afkorting')}</Kop>
              <Kop k="email">{t('E-mail adres')}</Kop>
              <th>{t('Kiesbaar')}</th>
              <Kop k="notificatie">{t('Notificatiefrequentie')}</Kop>
              <th>{t('Mag documenten aanpassen')}</th>
              <th>{t('Mag documenten verwijderen')}</th>
              <Kop k="zoekrechten">{t('Zoekrechten')}</Kop>
              <th>{t('Vertrouwelijk')}</th>
            </tr>
          </thead>
          <tbody>
            {rijen.length === 0 && (
              <tr><td colSpan={10} className="stil leeg">{t('Geen gebruikers gevonden.')}</td></tr>
            )}
            {rijen.map((r) => {
              const p = r.soort === 'persoon'
              return (
                <tr key={r.code} className="klikbaar" onClick={() => navigate(`/gebruikers/${encodeURIComponent(r.code)}`)}>
                  <td><TypeIcoon soort={r.soort} /></td>
                  <td>{r.naam}{p && !r.user_id && <span className="label oranje" title={t('Heeft nog niet ingelogd')}> {t('uitgenodigd')}</span>}</td>
                  <td>{r.code}</td>
                  <td>{r.email ?? ''}</td>
                  <td><Vink aan={r.kiesbaar} /></td>
                  <td>{NOTIFICATIE_LABEL[r.notificatie]}</td>
                  <td><Vink aan={p ? r.mag_aanpassen : null} /></td>
                  <td><Vink aan={p ? r.mag_verwijderen : null} /></td>
                  <td>{p ? ZOEKRECHTEN_LABEL[r.zoekrechten] : ''}</td>
                  <td><Vink aan={p ? r.vertrouwelijk : null} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------- editor */

interface RechtenRij { controleren: boolean; boeken: boolean; goedkeuren: boolean; valideren: boolean }
type RechtKolom = keyof RechtenRij

interface Concept {
  soort: 'persoon' | 'groep'
  code: string
  naam: string
  voornaam: string
  achternaam: string
  email: string
  taal: string
  actief: boolean
  kiesbaar: boolean
  notificatie: Notificatie
  mag_aanpassen: boolean
  mag_verwijderen: boolean
  vertrouwelijk: boolean
  mag_zonder_herkend_bedrijf: boolean
  bijlagen_verwijderen: 'geen' | 'eigen' | 'alle'
  zoekrechten: Zoekrechten
  limietAlle: boolean
  limiet: string
  rollen: GebruikersRol[]
}

const LEEG_CONCEPT: Concept = {
  soort: 'persoon', code: '', naam: '', voornaam: '', achternaam: '', email: '', taal: 'nl', actief: true, kiesbaar: true,
  notificatie: 'werkdagen', mag_aanpassen: false, mag_verwijderen: false, vertrouwelijk: false,
  mag_zonder_herkend_bedrijf: false, bijlagen_verwijderen: 'geen', zoekrechten: 'eigen_eigen', limietAlle: true, limiet: '',
  rollen: ['standaard'],
}

function conceptVan(r: RouteOntvanger): Concept {
  return {
    soort: r.soort, code: r.code, naam: r.naam, voornaam: r.voornaam ?? '', achternaam: r.achternaam ?? '', email: r.email ?? '',
    taal: r.taal, actief: r.actief, kiesbaar: r.kiesbaar, notificatie: r.notificatie, mag_aanpassen: r.mag_aanpassen,
    mag_verwijderen: r.mag_verwijderen, vertrouwelijk: r.vertrouwelijk, mag_zonder_herkend_bedrijf: r.mag_zonder_herkend_bedrijf,
    bijlagen_verwijderen: r.bijlagen_verwijderen, zoekrechten: r.zoekrechten, limietAlle: r.goedkeurlimiet === null,
    limiet: r.goedkeurlimiet === null ? '' : String(r.goedkeurlimiet), rollen: r.rollen,
  }
}

const KOLOMMEN: { key: RechtKolom; label: string }[] = [
  { key: 'controleren', get label() { return t('Controleren') } },
  { key: 'boeken', get label() { return t('Boeken') } },
  { key: 'goedkeuren', get label() { return t('Goedkeuren voor betaling') } },
  { key: 'valideren', get label() { return t('Valideren') } },
]

function Rij({ label, children, info }: { label: string; children: React.ReactNode; info?: string }) {
  return (
    <div className="gb-rij">
      <label>{label}</label>
      <span className="gb-info" title={info} aria-hidden={!info}>{info ? 'ⓘ' : ''}</span>
      <div className="gb-veld">{children}</div>
    </div>
  )
}

function Editor({ code, data, onOpgeslagen }: { code: string; data: Beheer; onOpgeslagen: () => Promise<void> }) {
  const navigate = useNavigate()
  const { bedrijven } = useAdministratie()
  const nieuw = code === NIEUWE_GEBRUIKER || code === NIEUWE_GROEP
  const bestaand = nieuw ? undefined : data.ontvangers.find((o) => o.code === code)

  const [c, setC] = useState<Concept>(() =>
    bestaand ? conceptVan(bestaand) : { ...LEEG_CONCEPT, soort: code === NIEUWE_GROEP ? 'groep' : 'persoon' },
  )
  const [groepen, setGroepen] = useState<string[]>(() =>
    bestaand?.soort === 'persoon' ? data.leden.filter((l) => l.lid_code === bestaand.code).map((l) => l.groep_code) : [],
  )
  const [leden, setLeden] = useState<string[]>(() =>
    bestaand?.soort === 'groep' ? data.leden.filter((l) => l.groep_code === bestaand.code).map((l) => l.lid_code) : [],
  )
  const [rechten, setRechten] = useState<Record<string, RechtenRij>>(() => {
    const m: Record<string, RechtenRij> = {}
    for (const b of bedrijven) {
      const r = data.rechten.find((x) => x.ontvanger_code === bestaand?.code && x.bc_bedrijf === b.code)
      m[b.code] = { controleren: !!r?.controleren, boeken: !!r?.boeken, goedkeuren: !!r?.goedkeuren, valideren: !!r?.valideren }
    }
    return m
  })
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [melding, setMelding] = useState<string | null>(null)

  if (!nieuw && !bestaand) {
    return (
      <div className="paneel">
        <p className="fout leeg">{t('Gebruiker of groep niet gevonden.')}</p>
        <p className="leeg"><Link to="/gebruikers">{t('Terug naar het overzicht')}</Link></p>
      </div>
    )
  }

  const persoon = c.soort === 'persoon'
  const zet = <K extends keyof Concept>(k: K, v: Concept[K]) => setC((x) => ({ ...x, [k]: v }))
  const naamVolledig = persoon ? [c.voornaam, c.achternaam].map((s) => s.trim()).filter(Boolean).join(' ') : c.naam.trim()
  const alleGroepen = data.ontvangers.filter((o) => o.soort === 'groep')
  const alleMensen = data.ontvangers.filter((o) => o.soort === 'persoon')

  function zetRol(rol: GebruikersRol, aan: boolean) {
    zet('rollen', aan ? [...new Set([...c.rollen, rol])] : c.rollen.filter((r) => r !== rol))
  }

  function zetRecht(bedrijf: string, kol: RechtKolom, aan: boolean) {
    setRechten((m) => ({ ...m, [bedrijf]: { ...m[bedrijf], [kol]: aan } }))
  }

  function zetAlleRecht(kol: RechtKolom, aan: boolean) {
    setRechten((m) => {
      const n: Record<string, RechtenRij> = {}
      for (const [b, r] of Object.entries(m)) {
        const botst = (kol === 'boeken' && r.goedkeuren) || (kol === 'goedkeuren' && r.boeken)
        n[b] = { ...r, [kol]: aan && botst ? false : aan }
      }
      return n
    })
  }

  async function opslaan() {
    setFout(null)
    setMelding(null)
    const afk = c.code.trim()
    if (!afk) return setFout(t('Vul een afkorting in.'))
    if (!naamVolledig) return setFout(persoon ? t('Vul een voor- of achternaam in.') : t('Vul een naam in.'))
    if (persoon && !/^\S+@\S+\.\S+$/.test(c.email.trim())) return setFout(t('Vul een geldig e-mailadres in; daarmee krijgt de gebruiker bij de eerste login toegang.'))
    let limiet: number | null = null
    if (persoon && !c.limietAlle) {
      limiet = Number(c.limiet.replace(',', '.'))
      if (!Number.isFinite(limiet) || limiet < 0) return setFout(t('Vul een geldige goedkeurlimiet in of kies Alle bedragen.'))
    }

    setBezig(true)
    const rij = {
      code: afk,
      naam: naamVolledig,
      soort: c.soort,
      actief: c.actief,
      kiesbaar: c.kiesbaar,
      voornaam: persoon ? c.voornaam.trim() || null : null,
      achternaam: persoon ? c.achternaam.trim() || null : null,
      email: c.email.trim() || null,
      taal: c.taal,
      notificatie: c.notificatie,
      bijlagen_verwijderen: c.bijlagen_verwijderen,
      ...(persoon
        ? {
            mag_aanpassen: c.mag_aanpassen,
            mag_verwijderen: c.mag_verwijderen,
            vertrouwelijk: c.vertrouwelijk,
            mag_zonder_herkend_bedrijf: c.mag_zonder_herkend_bedrijf,
            zoekrechten: c.zoekrechten,
            goedkeurlimiet: limiet,
            rollen: c.rollen,
          }
        : {}),
    }
    const q = bestaand
      ? db().from('route_ontvangers').update(rij).eq('code', bestaand.code)
      : db().from('route_ontvangers').insert({ ...rij, volgorde: persoon ? 50 : 30 })
    const { error } = await q
    if (error) {
      setBezig(false)
      return setFout(error.message.includes('duplicate') ? t('De afkorting {afk} bestaat al.', { afk }) : error.message)
    }

    // Groepslidmaatschap en bedrijfsrechten: vervangen.
    const stappen = []
    if (persoon) {
      stappen.push(db().from('groepsleden').delete().eq('lid_code', afk))
    } else {
      stappen.push(db().from('groepsleden').delete().eq('groep_code', afk))
    }
    for (const s of stappen) {
      const { error: e } = await s
      if (e) { setBezig(false); return setFout(e.message) }
    }
    const nieuweLeden = persoon
      ? groepen.map((g) => ({ groep_code: g, lid_code: afk }))
      : leden.map((l) => ({ groep_code: afk, lid_code: l }))
    if (nieuweLeden.length > 0) {
      const { error: e } = await db().from('groepsleden').insert(nieuweLeden)
      if (e) { setBezig(false); return setFout(e.message) }
    }
    if (persoon) {
      const { error: e1 } = await db().from('bedrijfsrechten').delete().eq('ontvanger_code', afk)
      if (e1) { setBezig(false); return setFout(e1.message) }
      const rijen = Object.entries(rechten).map(([bc_bedrijf, r]) => ({ ontvanger_code: afk, bc_bedrijf, ...r }))
      if (rijen.length > 0) {
        const { error: e2 } = await db().from('bedrijfsrechten').insert(rijen)
        if (e2) { setBezig(false); return setFout(e2.message) }
      }
    }
    await onOpgeslagen()
    setBezig(false)
    if (nieuw || afk !== code) navigate(`/gebruikers/${encodeURIComponent(afk)}`, { replace: true })
    else setMelding(t('Opgeslagen'))
  }

  // Let op: een gewone functie, geen component binnen de render; anders wordt het veld bij elke wijziging opnieuw opgebouwd.
  const aanvink = (k: 'kiesbaar' | 'mag_aanpassen' | 'mag_verwijderen' | 'vertrouwelijk' | 'mag_zonder_herkend_bedrijf', label: string, info?: string) => (
    <Rij label={label} info={info}>
      <input type="checkbox" checked={c[k]} onChange={(e) => zet(k, e.target.checked)} aria-label={label} />
    </Rij>
  )

  const beschikbareGroepen = alleGroepen.filter((g) => !groepen.includes(g.code) && g.code !== c.code)
  const beschikbareLeden = alleMensen.filter((p) => !leden.includes(p.code))

  return (
    <div className="gb-editor">
      <aside className="paneel gb-lijst" aria-label={t('Alle gebruikers en groepen')}>
        <div className="paneel-kop"><strong>{t('Naam')}</strong></div>
        <ul>
          {data.ontvangers.filter((o) => o.actief || o.code === code).map((o) => (
            <li key={o.code}>
              <Link to={`/gebruikers/${encodeURIComponent(o.code)}`} className={o.code === code ? 'actief' : ''}>
                <TypeIcoon soort={o.soort} /> <span>{o.naam}</span>
              </Link>
            </li>
          ))}
        </ul>
      </aside>

      <div className="paneel gb-vorm">
        <div className="paneel-kop">
          <button className="icoonknop" onClick={() => navigate('/gebruikers')} title={t('Terug naar het overzicht')} aria-label={t('Terug naar het overzicht')}>←</button>
          <strong>{nieuw ? (persoon ? t('Nieuwe gebruiker') : t('Nieuwe groep')) : persoon ? t('Gebruiker bewerken') : t('Groep bewerken')}</strong>
        </div>
        <div className="formulier-inhoud">
          <p className="melding let-op-vlak">
            {t('Afgedwongen:')} <strong>{t('Actief')}</strong>{t(', de rollen')} <strong>{t('Beheerder')}</strong> {t('en')} <strong>{t('Valideren')}</strong>, <strong>{t('Kiesbaar')}</strong>{t(', en')} <strong>{t('Goedkeuren per bedrijf')}</strong> {t('met de goedkeurlimiet. Zoekrechten, de overige geavanceerde rechten, Controleren, Boeken, Valideren per bedrijf en notificaties worden al opgeslagen maar nog niet toegepast.')}
          </p>

          <div className="gb-kolommen">
            <div className="gb-kolom">
              <section className="gb-sectie">
                <h3>{persoon ? t('Persoonlijke informatie') : t('Groepsinformatie')}</h3>
                {persoon ? (
                  <>
                    <Rij label={t('Naam')}><span>{naamVolledig || '–'}</span></Rij>
                    <Rij label={t('Voornaam')}><input value={c.voornaam} onChange={(e) => zet('voornaam', e.target.value)} /></Rij>
                    <Rij label={t('Achternaam')}><input value={c.achternaam} onChange={(e) => zet('achternaam', e.target.value)} /></Rij>
                  </>
                ) : (
                  <Rij label={t('Naam')}><input value={c.naam} onChange={(e) => zet('naam', e.target.value)} /></Rij>
                )}
                <Rij label={t('Afkorting')} info={t('Korte code die in de route en bij Ligt bij getoond wordt, bv. CvdT of Dir.')}>
                  <input value={c.code} onChange={(e) => zet('code', e.target.value)} />
                </Rij>
                <Rij label={t('E-mail adres')} info={persoon ? t('Met dit adres logt de gebruiker in; bij de eerste login wordt het account gekoppeld.') : undefined}>
                  <input type="email" value={c.email} onChange={(e) => zet('email', e.target.value)} />
                </Rij>
                <Rij label={t('Taal')}>
                  <select value={c.taal} onChange={(e) => zet('taal', e.target.value)}>
                    <option value="nl">Nederlands (Nederland)</option>
                    <option value="en">English</option>
                  </select>
                </Rij>
                <Rij label={t('Actief')} info={t('Een niet-actieve gebruiker kan niet meer inloggen en komt niet meer in de lijst Naar.')}>
                  <input type="checkbox" checked={c.actief} onChange={(e) => zet('actief', e.target.checked)} aria-label={t('Actief')} />
                  {persoon && bestaand && <span className="stil klein"> {bestaand.user_id ? t('Heeft ingelogd') : t('Nog niet ingelogd')}</span>}
                </Rij>
              </section>

              <section className="gb-sectie">
                <h3>{t('Notificaties')}</h3>
                <Rij label={t('Notificatiefrequentie')}>
                  <select value={c.notificatie} onChange={(e) => zet('notificatie', e.target.value as Notificatie)}>
                    {(Object.keys(NOTIFICATIE_LABEL) as Notificatie[]).map((n) => <option key={n} value={n}>{NOTIFICATIE_LABEL[n]}</option>)}
                  </select>
                </Rij>
              </section>

              {persoon && (
                <section className="gb-sectie">
                  <h3>{t('Basisrechten')}</h3>
                  <Rij label={t('Is onderdeel van')}>
                    <div className="gb-chips">
                      {groepen.map((g) => (
                        <span key={g} className="gb-chip">
                          {alleGroepen.find((x) => x.code === g)?.naam ?? g}
                          <button onClick={() => setGroepen(groepen.filter((x) => x !== g))} aria-label={t('Verwijder uit {g}', { g })}>✕</button>
                        </span>
                      ))}
                      <select value="" onChange={(e) => e.target.value && setGroepen([...groepen, e.target.value])} aria-label={t('Groep toevoegen')}>
                        <option value="">{beschikbareGroepen.length ? t('+ Groep toevoegen') : t('Geen groepen beschikbaar')}</option>
                        {beschikbareGroepen.map((g) => <option key={g.code} value={g.code}>{g.naam}</option>)}
                      </select>
                    </div>
                  </Rij>
                  <Rij label={t('Zoekrechten')}>
                    <select value={c.zoekrechten} onChange={(e) => zet('zoekrechten', e.target.value as Zoekrechten)}>
                      {(Object.keys(ZOEKRECHTEN_LABEL) as Zoekrechten[]).map((z) => <option key={z} value={z}>{ZOEKRECHTEN_LABEL[z]}</option>)}
                    </select>
                  </Rij>
                  <Rij label={t('Goedkeurlimiet')} info={t('Het hoogste factuurbedrag (incl. btw) dat deze gebruiker mag goedkeuren.')}>
                    <label className="gb-inline">
                      <input type="checkbox" checked={c.limietAlle} onChange={(e) => zet('limietAlle', e.target.checked)} /> {t('Alle bedragen')}
                    </label>
                    {!c.limietAlle && (
                      <input className="gb-bedrag" inputMode="decimal" value={c.limiet} onChange={(e) => zet('limiet', e.target.value)} aria-label={t('Goedkeurlimiet in euro')} placeholder={t('bv. 5000')} />
                    )}
                  </Rij>
                </section>
              )}

              <section className="gb-sectie">
                <h3>{t('Geavanceerde rechten')}</h3>
                {aanvink('kiesbaar', t('Kiesbaar'), t('Kiesbaar: je kunt facturen aan deze gebruiker of groep opsturen.'))}
                {persoon && (
                  <>
                    {aanvink('mag_aanpassen', t('Mag documenten aanpassen'))}
                    {aanvink('mag_verwijderen', t('Mag documenten verwijderen'))}
                    {aanvink('vertrouwelijk', t('Mag vertrouwelijke documenten zien'))}
                    {aanvink('mag_zonder_herkend_bedrijf', t('Mag documenten zonder herkend bedrijf valideren'))}
                  </>
                )}
                <Rij label={t('Mag bijlagen verwijderen')}>
                  <select value={c.bijlagen_verwijderen} onChange={(e) => zet('bijlagen_verwijderen', e.target.value as Concept['bijlagen_verwijderen'])}>
                    <option value="geen">{t('Geen')}</option>
                    <option value="eigen">{t('Alleen eigen')}</option>
                    <option value="alle">{t('Alle')}</option>
                  </select>
                </Rij>
              </section>
            </div>

            <div className="gb-kolom">
              {persoon ? (
                <>
                  <section className="gb-sectie">
                    <h3>{t('Bedrijfsrechten')}</h3>
                    <p className="stil klein">
                      {t('Stel per administratie in wat de gebruiker mag. Een gebruiker kan voor hetzelfde bedrijf niet boeken én goedkeuren.')}
                    </p>
                    <table className="gb-matrix">
                      <thead>
                        <tr>
                          <th>{t('Bedrijf')}</th>
                          {KOLOMMEN.map((k) => <th key={k.key}>{k.label}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="alle">
                          <td>{t('Alle')}</td>
                          {KOLOMMEN.map((k) => {
                            const waarden = Object.values(rechten)
                            const allemaal = waarden.length > 0 && waarden.every((r) => r[k.key])
                            const botst = (k.key === 'boeken' && waarden.some((r) => r.goedkeuren)) || (k.key === 'goedkeuren' && waarden.some((r) => r.boeken))
                            return (
                              <td key={k.key}>
                                <input type="checkbox" checked={allemaal} disabled={botst && !allemaal} onChange={(e) => zetAlleRecht(k.key, e.target.checked)} aria-label={t('Alle bedrijven: {label}', { label: k.label })} />
                              </td>
                            )
                          })}
                        </tr>
                        {bedrijven.map((b) => (
                          <tr key={b.code}>
                            <td>{b.naam}</td>
                            {KOLOMMEN.map((k) => {
                              const r = rechten[b.code]
                              const botst = (k.key === 'boeken' && r?.goedkeuren) || (k.key === 'goedkeuren' && r?.boeken)
                              return (
                                <td key={k.key}>
                                  <input type="checkbox" checked={!!r?.[k.key]} disabled={!!botst} onChange={(e) => zetRecht(b.code, k.key, e.target.checked)} aria-label={`${b.naam}: ${k.label}`} />
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>

                  <section className="gb-sectie">
                    <h3>{t('Rollen')}</h3>
                    <p className="stil klein">
                      {t('Naast de gebruikersrechten kan een gebruiker rollen krijgen.')} <strong>{t('Valideren')}</strong> {t('geeft toegang tot Valideren en het verwerken van facturen;')} <strong>{t('Beheerder')}</strong> {t('geeft toegang tot dit scherm. Zonder Valideren kan een gebruiker alleen meekijken en routeren.')}
                    </p>
                    {(Object.keys(GEBRUIKERSROL_LABEL) as GebruikersRol[]).map((rol) => (
                      <Rij key={rol} label={GEBRUIKERSROL_LABEL[rol]}>
                        <input type="checkbox" checked={c.rollen.includes(rol)} onChange={(e) => zetRol(rol, e.target.checked)} aria-label={GEBRUIKERSROL_LABEL[rol]} />
                      </Rij>
                    ))}
                  </section>
                </>
              ) : (
                <section className="gb-sectie">
                  <h3>{t('Groepsleden')}</h3>
                  <div className="gb-toolbar">
                    <select value="" onChange={(e) => e.target.value && setLeden([...leden, e.target.value])} aria-label={t('Gebruiker toevoegen')}>
                      <option value="">{beschikbareLeden.length ? t('+ Gebruiker toevoegen') : t('Alle gebruikers zijn al lid')}</option>
                      {beschikbareLeden.map((p) => <option key={p.code} value={p.code}>{p.naam} ({p.code})</option>)}
                    </select>
                  </div>
                  <table className="gebruikers">
                    <thead><tr><th>{t('Gebruiker')}</th><th>{t('E-mail adres')}</th><th /></tr></thead>
                    <tbody>
                      {leden.length === 0 && <tr><td colSpan={3} className="stil leeg">{t('Nog geen leden.')}</td></tr>}
                      {leden.map((l) => {
                        const p = alleMensen.find((x) => x.code === l)
                        return (
                          <tr key={l}>
                            <td><TypeIcoon soort="persoon" /> {p?.naam ?? l}</td>
                            <td>{p?.email ?? ''}</td>
                            <td><button className="icoonknop" onClick={() => setLeden(leden.filter((x) => x !== l))} title={t('Uit de groep halen')} aria-label={t('{a} uit de groep halen', { a: p?.naam ?? l })}>✕</button></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </section>
              )}
            </div>
          </div>
        </div>
        <div className="gb-voet">
          {fout && <span className="fout">{fout}</span>}
          {melding && <span className="stil">{melding}</span>}
          <span className="gb-ruimte" />
          <button onClick={() => navigate('/gebruikers')}>{t('Annuleren')}</button>
          <button className="primair" onClick={opslaan} disabled={bezig}>{bezig ? t('Opslaan…') : t('Opslaan')}</button>
        </div>
      </div>
    </div>
  )
}
