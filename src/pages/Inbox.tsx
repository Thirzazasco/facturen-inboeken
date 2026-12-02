import { useEffect, useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { db } from '../lib/supabase'
import type { Factuur } from '../lib/types'
import { bedrag, datum } from '../lib/format'
import { laatsteActie, ligtBij, type LaatsteRoute } from '../lib/bc'
import { useAdministratie } from '../lib/administratie'
import { isOrderfactuur } from '../lib/orderfactuur'
import { downloadBlob, maakXlsx, type ExcelKolom, type ExcelWaarde } from '../lib/excel'
import { stapVan, useMijnRoute } from '../lib/pijplijn'
import { t } from '../lib/taal'

type Rij = Pick<
  Factuur,
  | 'id'
  | 'status'
  | 'bc_bedrijf'
  | 'bc_crediteur_nr'
  | 'leverancier_naam'
  | 'factuurnummer'
  | 'factuurdatum'
  | 'vervaldatum'
  | 'totaal_excl'
  | 'totaal_incl'
  | 'valuta'
  | 'is_creditnota'
  | 'bc_document_nr'
  | 'bc_fout'
  | 'bc_boeken_verzoek_op'
  | 'bc_boek_bezig_sinds'
  | 'bc_blokkade'
  | 'bc_geboekt_op'
  | 'gesplitst_op'
  | 'bc_info'
  | 'inkoopordernummer'
  | 'via_inkooporder'
  | 'beoordeeld_door'
  | 'ligt_bij'
  | 'goedgekeurd_door'
  | 'goedgekeurd_op'
  | 'betaald_op'
  | 'aangemaakt_op'
  | 'bijgewerkt_op'
> & { laatste_route?: LaatsteRoute | null }

const KOLOMMEN =
  'id, status, bc_bedrijf, bc_crediteur_nr, leverancier_naam, factuurnummer, factuurdatum, vervaldatum, totaal_excl, totaal_incl, valuta, is_creditnota, bc_document_nr, bc_fout, bc_boeken_verzoek_op, bc_boek_bezig_sinds, bc_blokkade, bc_geboekt_op, gesplitst_op, bc_info, inkoopordernummer, via_inkooporder, beoordeeld_door, ligt_bij, goedgekeurd_door, goedgekeurd_op, betaald_op, aangemaakt_op, bijgewerkt_op'

/** De voorgedefinieerde weergaven van de keuzelijst Overzicht (zoals in Blue10). Leeg = alles. */
type Overzicht = '' | 'todo' | 'naar_bc' | 'fout' | 'concept' | 'goedkeuren' | 'geboekt' | 'betalen' | 'afgewezen' | 'geen_factuur'
const OVERZICHTEN: { key: Overzicht; label: string }[] = [
  { key: '', get label() { return t('Alle') } },
  { key: 'todo', label: 'To-do' },
  { key: 'naar_bc', get label() { return t('Naar BC') } },
  { key: 'fout', get label() { return t('Fout') } },
  { key: 'concept', get label() { return t('Concept in BC') } },
  { key: 'goedkeuren', get label() { return t('Goed te keuren') } },
  { key: 'geboekt', get label() { return t('Geboekt') } },
  { key: 'betalen', get label() { return t('Betalen') } },
  { key: 'afgewezen', get label() { return t('Afgewezen') } },
  { key: 'geen_factuur', get label() { return t('Geen factuur') } },
]
const OVERZICHT_KEYS = OVERZICHTEN.map((o) => o.key)

/** Oude links (?status=… of ?stap=…, bv. vanaf het dashboard) vertalen naar een overzicht. */
function overzichtUitParams(p: URLSearchParams): Overzicht {
  const o = p.get('overzicht') as Overzicht | null
  if (o !== null && OVERZICHT_KEYS.includes(o)) return o
  const stap = p.get('stap')
  if (stap === 'concept' || stap === 'goedkeuren' || stap === 'geboekt' || stap === 'betalen') return stap
  switch (p.get('status')) {
    case 'goedgekeurd': return 'naar_bc'
    case 'in_bc': return 'concept'
    case 'geboekt': return 'geboekt'
    case 'afgewezen': return 'afgewezen'
    case 'geen_factuur': return 'geen_factuur'
    default: return ''
  }
}

function inOverzicht(o: Overzicht, r: Rij, mijnCodes: string[]): boolean {
  switch (o) {
    case '': return true
    // Wat er nu van jou verwacht wordt: een fout bij aanmaken, of een factuur die bij jou (of je groep) ligt.
    case 'todo': return !!r.bc_fout || (!!r.ligt_bij && !r.goedgekeurd_op && mijnCodes.includes(r.ligt_bij))
    case 'naar_bc': return r.status === 'goedgekeurd'
    case 'fout': return !!r.bc_fout
    case 'concept': return stapVan(r) === 'concept'
    case 'goedkeuren': return stapVan(r) === 'goedkeuren'
    case 'geboekt': return r.status === 'geboekt'
    case 'betalen': return stapVan(r) === 'betalen'
    case 'afgewezen': return r.status === 'afgewezen'
    case 'geen_factuur': return r.status === 'geen_factuur'
  }
}

const naarGetal = (t: string): number | null => {
  const tekst = t.trim()
  // Nederlandse notatie (1.234,56) of gewoon 1234.56
  const n = Number(tekst.includes(',') ? tekst.replace(/\./g, '').replace(',', '.') : tekst)
  return tekst === '' || Number.isNaN(n) ? null : n
}

type SortKey = 'actie' | 'boekstuk' | 'leverancier' | 'factuurdatum' | 'vervaldatum' | 'administratie' | 'factuurnummer' | 'netto' | 'bedrag' | 'type' | 'ligtbij' | 'dagen' | 'import' | 'door' | 'valuta'

type Sortering = { key: SortKey; oplopend: boolean }

function Kop({ k, children, getal, sorteer, zet }: { k: SortKey; children: string; getal?: boolean; sorteer: Sortering; zet: (s: Sortering) => void }) {
  const actief = sorteer.key === k
  return (
    <th className={getal ? 'getal' : ''} aria-sort={actief ? (sorteer.oplopend ? 'ascending' : 'descending') : 'none'}>
      <button className="kop-sorteer" onClick={() => zet({ key: k, oplopend: actief ? !sorteer.oplopend : true })}>
        {children} <span aria-hidden>{actief ? (sorteer.oplopend ? '↑' : '↓') : '↕'}</span>
      </button>
    </th>
  )
}

/** 'Goedgekeurd door' komt uit de actie Goedkeuren (aan het einde van de route), niet uit de validatie in Valideren. */
const goedgekeurdDoor = (r: { goedgekeurd_door: string | null }, mensen: Record<string, string>) =>
  r.goedgekeurd_door ? (mensen[r.goedgekeurd_door] ?? '') : ''

const dagenGeleden = (t: string) => Math.max(0, Math.floor((Date.now() - new Date(t).getTime()) / 864e5))

type Ctx = { ligtNaam: (r: Rij) => string; naam: (code: string | null) => string; mensen: Record<string, string>; bedrijven: ReturnType<typeof useAdministratie>['bedrijven'] }

interface KolomDef {
  key: SortKey
  label: string
  getal?: boolean
  /** zichtbaar zolang de gebruiker niets anders kiest */
  standaard: boolean
  /** celtype in de Excel-export */
  excel: ExcelKolom['type']
  breedte: number
  cel: (r: Rij, c: Ctx) => ReactNode
  /** waarde in de Excel-export */
  waarde: (r: Rij, c: Ctx) => ExcelWaarde
}

const getalOfNull = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v))
const openLink = (r: Rij) => (r.status === 'te_controleren' ? `/valideren/${r.id}` : `/documenten/${r.id}`)

