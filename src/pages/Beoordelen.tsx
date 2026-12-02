import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BUCKET, db, supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { useAdministratie } from '../lib/administratie'
import { BedragInvoer, Veld, Zoeklijst, type Optie } from '../lib/invoer'
import { DocumentToevoegen } from '../lib/uploaden'
import { DocumentSplitsen } from '../lib/splitsen'
import PdfLezer from '../lib/pdflezer'
import { SelectieKnop } from '../lib/selectie'
import { leesBedragUitTekst, leesDatum, plakTekst } from '../lib/selectietekst'
import { berekenVervaldatum, heeftFouten, somBtw, valideer } from '../lib/validatie'
import { bedrag, datum } from '../lib/format'
import { startBcVerwerking } from '../lib/bc'
import { useRekeningen } from '../lib/grootboek'
import Regelgrid from '../lib/regelgrid'
import { isOrderfactuur } from '../lib/orderfactuur'
import { gaatNaarBc, naarToeslag } from '../lib/regelrekenen'
import { herrekenRegel, regelBedragen } from '../lib/regelrekenen'
import {
  STATUS_LABEL,
  type Betalingsconditie,
  type Betalingswijze,
  type Btwregel,
  type Controle,
  type Crediteur,
  type Document,
  type Factuur,
  type Factuurregel,
} from '../lib/types'
import { t } from '../lib/taal'
import { VEILIGHEID_KOLOMMEN, VeiligheidsPaneel, useVeiligheid } from '../lib/veiligheid'

interface LijstRij {
  id: string
  leverancier_naam: string | null
  bc_crediteur_nr: string | null
  bc_bedrijf: string | null
  factuurnummer: string | null
  totaal_incl: number | null
  valuta: string | null
}

/**
 * Valideerscherm zoals Blue10: documentlijst | formulier | PDF.
 * /valideren kiest automatisch het eerste document; /factuur/:id opent een specifiek document (elke status).
 */
