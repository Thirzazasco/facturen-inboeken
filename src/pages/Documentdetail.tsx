import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BUCKET, db, supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useAdministratie } from '../lib/administratie'
import { isOrderfactuur } from '../lib/orderfactuur'
import { gaatNaarBc } from '../lib/regelrekenen'
import { bcLink, laatsteActie, ligtBij, startBcVerwerking, startBoeken, ververseBcRegels } from '../lib/bc'
import { bedrag, datum } from '../lib/format'
import {
  STATUS_LABEL,
  type Betalingsconditie,
  type BcRegel,
  type Betalingswijze,
  type Btwregel,
  type Document,
  type Factuur,
  type Factuurregel,
  type HistorieRij,
  type RouteOntvanger,
} from '../lib/types'
import { t } from '../lib/taal'

type RouteActie = 'opsturen' | 'goedkeuren' | 'terugsturen' | 'opmerking' | 'boeken_blokkeren'
type ActieKeuze = 'opnieuw' | 'terug' | RouteActie

const ACTIE_LABEL: Record<ActieKeuze, string> = {
  get opnieuw() { return t('Opnieuw naar BC sturen') },
  get terug() { return t('Terug naar valideren') },
  get opsturen() { return t('Opsturen') },
  get goedkeuren() { return t('Goedkeuren') },
  get terugsturen() { return t('Terugsturen') },
  get opmerking() { return t('Opmerking toevoegen') },
  get boeken_blokkeren() { return t('Boeken en blokkeren') },
}

const ROUTE_ACTIES: ActieKeuze[] = ['opsturen', 'goedkeuren', 'terugsturen', 'opmerking', 'boeken_blokkeren']
const isRouteActie = (a: ActieKeuze | ''): a is RouteActie => a !== '' && ROUTE_ACTIES.includes(a)

function tijd(t: string) {
  return new Date(t).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' })
}

/**
 * Documentdetailpagina zoals Blue10: gegevens + actie + historie links, boekingsdetails en PDF rechts.
 * Hier staat ook de knop "Open factuur in BC".
 */
/** BC-regeltypen (lineType) in gewone woorden. */
const BC_REGELTYPE: Record<string, string> = {
  get Comment() { return t('Opmerking') },
  get Account() { return t('Grootboekrekening') },
  get Item() { return t('Artikel') },
  get Resource() { return t('Resource') },
  get 'Fixed Asset'() { return t('Vast activum') },
  get Charge() { return t('Toeslag (artikel)') },
}