/** Alle kolommen van het overzicht, in vaste volgorde; de gebruiker kiest welke zichtbaar zijn (Kolominstellingen). */
const KOLOMMEN_DEF: KolomDef[] = [
  {
    key: 'actie', get label() { return t('Laatste actie') }, standaard: true, excel: 'tekst', breedte: 28,
    cel: (r) => (
      <>
        {r.bc_fout && <span className="rij-fout" title={r.bc_fout}>!</span>}
        {laatsteActie(r)}
        {r.bc_info && !r.bc_fout && <span className="rij-letop" title={r.bc_info}>●</span>}
      </>
    ),
    waarde: (r) => laatsteActie(r),
  },
  { key: 'boekstuk', get label() { return t('Boekstuknummer') }, standaard: true, excel: 'tekst', breedte: 16, cel: (r) => r.bc_document_nr ?? '–', waarde: (r) => r.bc_document_nr },
  {
    key: 'leverancier', get label() { return t('Leverancier') }, standaard: true, excel: 'tekst', breedte: 38,
    cel: (r, c) => (
      <>
        <Link to={openLink(r)} onClick={(e) => e.stopPropagation()}>
          {r.bc_crediteur_nr ? `${r.bc_crediteur_nr} - ` : ''}
          {r.leverancier_naam ?? t('(onbekend)')}
        </Link>
        {!r.bc_crediteur_nr && r.status === 'te_controleren' && <span className="label">{t('nieuwe leverancier')}</span>}
        {isOrderfactuur(r, c.bedrijven) && <span className="label" title={t('De regels worden in BC gecodeerd')}>{t('coderen in BC')}</span>}
      </>
    ),
    waarde: (r) => `${r.bc_crediteur_nr ? `${r.bc_crediteur_nr} - ` : ''}${r.leverancier_naam ?? t('(onbekend)')}`,
  },
  { key: 'factuurdatum', get label() { return t('Factuurdatum') }, standaard: true, excel: 'datum', breedte: 14, cel: (r) => datum(r.factuurdatum), waarde: (r) => r.factuurdatum },
  { key: 'vervaldatum', get label() { return t('Vervaldatum') }, standaard: true, excel: 'datum', breedte: 14, cel: (r) => datum(r.vervaldatum), waarde: (r) => r.vervaldatum },
  { key: 'administratie', get label() { return t('Administratie') }, standaard: true, excel: 'tekst', breedte: 20, cel: (r, c) => c.naam(r.bc_bedrijf), waarde: (r, c) => c.naam(r.bc_bedrijf) },
  { key: 'factuurnummer', get label() { return t('Factuurnummer') }, standaard: true, excel: 'tekst', breedte: 20, cel: (r) => r.factuurnummer ?? '–', waarde: (r) => r.factuurnummer },
  {
    key: 'netto', get label() { return t('Netto bedrag') }, getal: true, standaard: true, excel: 'bedrag', breedte: 14,
    cel: (r) => bedrag(r.totaal_excl, r.valuta ?? 'EUR'), waarde: (r) => getalOfNull(r.totaal_excl),
  },
  {
    key: 'bedrag', get label() { return t('Bedrag') }, getal: true, standaard: true, excel: 'bedrag', breedte: 14,
    cel: (r) => bedrag(r.totaal_incl, r.valuta ?? 'EUR'), waarde: (r) => getalOfNull(r.totaal_incl),
  },
  { key: 'valuta', get label() { return t('Valuta') }, standaard: false, excel: 'tekst', breedte: 8, cel: (r) => r.valuta ?? 'EUR', waarde: (r) => r.valuta ?? 'EUR' },
  {
    key: 'type', get label() { return t('Type') }, standaard: true, excel: 'tekst', breedte: 10,
    cel: (r) => (
      <span className={`type-bol ${r.is_creditnota ? 'credit' : 'debet'}`} title={r.is_creditnota ? t('Credit') : t('Debet')}>
        {r.is_creditnota ? 'C' : 'D'}
      </span>
    ),
    waarde: (r) => (r.is_creditnota ? t('Credit') : t('Debet')),
  },
  { key: 'ligtbij', get label() { return t('Ligt bij') }, standaard: true, excel: 'tekst', breedte: 22, cel: (r, c) => c.ligtNaam(r), waarde: (r, c) => c.ligtNaam(r) },
  { key: 'dagen', label: '# dagen', getal: true, standaard: true, excel: 'getal', breedte: 9, cel: (r) => dagenGeleden(r.bijgewerkt_op), waarde: (r) => dagenGeleden(r.bijgewerkt_op) },
  { key: 'import', get label() { return t('Importdatum') }, standaard: true, excel: 'datum', breedte: 14, cel: (r) => datum(r.aangemaakt_op), waarde: (r) => r.aangemaakt_op.slice(0, 10) },
  { key: 'door', get label() { return t('Goedgekeurd door') }, standaard: true, excel: 'tekst', breedte: 22, cel: (r, c) => goedgekeurdDoor(r, c.mensen), waarde: (r, c) => goedgekeurdDoor(r, c.mensen) },
]