export default function Beoordelen() {
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const bedrijfFilter = params.get('bedrijf')
  const navigate = useNavigate()
  const { inSelectie, naam, selectie } = useAdministratie()

  const [lijst, setLijst] = useState<LijstRij[]>([])
  const [lijstGeladen, setLijstGeladen] = useState(false)
  const [lijstOpen, setLijstOpen] = useState(true)
  const [breedte, setBreedte] = useState(leesBreedte)
  const zetBreedte = useCallback((px: number) => {
    setBreedte(px)
    try {
      localStorage.setItem(BREEDTE_KEY, String(px))
    } catch {
      /* opslaan mislukt: niet erg */
    }
  }, [])

  const laadLijst = useCallback(async () => {
    const { data } = await db()
      .from('facturen')
      .select('id, leverancier_naam, bc_crediteur_nr, bc_bedrijf, factuurnummer, totaal_incl, valuta')
      .eq('status', 'te_controleren')
      .order('aangemaakt_op', { ascending: true })
      .limit(500)
    setLijst((data as LijstRij[]) ?? [])
    setLijstGeladen(true)
  }, [])

  useEffect(() => {
    laadLijst()
  }, [laadLijst])

  const zichtbaar = useMemo(
    () => lijst.filter((r) => (bedrijfFilter ? r.bc_bedrijf === bedrijfFilter : inSelectie(r.bc_bedrijf))),
    [lijst, bedrijfFilter, inSelectie],
  )

  const zoekterm = bedrijfFilter ? `?bedrijf=${bedrijfFilter}` : ''

  // Zonder id: open het eerste document uit de selectie.
  useEffect(() => {
    if (!id && lijstGeladen && zichtbaar.length > 0) navigate(`/valideren/${zichtbaar[0].id}${zoekterm}`, { replace: true })
  }, [id, lijstGeladen, zichtbaar, navigate, zoekterm])

  function volgende(huidig: string) {
    const i = zichtbaar.findIndex((r) => r.id === huidig)
    const rest = zichtbaar.filter((r) => r.id !== huidig)
    const doel = rest[Math.min(Math.max(i, 0), rest.length - 1)]
    laadLijst()
    navigate(doel ? `/valideren/${doel.id}${zoekterm}` : `/valideren${zoekterm}`)
  }

  const standaardBedrijf = bedrijfFilter ?? (selectie.length === 1 ? selectie[0] : null)
  function naUploaden(nieuwId: string | null) {
    laadLijst()
    if (nieuwId) navigate(`/valideren/${nieuwId}${zoekterm}`)
  }

  return (
    <div className={`valideren ${lijstOpen ? '' : 'zonder-lijst'}`} style={{ '--form-breed': `${breedte}px` } as CSSProperties}>
      {lijstOpen && (
        <aside className="paneel doclijst" aria-label={t('Documenten')}>
          <div className="paneel-kop">
            <strong>{t('Documenten')}</strong>
            <span className="kop-acties">
              <DocumentToevoegen standaardBedrijf={standaardBedrijf} onKlaar={naUploaden} />
              <button className="icoonknop" onClick={() => setLijstOpen(false)} title={t('Lijst inklappen')} aria-label={t('Lijst inklappen')}>
                ←
              </button>
            </span>
          </div>
          <div className="doclijst-teller stil">
            {bedrijfFilter ? naam(bedrijfFilter) : t('Jouw selectie')} · {zichtbaar.length} / {lijst.length}
          </div>
          <ul>
            {lijstGeladen && zichtbaar.length === 0 && <li className="stil leeg">{t('Niets te valideren.')}</li>}
            {zichtbaar.map((r) => (
              <li key={r.id}>
                <Link
                  to={`/valideren/${r.id}${zoekterm}`}
                  className={`doc ${r.id === id ? 'actief' : ''} ${r.bc_crediteur_nr ? '' : 'zonder-lev'}`}
                >
                  <span className="doc-naam">{r.bc_crediteur_nr ? r.leverancier_naam : t('[Geen leverancier]')}</span>
                  <span className="doc-sub">
                    <span>{r.factuurnummer ?? '–'}</span>
                    <span className="getal">{bedrag(r.totaal_incl, r.valuta ?? 'EUR')}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      )}
      {!lijstOpen && (
        <button className="paneel lijst-uitklap" onClick={() => setLijstOpen(true)} title={t('Lijst uitklappen')} aria-label={t('Lijst uitklappen')}>
          →
        </button>
      )}

      {id ? (
        <Formulier key={id} id={id} onVerwerkt={() => volgende(id)} onOpgeslagen={laadLijst} breedte={breedte} onBreedte={zetBreedte} />
      ) : (
        <div className="paneel leeg-paneel">
          <p className="stil">{lijstGeladen ? t('Er zijn geen documenten om te valideren in deze selectie.') : t('Laden…')}</p>
          <p>
            <Link to="/">{t('Naar het dashboard')}</Link>
          </p>
          <p className="stil klein">
            {t('Factuur die niet via de postbus binnenkwam? Voeg hem toe met')} <DocumentToevoegen standaardBedrijf={standaardBedrijf} onKlaar={naUploaden} />
          </p>
        </div>
      )}
    </div>
  )
}

const BREEDTE_KEY = 'valideren-formulier-breedte'
const BREEDTE_STANDAARD = 560
const BREEDTE_MIN = 380

function leesBreedte(): number {
  try {
    const n = Number(localStorage.getItem(BREEDTE_KEY))
    return Number.isFinite(n) && n >= BREEDTE_MIN ? n : BREEDTE_STANDAARD
  } catch {
    return BREEDTE_STANDAARD
  }
}

/** Sleepbare scheiding tussen het formulier en het document. Dubbelklik = standaardbreedte; ook met pijltjestoetsen. */
function Splitter({ breedte, onChange }: { breedte: number; onChange: (px: number) => void }) {
  function begrens(px: number, el: HTMLElement): number {
    const grid = el.parentElement
    const rest = grid ? Math.max(BREEDTE_MIN, grid.clientWidth - 250 - 320) : 1200
    return Math.round(Math.min(rest, Math.max(BREEDTE_MIN, px)))
  }

  function start(e: ReactPointerEvent<HTMLDivElement>) {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const x0 = e.clientX
    const b0 = breedte
    const beweeg = (ev: PointerEvent) => onChange(begrens(b0 + ev.clientX - x0, el))
    const stop = () => {
      el.removeEventListener('pointermove', beweeg)
      el.removeEventListener('pointerup', stop)
      el.removeEventListener('pointercancel', stop)
    }
    el.addEventListener('pointermove', beweeg)
    el.addEventListener('pointerup', stop)
    el.addEventListener('pointercancel', stop)
  }

  function toets(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowLeft') onChange(begrens(breedte - 30, e.currentTarget))
    else if (e.key === 'ArrowRight') onChange(begrens(breedte + 30, e.currentTarget))
    else return
    e.preventDefault()
  }

  return (
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Breedte formulier en document aanpassen')}
      aria-valuenow={breedte}
      tabIndex={0}
      title={t('Sleep om de breedte aan te passen (dubbelklik = standaard)')}
      onPointerDown={start}
      onDoubleClick={() => onChange(BREEDTE_STANDAARD)}
      onKeyDown={toets}
    />
  )
}

function Formulier({ id, onVerwerkt, onOpgeslagen, breedte, onBreedte }: { id: string; onVerwerkt: () => void; onOpgeslagen: () => void; breedte: number; onBreedte: (px: number) => void }) {
  const { magWijzigen } = useAuth()
  const { bedrijven } = useAdministratie()

  const [factuur, setFactuur] = useState<Factuur | null>(null)
  const [btwregels, setBtwregels] = useState<Btwregel[]>([])
  const [verwijderdeBtw, setVerwijderdeBtw] = useState<string[]>([])
  const [regels, setRegels] = useState<Factuurregel[]>([])
  const [controles, setControles] = useState<Controle[]>([])
  const [crediteuren, setCrediteuren] = useState<Crediteur[]>([])
  const [condities, setCondities] = useState<Betalingsconditie[]>([])
  const [wijzen, setWijzen] = useState<Betalingswijze[]>([])
  const veiligheid = useVeiligheid()
  const [documenten, setDocumenten] = useState<Document[]>([])
  const [docId, setDocId] = useState<string | null>(null)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  /** laatst geselecteerde tekst in de PDF; de pijltjesknoppen naast de velden nemen die over */
  const [selectie, setSelectie] = useState('')
  const [fout, setFout] = useState<string | null>(null)
  const [melding, setMelding] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)
  const [gewijzigd, setGewijzigd] = useState(false)
  const [nieuweRegels, setNieuweRegels] = useState<string[]>([])
  const [verwijderdeRegels, setVerwijderdeRegels] = useState<string[]>([])
  const [uitlezenBezig, setUitlezenBezig] = useState(false)
  const rekeningen = useRekeningen(factuur?.bc_bedrijf)

  // Automatisch opslaan: een wijziging wordt na 1,5 s rust bewaard en bij het verlaten van de pagina meteen.
  const wijzigTeller = useRef(0)
  const lopend = useRef<Promise<boolean> | null>(null)
  const opslaanRef = useRef<() => Promise<boolean>>(async () => false)
  const kanOpslaanRef = useRef(false)
  function markeer() {
    wijzigTeller.current += 1
    setGewijzigd(true)
  }

  /** De database berekent de IBAN- en duplicaatuitkomst opnieuw na elke wijziging: alleen die velden bijwerken. */
  const herlaadVeiligheid = useCallback(async () => {
    if (!id) return
    const { data } = await db().from('facturen').select(VEILIGHEID_KOLOMMEN).eq('id', id).single()
    if (data) setFactuur((f) => (f ? { ...f, ...(data as unknown as Partial<Factuur>) } : f))
  }, [id])

  const laad = useCallback(async () => {
    const { data: f, error } = await db().from('facturen').select('*').eq('id', id).single()
    if (error) return setFout(error.message)
    setFactuur(f as Factuur)
    setGewijzigd(false)
    setVerwijderdeBtw([])
    setNieuweRegels([])
    setVerwijderdeRegels([])

    const [b, r, c] = await Promise.all([
      db().from('btwregels').select('*').eq('factuur_id', id).order('regelnr'),
      db().from('factuurregels').select('*').eq('factuur_id', id).order('regelnr'),
      db().from('controles').select('*').eq('factuur_id', id).order('naam'),
    ])
    setBtwregels((b.data as Btwregel[]) ?? [])
    setRegels((r.data as Factuurregel[]) ?? [])
    setControles((c.data as Controle[]) ?? [])

    if (f.document_id) {
      const { data: d } = await db().from('documenten').select('*').eq('id', f.document_id).single()
      const doc = d as Document | null
      // Elke bijlage uit een mail is een eigen document; hier alleen het document van deze factuur.
      if (doc) setDocumenten([doc])
      setDocId(f.document_id)
    }
  }, [id])

  useEffect(() => {
    laad()
  }, [laad])

  useEffect(() => {
    opslaanRef.current = () => opslaan(true)
    kanOpslaanRef.current = magWijzigen && factuur?.status === 'te_controleren' && !uitlezenBezig && gewijzigd
  })

  // Na 1,5 s zonder wijziging automatisch opslaan.
  useEffect(() => {
    if (!gewijzigd) return
    const t = setTimeout(() => {
      if (kanOpslaanRef.current) void opslaanRef.current()
    }, 1500)
    return () => clearTimeout(t)
  }, [gewijzigd, factuur, btwregels, regels])

  // Naar een andere pagina of een ander document: niet-opgeslagen wijzigingen meteen bewaren.
  useEffect(
    () => () => {
      if (kanOpslaanRef.current) void opslaanRef.current()
    },
    [],
  )

  // Browser sluiten of verversen met nog niet opgeslagen wijzigingen: eerst waarschuwen.
  useEffect(() => {
    if (!gewijzigd) return
    const w = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', w)
    return () => window.removeEventListener('beforeunload', w)
  }, [gewijzigd])

  // Handmatig toegevoegde factuur: n8n laat GPT het bestand uitlezen en vult de velden voor.
  // Zolang dat loopt (maximaal 2 minuten na toevoegen) is het formulier read-only en verversen we elke 3 s,
  // zodat jouw invoer de voorinvulling niet overschrijft.
  const uitgelezenMet = factuur?.uitgelezen_met ?? null
  const aangemaaktOp = factuur?.aangemaakt_op ?? null
  useEffect(() => {
    if (!aangemaaktOp || (uitgelezenMet !== 'handmatig' && uitgelezenMet !== 'bezig')) {
      setUitlezenBezig(false)
      return
    }
    const eind = new Date(aangemaaktOp).getTime() + 2 * 60 * 1000
    if (Date.now() >= eind) {
      setUitlezenBezig(false)
      return
    }
    setUitlezenBezig(true)
    const t = setInterval(() => {
      if (Date.now() >= eind) {
        setUitlezenBezig(false)
        clearInterval(t)
      } else {
        laad()
      }
    }, 3000)
    return () => clearInterval(t)
  }, [uitgelezenMet, aangemaaktOp, laad])

  // Stamgegevens van de gekozen administratie.
  const bedrijf = factuur?.bc_bedrijf ?? null

  useEffect(() => {
    if (!bedrijf) {
      setCrediteuren([])
      setCondities([])
      setWijzen([])
      return
    }
    Promise.all([
      db()
        .from('crediteuren')
        .select('bc_bedrijf, bc_nr, naam, btw_nummer, kvk, iban, plaats, betalingsconditie, betalingswijze, valuta, geblokkeerd')
        .eq('bc_bedrijf', bedrijf)
        .order('naam')
        .limit(5000),
      db().from('betalingscondities').select('*').eq('bc_bedrijf', bedrijf).order('code'),
      db().from('betalingswijzen').select('*').eq('bc_bedrijf', bedrijf).order('code'),
    ]).then(([cr, co, wi]) => {
      setCrediteuren((cr.data as Crediteur[]) ?? [])
      setCondities((co.data as Betalingsconditie[]) ?? [])
      setWijzen((wi.data as Betalingswijze[]) ?? [])
    })
  }, [bedrijf])

  // PDF van het gekozen document.
  const huidigDoc = documenten.find((d) => d.id === docId)
  useEffect(() => {
    setPdfUrl(null)
    setSelectie('')
    if (!huidigDoc?.storage_pad) return
    supabase.storage
      .from(BUCKET)
      .createSignedUrl(huidigDoc.storage_pad, 60 * 30)
      .then(({ data }) => setPdfUrl(data?.signedUrl ?? null))
  }, [huidigDoc?.storage_pad])

  const crediteurOpties = useMemo<Optie[]>(
    () =>
      crediteuren.map((c) => ({
        waarde: c.bc_nr,
        label: `${c.bc_nr} - ${c.naam ?? ''}`,
        sub: [c.plaats, c.btw_nummer, c.geblokkeerd ? t('geblokkeerd: {geblokkeerd}', { geblokkeerd: c.geblokkeerd }) : null].filter(Boolean).join(' · '),
      })),
    [crediteuren],
  )

  if (fout && !factuur) return <div className="paneel"><p className="fout">{fout}</p></div>
  if (!factuur) return <div className="paneel"><p className="stil">{t('Laden…')}</p></div>

  const bewerkbaar = magWijzigen && factuur.status === 'te_controleren' && !uitlezenBezig
  const orderfactuur = isOrderfactuur(factuur, bedrijven)
  const meldingen = valideer(factuur, btwregels, {
    crediteuren,
    condities,
    veiligheid,
    regels: orderfactuur ? undefined : regels,
  })
  const blokkeert = heeftFouten(meldingen)
  const som = somBtw(btwregels)
  const crediteur = crediteuren.find((c) => c.bc_nr === factuur.bc_crediteur_nr)
  const conditie = condities.find((c) => c.code === factuur.betalingsconditie)
  const vervaldatum = berekenVervaldatum(factuur.factuurdatum, conditie) ?? factuur.vervaldatum
  const mislukteControles = controles.filter((c) => !c.ok)

  function zet<K extends keyof Factuur>(key: K, waarde: Factuur[K]) {
    setFactuur((f) => (f ? { ...f, [key]: waarde } : f))
    markeer()
    setMelding(null)
  }

  function kiesCrediteur(nr: string | null) {
    const c = crediteuren.find((x) => x.bc_nr === nr)
    setFactuur((f) =>
      f
        ? {
            ...f,
            bc_crediteur_nr: nr,
            leverancier_naam: c?.naam ?? f.leverancier_naam,
            // Net als Blue10: standaardwaarden van de leverancier overnemen.
            betalingsconditie: c?.betalingsconditie ?? f.betalingsconditie,
            betalingswijze: c?.betalingswijze ?? f.betalingswijze,
            valuta: c?.valuta || f.valuta,
          }
        : f,
    )
    markeer()
  }

  function kiesAdministratie(code: string) {
    setFactuur((f) => (f ? { ...f, bc_bedrijf: code || null, bc_crediteur_nr: null, betalingsconditie: null, betalingswijze: null } : f))
    markeer()
  }

  function zetBtw(rid: string, wijziging: Partial<Btwregel>) {
    setBtwregels((rs) =>
      rs.map((r) => {
        if (r.id !== rid) return r
        const nieuw = { ...r, ...wijziging }
        // Btw-bedrag automatisch uitrekenen als het percentage of het bedrag excl. verandert.
        if (('btw_pct' in wijziging || 'bedrag_excl' in wijziging) && !('btw_bedrag' in wijziging) && nieuw.btw_pct != null) {
          nieuw.btw_bedrag = Math.round(Number(nieuw.bedrag_excl) * Number(nieuw.btw_pct)) / 100
        }
        return nieuw
      }),
    )
    markeer()
  }

  function btwToevoegen() {
    const regelnr = btwregels.reduce((m, r) => Math.max(m, r.regelnr), 0) + 1
    setBtwregels((rs) => [
      ...rs,
      { id: crypto.randomUUID(), factuur_id: id, regelnr, btw_pct: 21, bedrag_excl: 0, btw_bedrag: 0, nieuw: true },
    ])
    markeer()
  }

  function btwVerwijderen(r: Btwregel) {
    setBtwregels((rs) => rs.filter((x) => x.id !== r.id))
    if (!r.nieuw) setVerwijderdeBtw((v) => [...v, r.id])
    markeer()
  }

  function wijzigRegel(rid: string, wijziging: Partial<Factuurregel>, bruto?: number | null) {
    setRegels((rs) =>
      rs.map((r) => {
        if (r.id !== rid) return r
        const w = { ...wijziging }
        // Een ander regeltype heeft geen grootboek (meer).
        if (w.regeltype && w.regeltype !== 'grootboek') w.grootboekrekening = null
        if (w.regeltype === 'grootboek' || w.regeltype === 'opmerking') w.artikel_nr = null
        const nieuw = herrekenRegel(r, w, bruto)
        if ('grootboekrekening' in w) nieuw.bron_codering = 'mens'
        return nieuw
      }),
    )
    markeer()
    setMelding(null)
  }

  /** Nieuwe regel onder regel `na` (of onderaan); krijgt het bedrag dat nog te coderen is. */
  function regelToevoegen(na: string | null) {
    const rest = Math.max(0, Math.round((som.excl - regels.reduce((s, r) => s + regelBedragen(r).netto, 0)) * 100) / 100)
    const ref = regels.find((r) => r.id === na) ?? regels[regels.length - 1]
    const nieuw: Factuurregel = {
      id: crypto.randomUUID(),
      factuur_id: id,
      regelnr: null,
      regeltype: 'grootboek',
      omschrijving: null,
      aantal: 1,
      prijs: rest,
      korting_pct: null,
      artikel_nr: null,
      bedrag_excl: rest,
      btw_pct: ref?.btw_pct ?? btwregels[0]?.btw_pct ?? 21,
      grootboekrekening: null,
      kostenplaats: null,
      bron_codering: null,
      voorstel_grootboek: null,
      voorstel_modus: null,
    }
    setRegels((rs) => {
      const i = na ? rs.findIndex((r) => r.id === na) : -1
      return i < 0 ? [...rs, nieuw] : [...rs.slice(0, i + 1), nieuw, ...rs.slice(i + 1)]
    })
    setNieuweRegels((n) => [...n, nieuw.id])
    markeer()
  }

  /** Gekozen regels samenvoegen tot één Toeslag (artikel)-regel per btw-percentage; komt op de plek van de eerste gekozen regel. */
  function regelsSamenvoegen(ids: string[], code: string, omschrijving: string | null) {
    const gekozen = regels.filter((r) => ids.includes(r.id))
    if (gekozen.length === 0) return
    const { regels: nieuw, verwijderd } = naarToeslag(gekozen, code, omschrijving, true)
    const eerste = regels.findIndex((r) => ids.includes(r.id))
    const rest = regels.filter((r) => !ids.includes(r.id))
    setRegels([...rest.slice(0, eerste), ...nieuw, ...rest.slice(eerste)])
    // Verdwenen regels verwijderen we ook in de database (als ze al waren opgeslagen).
    setNieuweRegels((n) => n.filter((x) => !verwijderd.includes(x)))
    setVerwijderdeRegels((v) => [...v, ...verwijderd])
    markeer()
    setMelding(null)
  }

  function regelVerwijderen(r: Factuurregel) {
    setRegels((rs) => rs.filter((x) => x.id !== r.id))
    // Ook een nieuwe regel kan al automatisch zijn opgeslagen; verwijderen van een niet-bestaande regel is onschadelijk.
    setNieuweRegels((n) => n.filter((x) => x !== r.id))
    setVerwijderdeRegels((v) => [...v, r.id])
    markeer()
  }

  /** Eén opslagactie tegelijk: een tweede wacht tot de eerste klaar is en slaat dan de nieuwste stand op. */
  async function opslaan(stil = false): Promise<boolean> {
    if (lopend.current) await lopend.current.catch(() => false)
    const p = opslaanNu(stil)
    lopend.current = p
    try {
      return await p
    } finally {
      if (lopend.current === p) lopend.current = null
    }
  }

  async function opslaanNu(stil: boolean): Promise<boolean> {
    if (!factuur) return false
    const teller = wijzigTeller.current
    const btwOpgeslagen = btwregels.map((r) => r.id)
    const regelsOpgeslagen = regels.map((r) => r.id)
    const verwijderdOpgeslagen = verwijderdeRegels
    const verwijderdeBtwOpgeslagen = verwijderdeBtw
    setBezig(true)
    setFout(null)
    const velden = {
      bc_bedrijf: factuur.bc_bedrijf,
      bc_crediteur_nr: factuur.bc_crediteur_nr,
      leverancier_naam: factuur.leverancier_naam,
      factuurnummer: factuur.factuurnummer?.trim() || null,
      omschrijving: factuur.omschrijving?.trim() || null,
      factuurdatum: factuur.factuurdatum,
      vervaldatum,
      betalingsconditie: factuur.betalingsconditie,
      betalingswijze: factuur.betalingswijze,
      rapportagedatum: factuur.rapportagedatum,
      valuta: factuur.valuta,
      is_creditnota: factuur.is_creditnota,
      pakbonnummer: factuur.pakbonnummer?.trim() || null,
      inkoopordernummer: factuur.inkoopordernummer?.trim() || null,
      via_inkooporder: factuur.via_inkooporder,
      opmerking: factuur.opmerking?.trim() || null,
      totaal_excl: som.excl,
      totaal_btw: som.btw,
      totaal_incl: factuur.totaal_incl,
    }
    const stoppen = (e: { message: string }) => {
      setFout(e.message)
      setBezig(false)
      return false
    }
    const { error } = await db().from('facturen').update(velden).eq('id', factuur.id)
    if (error) return stoppen(error)
    await herlaadVeiligheid()

    if (verwijderdeBtw.length) {
      const { error: e } = await db().from('btwregels').delete().in('id', verwijderdeBtw)
      if (e) return stoppen(e)
    }
    for (const r of btwregels) {
      const rij = { regelnr: r.regelnr, btw_pct: r.btw_pct, bedrag_excl: r.bedrag_excl ?? 0, btw_bedrag: r.btw_bedrag ?? 0 }
      const { error: e } = r.nieuw
        ? await db().from('btwregels').insert({ ...rij, id: r.id, factuur_id: factuur.id })
        : await db().from('btwregels').update(rij).eq('id', r.id)
      if (e) return stoppen(e)
    }
    if (verwijderdeRegels.length) {
      const { error: e } = await db().from('factuurregels').delete().in('id', verwijderdeRegels)
      if (e) return stoppen(e)
    }
    for (const [i, r] of regels.entries()) {
      const { id: rid, ...regel } = r
      const rij = { ...regel, regelnr: i + 1 }
      const { error: e } = nieuweRegels.includes(rid)
        ? await db().from('factuurregels').insert({ ...rij, id: rid })
        : await db().from('factuurregels').update(rij).eq('id', rid)
      if (e) return stoppen(e)
    }
    // Alleen wat nu is opgeslagen als opgeslagen markeren: wat er tijdens het opslaan is bijgekomen blijft openstaan.
    setBtwregels((rs) => rs.map((r) => (btwOpgeslagen.includes(r.id) ? { ...r, nieuw: false } : r)))
    setVerwijderdeBtw((v) => v.filter((x) => !verwijderdeBtwOpgeslagen.includes(x)))
    setVerwijderdeRegels((v) => v.filter((x) => !verwijderdOpgeslagen.includes(x)))
    setNieuweRegels((n) => n.filter((x) => !regelsOpgeslagen.includes(x)))
    const ongewijzigdSindsStart = wijzigTeller.current === teller
    // Is de leverancier nu bekend en staan er regels zonder grootboek? Vul die in volgens de codering-regels.
    const nieuwToegevoegd = nieuweRegels.length > 0
    let ingevuld = 0
    if (!stil && !isOrderfactuur(factuur, bedrijven) && factuur.bc_crediteur_nr && regels.some((r) => r.regeltype === 'grootboek' && !r.grootboekrekening)) {
      const { data } = await db().rpc('codering_toepassen', { p_factuur: factuur.id })
      if (typeof data === 'number') ingevuld = data
    }
    // Nieuwe regels kunnen door de database zijn gecodeerd: opnieuw laden zodat het scherm klopt.
    // Alleen als je ondertussen niets hebt veranderd; anders zou het herladen jouw invoer overschrijven.
    if ((ingevuld > 0 || nieuwToegevoegd) && ongewijzigdSindsStart) {
      await laad()
      if (ingevuld > 0) setMelding(t('Grootboek ingevuld volgens de codering van deze leverancier'))
    }
    setBezig(false)
    if (ongewijzigdSindsStart) setGewijzigd(false)
    onOpgeslagen()
    return true
  }

  async function conceptOpslaan() {
    if (await opslaan()) setMelding(t('Opgeslagen'))
  }

  async function zetStatus(status: 'goedgekeurd' | 'afgewezen' | 'geen_factuur', afwijsreden?: string) {
    if (gewijzigd && !(await opslaan())) return
    setBezig(true)
    // Bij goedkeuren leggen we vast of het een orderfactuur is, zodat n8n niet zelf hoeft te rekenen.
    const velden = status === 'goedgekeurd'
      ? { status, afwijsreden: null, via_inkooporder: isOrderfactuur(factuur!, bedrijven) }
      : { status, afwijsreden: afwijsreden ?? null }
    const { error } = await db().from('facturen').update(velden).eq('id', factuur!.id)
    setBezig(false)
    if (error) return setFout(error.message)
    // Na goedkeuren maakt n8n het concept-inkoopfactuur in BC; de factuur staat vanaf nu bij Documenten.
    if (status === 'goedgekeurd') startBcVerwerking()
    onVerwerkt()
  }

  function afwijzen() {
    const reden = window.prompt(t('Reden van afwijzen'))
    if (reden && reden.trim()) zetStatus('afgewezen', reden.trim())
  }

  async function terugNaarControle() {
    setBezig(true)
    const { error } = await db().from('facturen').update({ status: 'te_controleren' }).eq('id', factuur!.id)
    setBezig(false)
    if (error) return setFout(error.message)
    laad()
  }

  return (
    <>
      <section className="paneel formulier" aria-label={t('Inkoopfactuur')}>
        <div className="paneel-kop">
          <strong>{t('Inkoopfactuur')}</strong>
          {factuur.status !== 'te_controleren' && <span className="label">{STATUS_LABEL[factuur.status]}</span>}
          {isOrderfactuur(factuur, bedrijven) && (
            <span className="label" title={t('De regels staan niet in deze app en worden in BC gecodeerd; controleer alleen de kop')}>{t('Coderen in BC')}</span>
          )}
          <span className="kop-acties">
            {bewerkbaar && (
              <>
                {huidigDoc && huidigDoc.id === factuur.document_id && huidigDoc.type === 'pdf' && huidigDoc.storage_pad && factuur.bc_bedrijf && (
                  <DocumentSplitsen
                    factuurId={factuur.id}
                    bedrijf={factuur.bc_bedrijf}
                    storagePad={huidigDoc.storage_pad}
                    bestandsnaam={huidigDoc.bestandsnaam}
                    disabled={bezig}
                    onKlaar={onVerwerkt}
                  />
                )}
                <button className="icoonknop" onClick={afwijzen} disabled={bezig} title={t('Afwijzen')} aria-label={t('Afwijzen')}>
                  🗑
                </button>
                <button
                  className="icoonknop"
                  onClick={() => zetStatus('geen_factuur')}
                  disabled={bezig}
                  title={t('Geen factuur (bv. herinnering of pakbon)')}
                  aria-label={t('Markeren als geen factuur')}
                >
                  ⊘
                </button>
              </>
            )}
            {pdfUrl && (
              <a className="icoonknop" href={pdfUrl} target="_blank" rel="noreferrer" title={t('PDF openen in nieuw tabblad')} aria-label={t('PDF openen')}>
                ⤓
              </a>
            )}
          </span>
        </div>

        <div className="formulier-inhoud">
          {fout && <p className="fout">{fout}</p>}
          {uitlezenBezig && <p className="stil">{t('GPT leest de factuur uit en vult de velden voor. Even geduld, het formulier is zo bewerkbaar.')}</p>}
          {uitgelezenMet === 'handmatig_mislukt' && factuur.status === 'te_controleren' && (
            <p className="fout klein">{t('Automatisch uitlezen is niet gelukt (zie Controles bij uitlezen). Vul de velden zelf in.')}</p>
          )}
          {factuur.bc_fout && <p className="fout">{t('BC:')} {factuur.bc_fout}</p>}
          {factuur.afwijsreden && <p className="fout">{t('Afgewezen:')} {factuur.afwijsreden}</p>}
          <VeiligheidsPaneel factuur={factuur} veiligheid={veiligheid} bewerkbaar={bewerkbaar} onGewijzigd={() => void herlaadVeiligheid()} />

          <Veld label={t('Administratie')} melding={meldingen.administratie}>
            <select disabled={!bewerkbaar} value={factuur.bc_bedrijf ?? ''} onChange={(e) => kiesAdministratie(e.target.value)} aria-label={t('Administratie')}>
              <option value="">{t('Kies een administratie')}</option>
              {bedrijven.map((b) => (
                <option key={b.code} value={b.code}>{b.naam}</option>
              ))}
            </select>
          </Veld>

          <Veld
            label={t('Leverancier')}
            melding={meldingen.leverancier}
            extra={
              crediteur ? (
                <span
                  className="info"
                  title={[crediteur.naam, crediteur.plaats, crediteur.btw_nummer, crediteur.iban].filter(Boolean).join('\n')}
                  aria-label={t('Gegevens leverancier')}
                >
                  {t('i')}
                </span>
              ) : null
            }
          >
            <Zoeklijst
              label={t('Leverancier')}
              opties={crediteurOpties}
              waarde={factuur.bc_crediteur_nr}
              onChange={kiesCrediteur}
              disabled={!bewerkbaar || !factuur.bc_bedrijf}
              placeholder={crediteuren.length ? t('Kies een leverancier') : t('Geen crediteuren gesynchroniseerd')}
            />
          </Veld>

          <Veld
            label={t('Factuurnummer')}
            melding={meldingen.factuurnummer}
            extra={<SelectieKnop selectie={selectie} disabled={!bewerkbaar} label={t('Factuurnummer')} onKies={(x, plus) => zet('factuurnummer', plakTekst(factuur.factuurnummer, x, plus))} />}
          >
            <input disabled={!bewerkbaar} value={factuur.factuurnummer ?? ''} onChange={(e) => zet('factuurnummer', e.target.value)} aria-label={t('Factuurnummer')} />
          </Veld>

          <Veld
            label={t('Omschrijving')}
            melding={meldingen.omschrijving}
            extra={<SelectieKnop selectie={selectie} disabled={!bewerkbaar} label={t('Omschrijving')} onKies={(x, plus) => zet('omschrijving', plakTekst(factuur.omschrijving, x, plus))} />}
          >
            <input disabled={!bewerkbaar} value={factuur.omschrijving ?? ''} onChange={(e) => zet('omschrijving', e.target.value)} aria-label={t('Omschrijving')} />
          </Veld>

          <Veld
            label={t('Factuurdatum')}
            melding={meldingen.factuurdatum}
            extra={
              <SelectieKnop
                selectie={leesDatum(selectie) ? selectie : ''}
                voorbeeld={leesDatum(selectie) ? datum(leesDatum(selectie)) : undefined}
                disabled={!bewerkbaar}
                label={t('Factuurdatum')}
                onKies={() => {
                  const d = leesDatum(selectie)
                  if (!d) return
                  const oud = factuur.factuurdatum
                  zet('factuurdatum', d)
                  if (!factuur.rapportagedatum || factuur.rapportagedatum === oud) zet('rapportagedatum', d)
                }}
              />
            }
          >
            <input
              type="date"
              disabled={!bewerkbaar}
              value={factuur.factuurdatum ?? ''}
              onChange={(e) => {
                const oud = factuur.factuurdatum
                zet('factuurdatum', e.target.value || null)
                // Rapportagedatum loopt mee zolang die gelijk was aan de factuurdatum.
                if (!factuur.rapportagedatum || factuur.rapportagedatum === oud) zet('rapportagedatum', e.target.value || null)
              }}
              aria-label={t('Factuurdatum')}
            />
          </Veld>

          <Veld label={t('Betalingsconditie')} melding={meldingen.betalingsconditie}>
            <select disabled={!bewerkbaar} value={factuur.betalingsconditie ?? ''} onChange={(e) => zet('betalingsconditie', e.target.value || null)} aria-label={t('Betalingsconditie')}>
              <option value="">{t('Kies een betalingsconditie')}</option>
              {factuur.betalingsconditie && !conditie && <option value={factuur.betalingsconditie}>{factuur.betalingsconditie} {t('(onbekend)')}</option>}
              {condities.map((c) => (
                <option key={c.code} value={c.code}>{c.code} - {c.omschrijving}</option>
              ))}
            </select>
          </Veld>
          {vervaldatum && <div className="veld-hint stil">{t('Vervalt op')} {datum(vervaldatum)}</div>}

          <Veld label={t('Betalingswijze')} melding={meldingen.betalingswijze}>
            <select disabled={!bewerkbaar} value={factuur.betalingswijze ?? ''} onChange={(e) => zet('betalingswijze', e.target.value || null)} aria-label={t('Betalingswijze')}>
              <option value="">{t('Selecteer een betalingswijze')}</option>
              {factuur.betalingswijze && !wijzen.some((w) => w.code === factuur.betalingswijze) && (
                <option value={factuur.betalingswijze}>{factuur.betalingswijze}</option>
              )}
              {wijzen.map((w) => (
                <option key={w.code} value={w.code}>{w.code} - {w.omschrijving}</option>
              ))}
            </select>
          </Veld>

          <Veld label={t('Rapportage datum')} melding={meldingen.rapportagedatum}>
            <input type="date" disabled={!bewerkbaar} value={factuur.rapportagedatum ?? ''} onChange={(e) => zet('rapportagedatum', e.target.value || null)} aria-label={t('Rapportagedatum')} />
          </Veld>

          <Veld label={t('Valuta / Type')} melding={meldingen.valuta}>
            <select className="valuta" disabled={!bewerkbaar} value={factuur.valuta ?? 'EUR'} onChange={(e) => zet('valuta', e.target.value)} aria-label={t('Valuta')}>
              {['EUR', 'USD', 'GBP', 'CHF', 'CNY', 'HKD', 'AED'].map((v) => (
                <option key={v}>{v}</option>
              ))}
              {factuur.valuta && !['EUR', 'USD', 'GBP', 'CHF', 'CNY', 'HKD', 'AED'].includes(factuur.valuta) && <option>{factuur.valuta}</option>}
            </select>
            <div className="schakelaar" role="group" aria-label={t('Type')}>
              <button disabled={!bewerkbaar} className={!factuur.is_creditnota ? 'aan' : ''} onClick={() => zet('is_creditnota', false)} aria-pressed={!factuur.is_creditnota}>
                {t('Debet')}
              </button>
              <button disabled={!bewerkbaar} className={factuur.is_creditnota ? 'aan' : ''} onClick={() => zet('is_creditnota', true)} aria-pressed={factuur.is_creditnota}>
                {t('Credit')}
              </button>
            </div>
          </Veld>

          <Veld
            label={t('Pakbonnummers')}
            extra={<SelectieKnop selectie={selectie} disabled={!bewerkbaar} label={t('Pakbonnummers')} onKies={(x, plus) => zet('pakbonnummer', plakTekst(factuur.pakbonnummer, x, plus))} />}
          >
            <input disabled={!bewerkbaar} value={factuur.pakbonnummer ?? ''} onChange={(e) => zet('pakbonnummer', e.target.value)} aria-label={t('Pakbonnummers')} />
          </Veld>

          <Veld
            label={t('Inkoopordernummer')}
            extra={<SelectieKnop selectie={selectie} disabled={!bewerkbaar} label={t('Inkoopordernummer')} onKies={(x, plus) => zet('inkoopordernummer', plakTekst(factuur.inkoopordernummer, x, plus))} />}
          >
            <input
              disabled={!bewerkbaar}
              value={factuur.inkoopordernummer ?? ''}
              placeholder={t('Geen inkooporders gekoppeld')}
              onChange={(e) => zet('inkoopordernummer', e.target.value)}
              aria-label={t('Inkoopordernummer')}
            />
          </Veld>

          {btwregels.map((r, i) => (
            <Veld
              key={r.id}
              label={t('Btw regel {n}', { n: i + 1 })}
              melding={i === 0 ? meldingen.btw : null}
              extra={
                bewerkbaar && btwregels.length > 1 ? (
                  <button className="icoonknop klein" onClick={() => btwVerwijderen(r)} title={t('Btw-regel verwijderen')} aria-label={t('Btw-regel {n} verwijderen', { n: i + 1 })}>
                    {t('×')}
                  </button>
                ) : null
              }
            >
              <div className="btw-rij">
                <BedragInvoer label={t('Bedrag excl. btw regel {n}', { n: i + 1 })} waarde={r.bedrag_excl} disabled={!bewerkbaar} onChange={(n) => zetBtw(r.id, { bedrag_excl: n ?? 0 })} />
                <BedragInvoer label={t('Btw-bedrag regel {n}', { n: i + 1 })} waarde={r.btw_bedrag} disabled={!bewerkbaar} onChange={(n) => zetBtw(r.id, { btw_bedrag: n ?? 0 })} />
                <select
                  className="pct"
                  disabled={!bewerkbaar}
                  value={r.btw_pct ?? ''}
                  onChange={(e) => zetBtw(r.id, { btw_pct: e.target.value === '' ? null : Number(e.target.value) })}
                  aria-label={t('Btw-percentage regel {n}', { n: i + 1 })}
                >
                  {[21, 9, 0].map((p) => (
                    <option key={p} value={p}>{p}%</option>
                  ))}
                  {r.btw_pct != null && ![21, 9, 0].includes(Number(r.btw_pct)) && <option value={r.btw_pct}>{r.btw_pct}%</option>}
                  <option value="">{t('verlegd')}</option>
                </select>
              </div>
            </Veld>
          ))}
          {btwregels.length === 0 && (
            <Veld label={t('Btw regel 1')} melding={meldingen.btw}>
              <span className="stil">{t('Geen btw-regels')}</span>
            </Veld>
          )}
          {bewerkbaar && (
            <div className="veld-hint">
              <button className="linkknop" onClick={btwToevoegen}>{t('+ Btw-regel toevoegen')}</button>
            </div>
          )}

          <Veld
            label={t('Totaalbedrag')}
            melding={meldingen.totaal}
            extra={
              <SelectieKnop
                selectie={leesBedragUitTekst(selectie) != null ? selectie : ''}
                voorbeeld={bedrag(leesBedragUitTekst(selectie), factuur.valuta ?? 'EUR')}
                disabled={!bewerkbaar}
                label={t('Totaal incl. btw')}
                onKies={() => zet('totaal_incl', leesBedragUitTekst(selectie))}
              />
            }
          >
            <div className="btw-rij">
              <input className="getal" disabled value={bedrag(som.excl).replace('€', '').trim()} aria-label={t('Totaal excl. btw')} />
              <input className="getal" disabled value={bedrag(som.btw).replace('€', '').trim()} aria-label={t('Totaal btw')} />
              <BedragInvoer label={t('Totaal incl. btw')} className="totaal" waarde={factuur.totaal_incl} disabled={!bewerkbaar} onChange={(n) => zet('totaal_incl', n)} />
            </div>
          </Veld>

          <Veld label={t('Regels')} melding={meldingen.regels}>
            <label className="vink">
              <input
                type="checkbox"
                disabled={!bewerkbaar}
                checked={orderfactuur}
                onChange={(e) => zet('via_inkooporder', e.target.checked)}
              />
              {t('Coderen in BC')}
            </label>
            <span className="klein stil">
              {orderfactuur
                ? t('De regels staan niet in deze app: de inkoopadministratie maakt ze in BC (bij een inkooporder met Ontvangstregels ophalen).')
                : regels.some((r) => r.regeltype !== 'opmerking')
                  ? t('{n} van de {m} regels gaan naar BC', {
                      n: regels.filter(gaatNaarBc).length,
                      m: regels.filter((r) => r.regeltype !== 'opmerking').length,
                    })
                  : t('Voeg regels toe, of vink Coderen in BC aan.')}
            </span>
          </Veld>

          <Veld
            label={t('Opmerking')}
            extra={<SelectieKnop selectie={selectie} disabled={!bewerkbaar} label={t('Opmerking')} onKies={(x, plus) => zet('opmerking', plakTekst(factuur.opmerking, x, plus))} />}
          >
            <textarea
              rows={3}
              disabled={!bewerkbaar}
              value={factuur.opmerking ?? ''}
              placeholder={t('Deze opmerking wordt getoond in de historie van het document')}
              onChange={(e) => zet('opmerking', e.target.value)}
              aria-label={t('Opmerking')}
            />
          </Veld>

          <details className="uitklap" open={mislukteControles.length > 0}>
            <summary>
              {t('Controles bij uitlezen')}{' '}
              <span className={mislukteControles.length ? 'fout' : 'ok'}>
                ({mislukteControles.length ? t('{length} niet ok', { length: mislukteControles.length }) : t('alles ok')})
              </span>
            </summary>
            <ul className="controles">
              {controles.length === 0 && <li className="stil">{t('Nog geen controles.')}</li>}
              {controles.map((c) => (
                <li key={c.id}>
                  <span className={`stip ${c.ok ? 'groen' : 'rood'}`} /> {c.naam}
                  {c.detail && <span className="stil"> – {c.detail}</span>}
                </li>
              ))}
            </ul>
            <p className="stil klein">
              {t('Uitgelezen met')} {factuur.uitgelezen_met ?? '–'}
              {factuur.zekerheid != null && t(' · zekerheid {a}%', { a: Math.round(Number(factuur.zekerheid) * 100) })}
              {factuur.leverancier_naam && t(' · op factuur: {leverancier_naam}', { leverancier_naam: factuur.leverancier_naam })}
              {factuur.leverancier_btw && ` · ${factuur.leverancier_btw}`}
              {factuur.leverancier_iban && ` · ${factuur.leverancier_iban}`}
            </p>
          </details>

          {factuur.beoordeeld_op && <p className="stil klein">{t('Beoordeeld op')} {datum(factuur.beoordeeld_op)}</p>}
          {factuur.status !== 'te_controleren' && (
            <p className="klein">
              <Link to={`/documenten/${factuur.id}`}>{t('Open documentdetailpagina')}</Link>
            </p>
          )}
        </div>

        {magWijzigen && (
          <div className="formulier-voet">
            {bewerkbaar ? (
              <>
                <button disabled={bezig || !gewijzigd} onClick={conceptOpslaan}>
                  {melding && !gewijzigd ? t('✓ Opgeslagen') : t('Concept opslaan')}
                </button>
                <button
                  className="primair"
                  disabled={bezig || blokkeert}
                  title={blokkeert ? t('Los eerst de rode velden op') : t('Goedkeuren: de factuur gaat naar Documenten en n8n maakt een concept-inkoopfactuur in BC')}
                  onClick={() => zetStatus('goedgekeurd')}
                >
                  {t('Verwerken')}
                </button>
              </>
            ) : (
              (factuur.status === 'afgewezen' || factuur.status === 'geen_factuur') && (
                <button disabled={bezig} onClick={terugNaarControle}>{t('Terug naar valideren')}</button>
              )
            )}
          </div>
        )}
      </section>

      <Splitter breedte={breedte} onChange={onBreedte} />

      <section className="paneel document" aria-label={t('Document')}>
        <div className="paneel-kop tabs-kop">
          <strong>{t('Document')}</strong>
          {huidigDoc?.bestandsnaam && <span className="stil klein bestandsnaam">{huidigDoc.bestandsnaam}</span>}
        </div>
        {selectie && (
          <div className="selectiebalk" role="status">
            <span className="stil klein">{t('Geselecteerd:')}</span>
            <span className="selectie-tekst" title={selectie}>{selectie}</span>
            <button className="icoonknop klein" onClick={() => setSelectie('')} title={t('Selectie wissen')} aria-label={t('Selectie wissen')}>
              {t('×')}
            </button>
          </div>
        )}
        {pdfUrl ? (
          huidigDoc?.type === 'pdf' ? (
            <PdfLezer key={pdfUrl} url={pdfUrl} onSelectie={setSelectie} />
          ) : (
            <iframe src={pdfUrl} title={t('Factuur-PDF')} />
          )
        ) : (
          <p className="stil leeg">{t('Geen PDF beschikbaar.')}</p>
        )}
      </section>

      {/* Alleen regels die naar BC gaan staan in de app: bij een orderfactuur komen de regels uit de ontvangst in BC. */}
      {!isOrderfactuur(factuur, bedrijven) && (
        <Regelgrid
          bedrijf={factuur.bc_bedrijf}
          regels={regels}
          rekeningen={rekeningen}
          bewerkbaar={bewerkbaar}
          selectie={selectie}
          totaalExcl={som.excl}
          totaalBtw={som.btw}
          onWijzig={wijzigRegel}
          onToevoegen={regelToevoegen}
          onVerwijder={regelVerwijderen}
          onSamenvoegen={regelsSamenvoegen}
        />
      )}
    </>
  )
}