export default function Documentdetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { magWijzigen } = useAuth()
  const { bedrijven, naam } = useAdministratie()

  const [factuur, setFactuur] = useState<Factuur | null>(null)
  const [regels, setRegels] = useState<Factuurregel[]>([])
  const [btwregels, setBtwregels] = useState<Btwregel[]>([])
  const [bcRegels, setBcRegels] = useState<BcRegel[]>([])
  const [bcRegelsBezig, setBcRegelsBezig] = useState(false)
  const [historie, setHistorie] = useState<HistorieRij[]>([])
  const [documenten, setDocumenten] = useState<Document[]>([])
  const [docId, setDocId] = useState<string | null>(null)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [condities, setCondities] = useState<Betalingsconditie[]>([])
  const [wijzen, setWijzen] = useState<Betalingswijze[]>([])
  const [validator, setValidator] = useState<string | null>(null)
  const [goedkeurder, setGoedkeurder] = useState<string | null>(null)
  const [ontvangers, setOntvangers] = useState<RouteOntvanger[]>([])
  const [naarCode, setNaarCode] = useState('')
  const [opmerking, setOpmerking] = useState('')
  const [actie, setActie] = useState<ActieKeuze | ''>('')
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [laden, setLaden] = useState(true)

  const laad = useCallback(async () => {
    if (!id) return
    const { data: f, error } = await db().from('facturen').select('*').eq('id', id).single()
    if (error || !f) {
      setFout(error?.message ?? t('Document niet gevonden'))
      setLaden(false)
      return
    }
    setFactuur(f as Factuur)
    setLaden(false)

    const [r, b, h, bc] = await Promise.all([
      db().from('factuurregels').select('*').eq('factuur_id', id).order('regelnr'),
      db().from('btwregels').select('*').eq('factuur_id', id).order('regelnr'),
      db().rpc('historie', { p_factuur: id }),
      db().from('bc_regels').select('*').eq('factuur_id', id).order('volgorde'),
    ])
    setBcRegels((bc.data as BcRegel[]) ?? [])
    setRegels((r.data as Factuurregel[]) ?? [])
    setBtwregels((b.data as Btwregel[]) ?? [])
    setHistorie((h.data as HistorieRij[]) ?? [])
  }, [id])

  useEffect(() => {
    laad()
  }, [laad])

  // Zolang n8n bezig is met het concept in BC: elke paar seconden verversen.
  const wachtOpBc = !!factuur && ((factuur.status === 'goedgekeurd' && !factuur.bc_fout) || !!factuur.bc_bezig_sinds || (factuur.status === 'in_bc' && (!!factuur.bc_boeken_verzoek_op || !!factuur.bc_boek_bezig_sinds)))
  useEffect(() => {
    if (!wachtOpBc) return
    const t = setInterval(laad, 4000)
    return () => clearInterval(t)
  }, [wachtOpBc, laad])

  // Orderfactuur met een concept in BC: de regels worden daar aangevuld (Ontvangstregels ophalen). Bij het openen van de pagina
  // laten we n8n ze opnieuw uit BC lezen en tonen we daarna de opgeslagen momentopname.
  const orderMetConcept = !!factuur && !!factuur.bc_document_id && factuur.status === 'in_bc' && isOrderfactuur(factuur, bedrijven)
  useEffect(() => {
    if (!id || !orderMetConcept) return
    let actueel = true
    setBcRegelsBezig(true)
    ververseBcRegels(id).then(async () => {
      const { data } = await db().from('bc_regels').select('*').eq('factuur_id', id).order('volgorde')
      if (!actueel) return
      setBcRegels((data as BcRegel[]) ?? [])
      setBcRegelsBezig(false)
    })
    return () => {
      actueel = false
    }
  }, [id, orderMetConcept])

  // Het document (PDF) van deze factuur.
  const documentId = factuur?.document_id ?? null
  useEffect(() => {
    if (!documentId) return
    db()
      .from('documenten')
      .select('*')
      .eq('id', documentId)
      .single()
      .then(async ({ data: d }) => {
        const doc = d as Document | null
        if (!doc) return
        // Elke bijlage uit een mail is een eigen document; hier alleen het document van deze factuur.
        setDocumenten([doc])
        setDocId(documentId)
      })
  }, [documentId])

  const huidigDoc = documenten.find((d) => d.id === docId)
  useEffect(() => {
    setPdfUrl(null)
    if (!huidigDoc?.storage_pad) return
    supabase.storage
      .from(BUCKET)
      .createSignedUrl(huidigDoc.storage_pad, 60 * 30)
      .then(({ data }) => setPdfUrl(data?.signedUrl ?? null))
  }, [huidigDoc?.storage_pad])

  // Omschrijvingen van conditie en wijze, en wie de factuur goedkeurde.
  const bedrijfCode = factuur?.bc_bedrijf ?? null
  useEffect(() => {
    if (!bedrijfCode) return
    Promise.all([
      db().from('betalingscondities').select('*').eq('bc_bedrijf', bedrijfCode),
      db().from('betalingswijzen').select('*').eq('bc_bedrijf', bedrijfCode),
    ]).then(([c, w]) => {
      setCondities((c.data as Betalingsconditie[]) ?? [])
      setWijzen((w.data as Betalingswijze[]) ?? [])
    })
  }, [bedrijfCode])

  useEffect(() => {
    db()
      .from('route_ontvangers')
      .select('*')
      .eq('actief', true)
      .eq('kiesbaar', true)
      .order('volgorde')
      .order('naam')
      .then(({ data }) => setOntvangers((data as RouteOntvanger[]) ?? []))
  }, [])

  const beoordeeldDoor = factuur?.beoordeeld_door ?? null
  const goedgekeurdDoorId = factuur?.goedgekeurd_door ?? null
  useEffect(() => {
    const naamVan = (uid: string | null, zet: (n: string | null) => void) => {
      if (!uid) return zet(null)
      db()
        .from('gebruikers')
        .select('naam, email')
        .eq('user_id', uid)
        .maybeSingle()
        .then(({ data }) => zet(data?.naam ?? data?.email ?? null))
    }
    naamVan(beoordeeldDoor, setValidator)
    naamVan(goedgekeurdDoorId, setGoedkeurder)
  }, [beoordeeldDoor, goedgekeurdDoorId])

  if (laden) return <div className="paneel"><p className="stil leeg">{t('Laden…')}</p></div>
  if (!factuur) {
    return (
      <div className="paneel">
        <p className="fout leeg">{fout ?? t('Document niet gevonden')}</p>
        <p className="leeg"><Link to="/documenten">{t('Terug naar documenten')}</Link></p>
      </div>
    )
  }

  const bedrijf = bedrijven.find((b) => b.code === factuur.bc_bedrijf)
  const link = bcLink(factuur, bedrijf)
  const conditie = condities.find((c) => c.code === factuur.betalingsconditie)
  const wijze = wijzen.find((w) => w.code === factuur.betalingswijze)
  const heeftConcept = !!factuur.bc_document_id

  const acties: ActieKeuze[] = []
  if (magWijzigen) {
    if (factuur.status === 'goedgekeurd' && !heeftConcept) {
      if (factuur.bc_fout) acties.push('opnieuw')
      acties.push('terug')
    } else if (factuur.status === 'afgewezen' || factuur.status === 'geen_factuur') {
      acties.push('terug')
    }
  }

  // Route (opsturen, goedkeuren, ...): vanaf Verwerken, voor iedereen met toegang.
  const naVerwerken = ['goedgekeurd', 'in_bc', 'geboekt'].includes(factuur.status)
  if (naVerwerken) {
    // Boeken en blokkeren (zoals Blue10): alleen zolang het concept in BC staat en er nog geen verzoek loopt.
    if (factuur.status === 'in_bc' && !factuur.bc_boeken_verzoek_op && !factuur.bc_boek_bezig_sinds) acties.push('boeken_blokkeren')
    acties.push('opsturen')
    if (factuur.status !== 'goedgekeurd' && !factuur.goedgekeurd_door) acties.push('goedkeuren')
    if (historie.some((h) => h.actie === 'Opgestuurd')) acties.push('terugsturen')
    acties.push('opmerking')
  }
  const routeActie = isRouteActie(actie) ? actie : null
  const naarNodig = actie === 'opsturen'
  const naarKeuze = naarNodig || actie === 'goedkeuren' || actie === 'boeken_blokkeren'
  const opmerkingNodig = actie === 'terugsturen' || actie === 'opmerking'
  const kanUitvoeren = !!actie && !bezig && (!naarNodig || !!naarCode) && (!opmerkingNodig || opmerking.trim() !== '')
  // De route die de factuur tot nu toe heeft afgelegd (oud → nieuw).
  const laatsteRouteHistorie = historie.find((h) => h.actie === 'Opgestuurd' || h.actie === 'Teruggestuurd' || h.actie === 'Goedgekeurd')
  const laatsteRouteUitHistorie = laatsteRouteHistorie
    ? { actie: laatsteRouteHistorie.actie === 'Opgestuurd' ? 'opsturen' : laatsteRouteHistorie.actie === 'Teruggestuurd' ? 'terugsturen' : 'goedkeuren', tijdstip: laatsteRouteHistorie.tijdstip }
    : null
  const route = historie
    .filter((h) => ['Opgestuurd', 'Teruggestuurd', 'Goedgekeurd'].includes(h.actie))
    .slice()
    .reverse()

  let statusTekst: string = STATUS_LABEL[factuur.status]
  let statusSoort = ''
  if (factuur.status === 'goedgekeurd') {
    statusTekst = factuur.bc_fout ? t('Fout bij BC') : t('Wordt aangemaakt in BC…')
    statusSoort = factuur.bc_fout ? 'rood' : ''
  } else if (factuur.status === 'in_bc') {
    statusTekst = factuur.bc_bezig_sinds
      ? t('Regels en bijlage toevoegen…')
      : factuur.bc_boeken_verzoek_op || factuur.bc_boek_bezig_sinds
        ? t('Wordt geboekt in BC…')
        : t('Concept in BC')
  }

  async function voerUit() {
    if (!actie || !factuur) return
    setBezig(true)
    setFout(null)
    let error: { message: string } | null = null
    if (isRouteActie(actie)) {
      error = (
        await db().rpc('route_actie', {
          p_factuur: factuur.id,
          p_actie: actie,
          p_naar: actie === 'opsturen' || actie === 'boeken_blokkeren' ? naarCode || null : null,
          p_opmerking: opmerking.trim() || null,
        })
      ).error
      setBezig(false)
      if (error) return setFout(error.message)
      if (actie === 'boeken_blokkeren') startBoeken()
      setActie('')
      setNaarCode('')
      setOpmerking('')
      laad()
      return
    }
    if (actie === 'opnieuw') {
      error = (await db().rpc('bc_opnieuw', { p_id: factuur.id })).error
      if (!error) startBcVerwerking()
    } else if (factuur.status === 'goedgekeurd') {
      error = (await db().rpc('bc_terug_naar_valideren', { p_id: factuur.id })).error
    } else {
      error = (await db().from('facturen').update({ status: 'te_controleren' }).eq('id', factuur.id)).error
    }
    setBezig(false)
    if (error) return setFout(error.message)
    if (actie === 'terug') return navigate(`/valideren/${factuur.id}`)
    setActie('')
    laad()
  }

  const factuurDoc = documenten.find((d) => d.id === factuur.document_id)

  return (
    <div className="detail">
      <aside className="paneel detail-links" aria-label={t('Documentgegevens')}>
        <div className="paneel-kop">
          <button className="icoonknop" onClick={() => navigate('/documenten')} title={t('Terug naar documenten')} aria-label={t('Terug naar documenten')}>
            ←
          </button>
          <strong>{t('Documentdetailpagina: Inkoop')}</strong>
        </div>

        <div className="formulier-inhoud">
          <div className="detail-titel">
            <strong>
              {factuur.bc_crediteur_nr ? `${factuur.bc_crediteur_nr} - ` : ''}
              {factuur.leverancier_naam ?? t('(onbekende leverancier)')}
            </strong>
            <span className="stil">{naam(factuur.bc_bedrijf)}</span>
          </div>

          <dl className="gegevens">
            <dt>{t('Boekstuknummer')}</dt>
            <dd>{factuur.bc_document_nr ?? '–'}</dd>
            <dt>{t('Status')}</dt>
            <dd>
              <span className={`status-chip ${statusSoort}`}>{statusTekst}</span>
            </dd>
            <dt>{t('Factuurnummer')}</dt>
            <dd>{factuur.factuurnummer ?? '–'}</dd>
            <dt>{t('Totaalbedrag')}</dt>
            <dd>{bedrag(factuur.totaal_incl, factuur.valuta ?? 'EUR')}</dd>
            <dt>{t('Factuurdatum')}</dt>
            <dd>{datum(factuur.factuurdatum)}</dd>
            <dt>{t('Vervaldatum')}</dt>
            <dd>{datum(factuur.vervaldatum)}</dd>
            <dt>{t('Gevalideerd door')}</dt>
            <dd>{validator ?? '–'}</dd>
            <dt>{t('Ligt bij')}</dt>
            <dd>{ligtBij(factuur.status, factuur.ligt_bij)}</dd>
            <dt>{t('Goedgekeurd door')}</dt>
            <dd>{goedkeurder ?? '–'}</dd>
          </dl>

          {factuur.bc_fout && (
            <p className="melding fout-vlak">
              <strong>{t('BC kon het concept niet aanmaken.')}</strong> {factuur.bc_fout}
            </p>
          )}
          {factuur.bc_boek_fout && (
            <p className="fout">
              <strong>{t('Boeken in BC is niet gelukt.')}</strong> {factuur.bc_boek_fout}
            </p>
          )}
          {factuur.bc_blokkade && (
            <p className="stil klein">
              {t('Betaalblokkade in BC (veld Afwachten):')} <strong>{factuur.bc_blokkade}</strong>
            </p>
          )}
          {factuur.bc_info && (
            <p className="melding let-op-vlak">
              <strong>{t('Let op:')}</strong> {factuur.bc_info}
            </p>
          )}
          {factuur.afwijsreden && <p className="melding fout-vlak">{t('Afgewezen:')} {factuur.afwijsreden}</p>}

          {link ? (
            <a className="bc-knop" href={link} target="_blank" rel="noreferrer">
              <span aria-hidden>↗</span> {t('Open factuur in BC')}
            </a>
          ) : (
            <button className="bc-knop" disabled title={heeftConcept ? t('Geen BC-bedrijfsnaam bekend voor deze administratie') : t('Er staat nog geen concept in BC')}>
              <span aria-hidden>↗</span> {t('Open factuur in BC')}
            </button>
          )}
          {factuur.bc_omgeving && factuur.bc_omgeving !== 'Production' && (
            <p className="stil klein">{t('Dit concept staat in de BC-omgeving')} <strong>{factuur.bc_omgeving}</strong>.</p>
          )}

          <h3>{t('Actie')}</h3>
          {acties.length === 0 ? (
            <p className="stil klein">
              {factuur.status === 'te_controleren'
                ? t('Valideer de factuur eerst; daarna kun je hem opsturen.')
                : t('Geen acties beschikbaar.')}
            </p>
          ) : (
            <div className="actie-blok">
              <label className="actie-veld">
                <span>{t('Actie')}</span>
                <select value={actie} onChange={(e) => setActie(e.target.value as ActieKeuze | '')} aria-label={t('Actie')}>
                  <option value="">{t('Kies een actie')}</option>
                  {acties.map((a) => (
                    <option key={a} value={a}>{ACTIE_LABEL[a]}</option>
                  ))}
                </select>
              </label>
              {naarKeuze && (
                <label className={`actie-veld ${naarNodig && !naarCode ? 'actie-fout' : ''}`}>
                  <span>{t('Naar')}</span>
                  <select value={naarCode} onChange={(e) => setNaarCode(e.target.value)} aria-label={t('Naar')} aria-invalid={naarNodig && !naarCode}>
                    <option value="">{naarNodig ? t('Kies een persoon of groep') : t('Inkoopadministratie (standaard)')}</option>
                    {(['groep', 'persoon'] as const).map((soort) => (
                      <optgroup key={soort} label={soort === 'groep' ? t('Groepen') : t('Personen')}>
                        {ontvangers.filter((o) => o.soort === soort).map((o) => (
                          <option key={o.code} value={o.code}>{o.code} – {o.naam}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
              )}
              {routeActie && (
                <label className={`actie-veld ${opmerkingNodig && !opmerking.trim() ? 'actie-fout' : ''}`}>
                  <span>{t('Opmerking')}{opmerkingNodig ? '' : t(' (optioneel)')}</span>
                  <input value={opmerking} onChange={(e) => setOpmerking(e.target.value)} aria-label={t('Opmerking')} />
                </label>
              )}
              {actie === 'terugsturen' && <p className="stil klein">{t('De factuur gaat terug naar wie hem het laatst heeft opgestuurd.')}</p>}
              {route.length > 0 && (
                <details className="route">
                  <summary>{t('Route')}</summary>
                  <ol>
                    {route.map((r, i) => (
                      <li key={`${r.tijdstip}-${i}`}>
                        <span className="stil">{tijd(r.tijdstip)}</span> {r.actie}: {r.door}{r.naar ? ` → ${r.naar}` : ''}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              <div className="actie-uitvoeren">
                <button className="primair" disabled={!kanUitvoeren} onClick={voerUit}>{t('Uitvoeren')}</button>
              </div>
            </div>
          )}
          {fout && <p className="fout">{fout}</p>}

          <h3>{t('Historie')}</h3>
          <ul className="historie">
            {historie.length === 0 && <li className="stil">{t('Nog geen historie.')}</li>}
            {historie.map((h, i) => (
              <li key={`${h.tijdstip}-${i}`}>
                <div className="historie-kop">
                  <span className="stil">{tijd(h.tijdstip)}</span>
                  <span>{h.door}{h.naar ? ` → ${h.naar}` : ''}</span>
                </div>
                <div>{h.actie}</div>
                {h.opmerking && <div className="historie-opmerking">{h.opmerking}</div>}
              </li>
            ))}
          </ul>
          <p className="stil klein">{t('Laatste actie:')} {laatsteActie({ ...factuur, laatste_route: laatsteRouteUitHistorie })}</p>
        </div>
      </aside>

      <div className="detail-rechts">
        <section className="paneel boekingsdetails" aria-label={t('Boekingsdetails')}>
          <details open>
            <summary className="paneel-kop">
              <strong>{t('Boekingsdetails')}</strong>
            </summary>
            <div className="boekingsdetails-inhoud">
              <div className="boekingsrij">
                <span><span className="stil">{t('Betalingsconditie:')}</span> {factuur.betalingsconditie ? `${factuur.betalingsconditie}${conditie?.omschrijving ? ` - ${conditie.omschrijving}` : ''}` : '–'}</span>
                <span><span className="stil">{t('Betalingswijze:')}</span> {factuur.betalingswijze ? `${factuur.betalingswijze}${wijze?.omschrijving ? ` - ${wijze.omschrijving}` : ''}` : '–'}</span>
                <span><span className="stil">{t('Rapportage datum:')}</span> {datum(factuur.rapportagedatum)}</span>
                <span><span className="stil">{t('Type:')}</span> {factuur.is_creditnota ? t('Credit') : t('Debet')} · {factuur.valuta ?? 'EUR'}</span>
                {factuur.inkoopordernummer && <span><span className="stil">{t('Inkooporder:')}</span> {factuur.inkoopordernummer}</span>}
                {factuur.pakbonnummer && <span><span className="stil">{t('Pakbon:')}</span> {factuur.pakbonnummer}</span>}
              </div>

              {isOrderfactuur(factuur, bedrijven) && factuur.bc_document_id && (
                <>
                  <p className="stil klein">
                    {t('Regels in BC')}
                    {bcRegels.length > 0 && t(' (bijgewerkt {a})', { a: new Date(bcRegels[0].bijgewerkt_op).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) })}
                    {bcRegelsBezig && t(' – ophalen uit BC…')}
                  </p>
                  <table className="regels">
                    <thead>
                      <tr>
                        <th>{t('Type')}</th>
                        <th>{t('Code')}</th>
                        <th>{t('Omschrijving')}</th>
                        <th className="getal">{t('Aantal')}</th>
                        <th className="getal">{t('Prijs')}</th>
                        <th className="getal">{t('Netto')}</th>
                        <th className="getal">{t('Btw %')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bcRegels.length === 0 && (
                        <tr><td colSpan={7} className="stil">{bcRegelsBezig ? t('Regels ophalen…') : t('Nog geen regels in BC.')}</td></tr>
                      )}
                      {bcRegels.map((r) => {
                        const opm = r.regeltype === 'Comment'
                        return (
                          <tr key={r.id}>
                            <td>{BC_REGELTYPE[r.regeltype ?? ''] ?? r.regeltype ?? ''}</td>
                            <td>{r.nummer ?? ''}</td>
                            <td title={r.omschrijving ?? ''}>{r.omschrijving ?? '–'}</td>
                            <td className="getal">{opm || r.aantal == null ? '' : Number(r.aantal)}</td>
                            <td className="getal">{opm || r.prijs == null ? '' : bedrag(r.prijs, factuur.valuta ?? 'EUR')}</td>
                            <td className="getal">{opm || r.bedrag_excl == null ? '' : bedrag(r.bedrag_excl, factuur.valuta ?? 'EUR')}</td>
                            <td className="getal">{opm || r.btw_pct == null ? '' : `${Number(r.btw_pct)}%`}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </>
              )}

              <table className="regels">
                {!isOrderfactuur(factuur, bedrijven) && (
                <thead>
                  <tr>
                    <th>{t('Omschrijving')}</th>
                    <th>{t('Grootboek')}</th>
                    <th className="getal">{t('Netto')}</th>
                    <th className="getal">{t('Btw %')}</th>
                  </tr>
                </thead>
                )}
                {!isOrderfactuur(factuur, bedrijven) && (
                <tbody>
                  {regels.length === 0 && (
                    <tr><td colSpan={4} className="stil">{t('Geen factuurregels.')}</td></tr>
                  )}
                  {regels.map((r) => (
                    <tr key={r.id} className={gaatNaarBc(r) ? '' : 'zonder-gb'}>
                      <td title={r.omschrijving ?? ''}>{r.omschrijving ?? '–'}</td>
                      <td>{r.regeltype === 'toeslag_artikel' ? (r.artikel_nr ? t('Toeslag {artikel_nr}', { artikel_nr: r.artikel_nr }) : <span className="stil">{t('toeslag zonder code')}</span>) : (r.grootboekrekening ?? <span className="stil">{t('niet ingevuld')}</span>)}</td>
                      <td className="getal">{bedrag(r.bedrag_excl, factuur.valuta ?? 'EUR')}</td>
                      <td className="getal">{r.btw_pct != null ? `${Number(r.btw_pct)}%` : ''}</td>
                    </tr>
                  ))}
                </tbody>
                )}
                {btwregels.length > 0 && (
                  <tfoot>
                    {btwregels.map((b) => (
                      <tr key={b.id}>
                        <td colSpan={3} className="stil">{t('Btw')} {b.btw_pct != null ? `${Number(b.btw_pct)}%` : 'verlegd'}</td>
                        <td className="getal">{bedrag(b.bedrag_excl, factuur.valuta ?? 'EUR')}</td>
                        <td className="getal">{bedrag(b.btw_bedrag, factuur.valuta ?? 'EUR')}</td>
                      </tr>
                    ))}
                  </tfoot>
                )}
              </table>
              {isOrderfactuur(factuur, bedrijven) ? (
                <p className="stil klein">{t('Coderen in BC')}{factuur.inkoopordernummer ? ` (${factuur.inkoopordernummer})` : ''}{t(': de inkoopadministratie maakt de regels in BC (bij een inkooporder met Ontvangstregels ophalen); zodra ze in het concept staan, worden ze hierboven getoond.')}</p>
              ) : (
                <>
                  {regels.some((r) => !gaatNaarBc(r) && r.regeltype !== 'opmerking') && (
                    <p className="stil klein">{t('Regels zonder grootboekrekening (of een toeslag zonder code) zijn niet naar BC gestuurd; die maakt de inkoopadministratie in BC af.')}</p>
                  )}
                  {regels.some((r) => r.regeltype === 'toeslag_artikel' && gaatNaarBc(r)) && (
                    <p className="stil klein">{t('Toeslagregels staan als Toeslag (artikel) op het concept; wijs ze in BC toe aan de ontvangsten (artikeltoewijzing, aantal toe te wijzen) voordat je boekt.')}</p>
                  )}
                </>
              )}
            </div>
          </details>
        </section>

        <section className="paneel document" aria-label={t('Document')}>
          <div className="paneel-kop tabs-kop">
            <button className={`tab ${!huidigDoc || huidigDoc.id === factuur.document_id ? 'actief' : ''}`} onClick={() => factuur.document_id && setDocId(factuur.document_id)}>
              {t('Inkoopfactuur')}
            </button>
            <span className="kop-acties">
              {pdfUrl && (
                <a className="icoonknop" href={pdfUrl} target="_blank" rel="noreferrer" title={t('PDF openen in nieuw tabblad')} aria-label={t('PDF openen')}>
                  ⤓
                </a>
              )}
            </span>
          </div>
          {pdfUrl ? (
            <iframe src={pdfUrl} title={t('Factuur-PDF')} />
          ) : (
            <p className="stil leeg">{factuurDoc || huidigDoc ? t('PDF laden…') : t('Geen PDF beschikbaar.')}</p>
          )}
        </section>
      </div>
    </div>
  )
}
