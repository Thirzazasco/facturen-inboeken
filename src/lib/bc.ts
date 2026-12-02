import type { Bedrijf, Factuur } from './types'
import { t } from './taal'

/** BC-tenant van Zasco (geen geheim; alleen nodig om een link te maken). */
const TENANT = (import.meta.env.VITE_BC_TENANT_ID as string | undefined) || '9ddb5b56-aed6-41f2-a20b-2a659881ae0b'

/** Webhook van de n8n-workflow "Goedgekeurd naar concept-inkoopfactuur in BC". Optioneel, maar zonder deze URL start n8n niet vanzelf (er is geen schedule-vangnet meer). */
const VERWERKEN_URL = import.meta.env.VITE_N8N_VERWERKEN_URL as string | undefined

/** Webhook van de n8n-workflow "Handmatig toegevoegd uitlezen en voorinvullen". Optioneel, maar zonder deze URL start n8n niet vanzelf (er is geen schedule-vangnet meer). */
const UITLEZEN_URL = import.meta.env.VITE_N8N_UITLEZEN_URL as string | undefined

/** Webhook van de n8n-workflow "Regels uit BC-concept ophalen". Optioneel: zonder toont de app alleen de laatst opgeslagen regels. */
const BC_REGELS_URL = import.meta.env.VITE_N8N_BC_REGELS_URL as string | undefined

/** Webhook van de n8n-workflow "Boeken en blokkeren in BC". Optioneel, maar zonder deze URL start n8n niet vanzelf (er is geen schedule-vangnet meer). */
const BOEKEN_URL = import.meta.env.VITE_N8N_BOEKEN_URL as string | undefined

/**
 * Link naar de factuur in Business Central. Zolang er een concept is: het concept (inkoopfactuur = pagina 51,
 * inkoopcreditnota = pagina 52), gefilterd op boekstuknummer. Na het boeken bestaat het concept niet meer en
 * opent de link de geboekte factuur (pagina 138, creditnota pagina 140), gefilterd op "Pre-Assigned No." =
 * het boekstuknummer van het concept (dat blijft daar bewaard, ook als het geboekte nummer anders is).
 * Geeft null zolang er nog geen concept in BC staat.
 */
export function bcLink(f: Pick<Factuur, 'status' | 'bc_document_nr' | 'bc_omgeving' | 'is_creditnota'>, bedrijf: Bedrijf | undefined): string | null {
  if (!f.bc_document_nr || !bedrijf?.bc_company_naam) return null
  const geboekt = f.status === 'geboekt'
  const pagina = geboekt ? (f.is_creditnota ? 140 : 138) : f.is_creditnota ? 52 : 51
  const tabel = geboekt ? (f.is_creditnota ? "'Purch. Cr. Memo Hdr.'" : "'Purch. Inv. Header'") : "'Purchase Header'"
  const veld = geboekt ? "'Pre-Assigned No.'" : "'No.'"
  const filter = `${tabel}.${veld} IS '${f.bc_document_nr}'`
  const omgeving = encodeURIComponent(f.bc_omgeving || 'Production')
  return (
    `https://businesscentral.dynamics.com/${TENANT}/${omgeving}` +
    `?company=${encodeURIComponent(bedrijf.bc_company_naam)}&page=${pagina}&filter=${encodeURIComponent(filter)}`
  )
}

/**
 * Laat n8n meteen de goedgekeurde facturen oppakken. Fire-and-forget: mislukt dit, dan blijft het
 * werk liggen tot de actie in de app opnieuw wordt gedaan. no-cors + text/plain voorkomt een CORS-preflight.
 */