const OPSLAG_VERBORGEN = 'documenten-kolommen-verborgen'
const STANDAARD_VERBORGEN: SortKey[] = KOLOMMEN_DEF.filter((k) => !k.standaard).map((k) => k.key)

/** Welke kolommen de gebruiker heeft uitgezet; wordt per browser onthouden. */
function leesVerborgen(): SortKey[] {
  try {
    const t = localStorage.getItem(OPSLAG_VERBORGEN)
    if (t) {
      const lijst = JSON.parse(t) as string[]
      return KOLOMMEN_DEF.map((k) => k.key).filter((k) => lijst.includes(k))
    }
  } catch {
    // geen toegang tot localStorage of ongeldige waarde: standaard
  }
  return STANDAARD_VERBORGEN
}

/** Documentenoverzicht zoals Inkoop in Blue10: filters, sorteerbare kolommen, klik op een rij voor de detailpagina. */
export default function Inbox() {
  const [params, setParams] = useSearchParams()
  const overzicht = overzichtUitParams(params)
  const bedrijf = params.get('bedrijf')
  // Vanaf het dashboard: alleen wat bij mij (of mijn groep) ligt.
  const alleenMijn = params.get('mijn') === '1'
  const { codes: mijnCodes } = useMijnRoute()
  const { inSelectie, naam, bedrijven } = useAdministratie()
  const navigate = useNavigate()

  const [rijen, setRijen] = useState<Rij[]>([])
  const [mensen, setMensen] = useState<Record<string, string>>({})
  const [ontvangers, setOntvangers] = useState<Record<string, string>>({})
  /** Alle actieve personen en groepen, ook als er nu niets bij hen ligt (voor het filter Ligt bij). */
  const [ontvangerNamen, setOntvangerNamen] = useState<string[]>([])
  const [laden, setLaden] = useState(true)
  const [fout, setFout] = useState<string | null>(null)

  const [leverancier, setLeverancier] = useState('')
  const [factuurnummer, setFactuurnummer] = useState('')
  const [boekstuk, setBoekstuk] = useState('')
  const [soort, setSoort] = useState<'' | 'D' | 'C'>('')
  const [van, setVan] = useState('')
  const [tot, setTot] = useState('')
  const [laatste, setLaatste] = useState('')
  const [ligt, setLigt] = useState<string[]>([])
  const [toonExtra, setToonExtra] = useState(false)
  const [open, setOpen] = useState(true)
  const [verborgen, setVerborgen] = useState<SortKey[]>(leesVerborgen)
  const [kolomMenu, setKolomMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const ligtRef = useRef<HTMLDetailsElement>(null)

  // Het keuzemenu van Ligt bij sluit als je ernaast klikt of op Escape drukt.
  useEffect(() => {
    const sluit = (e: Event) => {
      const d = ligtRef.current
      if (!d || !d.open) return
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node)) d.open = false
    }
    document.addEventListener('mousedown', sluit)
    document.addEventListener('keydown', sluit)
    return () => {
      document.removeEventListener('mousedown', sluit)
      document.removeEventListener('keydown', sluit)
    }
  }, [])
  const [vervVan, setVervVan] = useState('')
  const [vervTot, setVervTot] = useState('')
  const [impVan, setImpVan] = useState('')
  const [impTot, setImpTot] = useState('')
  const [bedragVan, setBedragVan] = useState('')
  const [bedragTot, setBedragTot] = useState('')
  const [door, setDoor] = useState('')
  const [orderNr, setOrderNr] = useState('')
  const [metOrder, setMetOrder] = useState<'' | 'met' | 'zonder'>('')
  const [aandacht, setAandacht] = useState(false)
  const [sorteer, setSorteer] = useState<{ key: SortKey; oplopend: boolean }>({ key: 'factuurdatum', oplopend: false })

  useEffect(() => {
    setLaden(true)
    Promise.all([
      db()
        .from('facturen')
        .select(KOLOMMEN)
        // Alleen documenten die gevalideerd zijn: nog niet uitgelezen (ontvangen) en nog te valideren (te_controleren) horen bij het scherm Valideren.
        .not('status', 'in', '(ontvangen,te_controleren)')
        .order('aangemaakt_op', { ascending: false })
        .limit(1000),
      // De laatste route-actie per factuur (voor de kolom Laatste actie na het boeken).
      db()
        .from('route_acties')
        .select('factuur_id, actie, tijdstip')
        .in('actie', ['opsturen', 'terugsturen', 'goedkeuren'])
        .order('tijdstip', { ascending: false })
        .limit(5000),
    ]).then(([{ data, error }, { data: acties }]) => {
      const laatste = new Map<string, LaatsteRoute>()
      for (const a of (acties as { factuur_id: string; actie: string; tijdstip: string }[] | null) ?? []) {
        if (!laatste.has(a.factuur_id)) laatste.set(a.factuur_id, { actie: a.actie, tijdstip: a.tijdstip })
      }
      setFout(error?.message ?? null)
      setRijen(((data as unknown as Rij[]) ?? []).map((r) => ({ ...r, laatste_route: laatste.get(r.id) ?? null })))
      setLaden(false)
    })
  }, [])

  useEffect(() => {
    db()
      .from('route_ontvangers')
      .select('code, naam, actief')
      .then(({ data }) => {
        const m: Record<string, string> = {}
        const namen: string[] = []
        for (const o of (data as { code: string; naam: string | null; actief: boolean }[]) ?? []) {
          m[o.code] = o.naam || o.code
          if (o.actief) namen.push(o.naam || o.code)
        }
        setOntvangers(m)
        setOntvangerNamen(namen)
      })
  }, [])

  /** Ligt bij als naam (de route bewaart alleen de afkorting). */
  const ligtNaam = useCallback((r: Rij) => {
    const l = ligtBij(r.status, r.ligt_bij)
    return r.ligt_bij && l === r.ligt_bij ? (ontvangers[l] ?? l) : l
  }, [ontvangers])

  useEffect(() => {
    db()
      .from('gebruikers')
      .select('user_id, naam, email')
      .then(({ data }) => {
        const m: Record<string, string> = {}
        for (const g of (data as { user_id: string; naam: string | null; email: string | null }[]) ?? []) m[g.user_id] = g.naam ?? g.email ?? ''
        setMensen(m)
      })
  }, [])

  const zichtbaar = useMemo(() => {
    const l = leverancier.trim().toLowerCase()
    const n = factuurnummer.trim().toLowerCase()
    const b = boekstuk.trim().toLowerCase()
    const o = orderNr.trim().toLowerCase()
    const bVan = naarGetal(bedragVan)
    const bTot = naarGetal(bedragTot)
    const gefilterd = rijen.filter((r) => {
      if (bedrijf ? r.bc_bedrijf !== bedrijf : !inSelectie(r.bc_bedrijf)) return false
      if (!inOverzicht(overzicht, r, mijnCodes)) return false
      if (laatste && laatsteActie(r) !== laatste) return false
      if (ligt.length && !ligt.includes(ligtNaam(r))) return false
      if (alleenMijn && !(r.ligt_bij && mijnCodes.includes(r.ligt_bij))) return false
      if (l && !`${r.leverancier_naam ?? ''} ${r.bc_crediteur_nr ?? ''}`.toLowerCase().includes(l)) return false
      if (n && !(r.factuurnummer ?? '').toLowerCase().includes(n)) return false
      if (b && !(r.bc_document_nr ?? '').toLowerCase().includes(b)) return false
      if (soort && (soort === 'C') !== r.is_creditnota) return false
      if (van && (!r.factuurdatum || r.factuurdatum < van)) return false
      if (tot && (!r.factuurdatum || r.factuurdatum > tot)) return false
      if (vervVan && (!r.vervaldatum || r.vervaldatum < vervVan)) return false
      if (vervTot && (!r.vervaldatum || r.vervaldatum > vervTot)) return false
      if (impVan && r.aangemaakt_op.slice(0, 10) < impVan) return false
      if (impTot && r.aangemaakt_op.slice(0, 10) > impTot) return false
      if (bVan !== null && Number(r.totaal_incl ?? 0) < bVan) return false
      if (bTot !== null && Number(r.totaal_incl ?? 0) > bTot) return false
      if (door && goedgekeurdDoor(r, mensen) !== door) return false
      if (aandacht && !r.bc_info && !r.bc_fout) return false
      if (o && !(r.inkoopordernummer ?? '').toLowerCase().includes(o)) return false
      if (metOrder && isOrderfactuur(r, bedrijven) !== (metOrder === 'met')) return false
      return true
    })
    const waarde = (r: Rij): string | number => {
      switch (sorteer.key) {
        case 'actie': return laatsteActie(r)
        case 'boekstuk': return r.bc_document_nr ?? ''
        case 'leverancier': return (r.leverancier_naam ?? '').toLowerCase()
        case 'factuurdatum': return r.factuurdatum ?? ''
        case 'vervaldatum': return r.vervaldatum ?? ''
        case 'administratie': return naam(r.bc_bedrijf)
        case 'factuurnummer': return (r.factuurnummer ?? '').toLowerCase()
        case 'netto': return Number(r.totaal_excl ?? 0)
        case 'bedrag': return Number(r.totaal_incl ?? 0)
        case 'type': return r.is_creditnota ? 'C' : 'D'
        case 'ligtbij': return ligtNaam(r)
        case 'dagen': return dagenGeleden(r.bijgewerkt_op)
        case 'import': return r.aangemaakt_op
        case 'door': return goedgekeurdDoor(r, mensen)
        case 'valuta': return r.valuta ?? ''
      }
    }
    return [...gefilterd].sort((x, y) => {
      const a = waarde(x)
      const c = waarde(y)
      const v = a < c ? -1 : a > c ? 1 : 0
      return sorteer.oplopend ? v : -v
    })
  }, [rijen, leverancier, factuurnummer, boekstuk, soort, van, tot, laatste, ligt, vervVan, vervTot, impVan, impTot, bedragVan, bedragTot, door, aandacht, orderNr, metOrder, bedrijven, bedrijf, overzicht, alleenMijn, mijnCodes, inSelectie, sorteer, naam, mensen, ligtNaam])

  const acties = useMemo(() => [...new Set(rijen.map((r) => laatsteActie(r)))].sort(), [rijen])
  const ligtOpties = useMemo(
    () =>
      [...new Set([...ontvangerNamen, t('Systeem'), t('Inkoopadministratie'), t('Archief'), ...rijen.map((r) => ligtNaam(r))])]
        .filter((a) => a && a !== '–')
        .sort((a, b) => a.localeCompare(b, 'nl')),
    [rijen, ligtNaam, ontvangerNamen],
  )
  const doorOpties = useMemo(() => [...new Set(rijen.map((r) => goedgekeurdDoor(r, mensen)).filter(Boolean))].sort(), [rijen, mensen])

  /** Alles terug naar de beginstand: overzicht Alle, geen filters. */
  function wissen() {
    setLeverancier('')
    setFactuurnummer('')
    setBoekstuk('')
    setSoort('')
    setVan('')
    setTot('')
    setLaatste('')
    setLigt([])
    setVervVan('')
    setVervTot('')
    setImpVan('')
    setImpTot('')
    setBedragVan('')
    setBedragTot('')
    setDoor('')
    setAandacht(false)
    setOrderNr('')
    setMetOrder('')
    setParams({})
  }

  const ctx: Ctx = { ligtNaam, naam, mensen, bedrijven }
  const kolommen = KOLOMMEN_DEF.filter((k) => !verborgen.includes(k.key))

  function zetVerborgen(v: SortKey[]) {
    setVerborgen(v)
    try {
      localStorage.setItem(OPSLAG_VERBORGEN, JSON.stringify(v))
    } catch {
      // niet onthouden is geen ramp
    }
  }

  function wisselKolom(k: SortKey) {
    if (verborgen.includes(k)) zetVerborgen(verborgen.filter((x) => x !== k))
    else if (kolommen.length > 1) zetVerborgen([...verborgen, k])
  }

  // Het kolommenmenu sluit bij een klik ernaast of op Escape.
  useEffect(() => {
    if (!kolomMenu) return
    const buiten = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setKolomMenu(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setKolomMenu(false)
    document.addEventListener('mousedown', buiten)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', buiten)
      document.removeEventListener('keydown', esc)
    }
  }, [kolomMenu])

  /** Exporteert wat nu in beeld is (filters, sortering en gekozen kolommen) naar een Excel-bestand. */
  function exporteren() {
    // Bedragen zonder valuta zijn dubbelzinnig: dan komt er achteraan een kolom Valuta bij.
    const metValuta = kolommen.some((k) => k.excel === 'bedrag') && !kolommen.some((k) => k.key === 'valuta')
    const kop: ExcelKolom[] = kolommen.map((k) => ({ kop: k.label, type: k.excel, breedte: k.breedte }))
    if (metValuta) kop.push({ kop: t('Valuta'), type: 'tekst', breedte: 8 })
    const data = zichtbaar.map((r) => {
      const rij = kolommen.map((k) => k.waarde(r, ctx))
      if (metValuta) rij.push(r.valuta ?? 'EUR')
      return rij
    })
    downloadBlob(maakXlsx(t('Documenten'), kop, data), `documenten-${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  /** Overzicht en administratie staan in de URL (dashboard en bladwijzers linken ernaartoe); 'mijn' vervalt bij een ander overzicht. */
  function zetParams(o: Overzicht, b: string | null, mijn: boolean) {
    const p: Record<string, string> = {}
    if (o) p.overzicht = o
    if (b) p.bedrijf = b
    if (mijn) p.mijn = '1'
    setParams(p)
  }

  function openen(r: Rij) {
    navigate(r.status === 'te_controleren' ? `/valideren/${r.id}` : `/documenten/${r.id}`)
  }

  return (
    <div>
      <div className="paginakop">
        <h2 className="paginatitel">{t('Documentenoverzicht: Inkoop')}</h2>
        <button className="inklap" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? t('Filters inklappen') : t('Filters uitklappen')}>
          {open ? '⌃' : '⌄'}
        </button>
      </div>

      {open && (
        <div className="filterbalk">
          <div className="filterrij">
            <label>
              {t('Overzicht')}
              <select value={overzicht} onChange={(e) => zetParams(e.target.value as Overzicht, bedrijf, false)}>
                {OVERZICHTEN.map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
            </label>
            <label>
              {t('Laatste actie')}
              <select value={laatste} onChange={(e) => setLaatste(e.target.value)}>
                <option value="" />
                {acties.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </label>
            <div className="meerkeuze">
              <span>{t('Ligt bij')}</span>
              <details ref={ligtRef}>
                <summary>{ligt.length ? ligt.join(', ') : '\u00a0'}</summary>
                <div className="meerkeuze-lijst">
                  {ligtOpties.map((a) => (
                    <label key={a} className="vink">
                      <input
                        type="checkbox"
                        checked={ligt.includes(a)}
                        onChange={() => setLigt((l) => (l.includes(a) ? l.filter((x) => x !== a) : [...l, a]))}
                      />
                      {a}
                    </label>
                  ))}
                </div>
              </details>
            </div>
            <label>
              {t('Bedrijf')}
              <select value={bedrijf ?? ''} onChange={(e) => zetParams(overzicht, e.target.value || null, alleenMijn)}>
                <option value="">{t('Jouw selectie')}</option>
                {bedrijven.map((b) => (
                  <option key={b.code} value={b.code}>{b.naam}</option>
                ))}
              </select>
            </label>
            <label>
              {t('Debet/Credit')}
              <select value={soort} onChange={(e) => setSoort(e.target.value as '' | 'D' | 'C')}>
                <option value="">{t('Alle')}</option>
                <option value="D">{t('Debet')}</option>
                <option value="C">{t('Credit')}</option>
              </select>
            </label>
            <label>
              {t('Boekstuknummer')}
              <input value={boekstuk} onChange={(e) => setBoekstuk(e.target.value)} />
            </label>
            <label>
              {t('Factuurnummer')}
              <input value={factuurnummer} onChange={(e) => setFactuurnummer(e.target.value)} />
            </label>
            <label>
              {t('Leverancier')}
              <input value={leverancier} onChange={(e) => setLeverancier(e.target.value)} />
            </label>
            <div className="datumbereik">
              <span>{t('Factuurdatum')}</span>
              <div>
                <input type="date" value={van} onChange={(e) => setVan(e.target.value)} aria-label={t('Factuurdatum van')} />
                <span aria-hidden>–</span>
                <input type="date" value={tot} onChange={(e) => setTot(e.target.value)} aria-label={t('Factuurdatum tot')} />
              </div>
            </div>
            <div className="filterknoppen">
              <button className="tekstknop" onClick={() => setToonExtra(!toonExtra)} aria-expanded={toonExtra}>
                {toonExtra ? t('− Verberg extra filters') : t('+ Toon extra filters')}
              </button>
              <button className="primair" onClick={() => zetParams('todo', bedrijf, false)} title={t('Wat er nu van jou verwacht wordt')}>
                {t('✓ To-do')}
              </button>
              <button onClick={wissen} title={t('Alle filters wissen')}>
                {t('🗑 Wissen')}
              </button>
            </div>
          </div>

          {toonExtra && (
            <div className="filterrij extra">
              <div className="datumbereik">
                <span>{t('Vervaldatum')}</span>
                <div>
                  <input type="date" value={vervVan} onChange={(e) => setVervVan(e.target.value)} aria-label={t('Vervaldatum van')} />
                  <span aria-hidden>–</span>
                  <input type="date" value={vervTot} onChange={(e) => setVervTot(e.target.value)} aria-label={t('Vervaldatum tot')} />
                </div>
              </div>
              <div className="datumbereik">
                <span>{t('Importdatum')}</span>
                <div>
                  <input type="date" value={impVan} onChange={(e) => setImpVan(e.target.value)} aria-label={t('Importdatum van')} />
                  <span aria-hidden>–</span>
                  <input type="date" value={impTot} onChange={(e) => setImpTot(e.target.value)} aria-label={t('Importdatum tot')} />
                </div>
              </div>
              <div className="datumbereik">
                <span>{t('Bedrag (bruto)')}</span>
                <div>
                  <input className="bedragveld" inputMode="decimal" placeholder={t('van')} value={bedragVan} onChange={(e) => setBedragVan(e.target.value)} aria-label={t('Bedrag van')} />
                  <span aria-hidden>–</span>
                  <input className="bedragveld" inputMode="decimal" placeholder={t('tot')} value={bedragTot} onChange={(e) => setBedragTot(e.target.value)} aria-label={t('Bedrag tot')} />
                </div>
              </div>
              <label>
                {t('Goedgekeurd door')}
                <select value={door} onChange={(e) => setDoor(e.target.value)}>
                  <option value="" />
                  {doorOpties.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </label>
              <label>
                {t('Inkoopordernummer')}
                <input value={orderNr} onChange={(e) => setOrderNr(e.target.value)} />
              </label>
              <label>
                {t('Coderen in BC')}
                <select value={metOrder} onChange={(e) => setMetOrder(e.target.value as '' | 'met' | 'zonder')}>
                  <option value="">{t('Alle')}</option>
                  <option value="met">{t('Ja')}</option>
                  <option value="zonder">{t('Nee')}</option>
                </select>
              </label>
              <label className="vink">
                <input type="checkbox" checked={aandacht} onChange={(e) => setAandacht(e.target.checked)} />
                {t('Alleen met fout of waarschuwing')}
              </label>
            </div>
          )}

          {alleenMijn && (
            <div className="filterrij">
              <button className="chip aan" onClick={() => zetParams(overzicht, bedrijf, false)} title={t('Filter op \'ligt bij mij\' weghalen')}>
                {t('Ligt bij mij ×')}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="tabelbalk">
        <span className="stil klein">{laden ? t('Laden…') : t('{length} van {length2} documenten', { length: zichtbaar.length, length2: rijen.length })}</span>
        <div className="tabelknoppen">
          <div className="kolommenu-wrap" ref={menuRef}>
            <button onClick={() => setKolomMenu(!kolomMenu)} aria-expanded={kolomMenu} aria-haspopup="true">
              {t('⚙ Kolominstellingen')}
            </button>
            {kolomMenu && (
              <div className="kolommenu" role="menu">
                          {KOLOMMEN_DEF.map((k) => {
                  const aan = !verborgen.includes(k.key)
                  return (
                    <label key={k.key} className="vink">
                      <input type="checkbox" checked={aan} disabled={aan && kolommen.length === 1} onChange={() => wisselKolom(k.key)} />
                      {k.label}
                    </label>
                  )
                })}
                <button className="tekstknop" onClick={() => zetVerborgen(STANDAARD_VERBORGEN)}>{t('Standaard herstellen')}</button>
              </div>
            )}
          </div>
          <button onClick={exporteren} disabled={laden || zichtbaar.length === 0} title={t('Exporteert de lijst zoals je die nu ziet naar Excel')}>
            {t('⬇ Exporteren')}
          </button>
        </div>
      </div>

      {fout && <p className="fout">{fout}</p>}
      {laden ? null : zichtbaar.length === 0 ? (
        <p className="stil">{t('Geen documenten.')}</p>
      ) : (
        <div className="tabel-scroll">
          <table className="lijst documenten">
            <thead>
              <tr>
                {kolommen.map((k) => (
                  <Kop key={k.key} k={k.key} getal={k.getal} sorteer={sorteer} zet={setSorteer}>{k.label}</Kop>
                ))}
              </tr>
            </thead>
            <tbody>
              {zichtbaar.map((r) => (
                <tr key={r.id} className="klikbaar" onClick={() => openen(r)}>
                  {kolommen.map((k) => (
                    <td key={k.key} className={k.getal ? 'getal' : ''}>{k.cel(r, ctx)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="stil klein">{t('{a} van {b} documenten', { a: zichtbaar.length, b: rijen.length })}</p>
    </div>
  )
}