export function startBcVerwerking() {
  if (!VERWERKEN_URL) {
    console.warn('VITE_N8N_VERWERKEN_URL ontbreekt in .env.local (of de dev-server is niet herstart): n8n wordt niet gestart')
    return
  }
  fetch(VERWERKEN_URL, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' }, body: 'verwerken' }).catch(() => {})
}

/**
 * Laat n8n meteen het verzoek Boeken en blokkeren oppakken. Fire-and-forget; mislukt dit, dan blijft het
 * verzoek liggen tot de actie in de app opnieuw wordt gedaan.
 */
export function startBoeken() {
  if (!BOEKEN_URL) {
    console.warn('VITE_N8N_BOEKEN_URL ontbreekt in .env.local (of de dev-server is niet herstart): n8n wordt niet gestart')
    return
  }
  fetch(BOEKEN_URL, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' }, body: 'boeken' }).catch(() => {})
}

/**
 * Laat n8n meteen de net toegevoegde (handmatige) facturen uitlezen en voorinvullen. Fire-and-forget;
 * mislukt dit, dan blijft het verzoek liggen tot de actie in de app opnieuw wordt gedaan.
 */
export function startUitlezen() {
  if (!UITLEZEN_URL) {
    console.warn('VITE_N8N_UITLEZEN_URL ontbreekt in .env.local (of de dev-server is niet herstart): n8n wordt niet gestart')
    return
  }
  fetch(UITLEZEN_URL, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' }, body: 'uitlezen' }).catch(() => {})
}

/**
 * Laat n8n de regels van het concept in BC opnieuw ophalen (alleen lezen) en in Supabase bewaren.
 * Resolvet zodra n8n klaar is (of mislukt): daarna kan de app de tabel `bc_regels` lezen. no-cors + text/plain
 * voorkomt een CORS-preflight; het antwoord is dan niet leesbaar, maar dat is ook niet nodig.
 */
export async function ververseBcRegels(factuurId: string): Promise<void> {
  if (!BC_REGELS_URL) return
  try {
    await fetch(`${BC_REGELS_URL}?factuur_id=${encodeURIComponent(factuurId)}`, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain' },
      body: 'regels',
    })
  } catch {
    // Geen verbinding met n8n: de laatst opgeslagen regels blijven staan.
  }
}

/** De laatste route-actie (opsturen, terugsturen of goedkeuren) van een factuur, uit `route_acties`. */
export type LaatsteRoute = { actie: string; tijdstip: string }

/** Wat er met een goedgekeurde/aangemaakte factuur gebeurt, in gewone woorden. */
export function laatsteActie(
  f: Pick<Factuur, 'status' | 'bc_fout' | 'bc_boeken_verzoek_op' | 'bc_boek_bezig_sinds'> & {
    gesplitst_op?: string | null
    bc_blokkade?: string | null
    bc_geboekt_op?: string | null
    laatste_route?: LaatsteRoute | null
  },
): string {
  switch (f.status) {
    case 'ontvangen': return t('Geïmporteerd')
    case 'te_controleren': return t('Uitgelezen')
    case 'goedgekeurd': return f.bc_fout ? t('Fout bij aanmaken in BC') : t('Gevalideerd, wacht op BC')
    case 'in_bc': return f.bc_boeken_verzoek_op || f.bc_boek_bezig_sinds ? t('Boeken en blokkeren aangevraagd') : t('Opgeslagen in boekhoudsysteem')
    case 'geboekt': {
      // Is de factuur na het boeken opgestuurd (bv. automatisch naar de directie), teruggestuurd of goedgekeurd, dan is dat de laatste actie.
      const r = f.laatste_route
      if (r && f.bc_geboekt_op && Date.parse(r.tijdstip) >= Date.parse(f.bc_geboekt_op) - 5000) {
        if (r.actie === 'opsturen') return t('Opgestuurd')
        if (r.actie === 'terugsturen') return t('Teruggestuurd')
        if (r.actie === 'goedkeuren') return t('Goedgekeurd voor betaling')
      }
      return f.bc_blokkade ? t('Geboekt en geblokkeerd') : t('Geboekt')
    }
    case 'afgewezen': return t('Afgewezen')
    case 'geen_factuur': return f.gesplitst_op ? t('Gesplitst') : t('Geen factuur')
  }
}

/** Wie er aan zet is (kolom 'Ligt bij' in Blue10). */
export function ligtBij(status: Factuur['status'], route?: string | null): string {
  // Na Verwerken bepaalt de route (opsturen/terugsturen/goedkeuren) wie er aan zet is.
  if (route && (status === 'goedgekeurd' || status === 'in_bc' || status === 'geboekt')) return route
  switch (status) {
    case 'te_controleren': return t('Valideren')
    case 'goedgekeurd': return t('Systeem')
    case 'in_bc': return t('Inkoopadministratie')
    case 'geboekt': return t('Archief')
    default: return '–'
  }
}
