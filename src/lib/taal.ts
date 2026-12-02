import { EN } from './vertalingen'

/**
 * Vertalen van schermteksten. De Nederlandse tekst is zelf de sleutel: `t('Opslaan')`. Bij taal `en` zoekt t() de
 * Engelse tekst op in `vertalingen.ts`; ontbreekt die, dan blijft de Nederlandse tekst staan (in ontwikkeling met een
 * waarschuwing in de console). Variabelen staan als {naam} in de tekst: `t('{n} documenten', { n: 5 })`.
 *
 * De taal staat per gebruiker in route_ontvangers.taal (Mijn instellingen) en wordt per browser onthouden, zodat ook het
 * loginscherm in de laatst gebruikte taal staat. Teksten die niet uit de app komen (meldingen van n8n of de database,
 * leveranciersnamen, opmerkingen) en getal- en datumnotatie blijven zoals ze zijn.
 */
export type Taal = 'nl' | 'en'

const OPSLAG = 'facturen.taal'

function uitOpslag(): Taal {
  try {
    return localStorage.getItem(OPSLAG) === 'en' ? 'en' : 'nl'
  } catch {
    return 'nl'
  }
}

let huidige: Taal = uitOpslag()

export const huidigeTaal = (): Taal => huidige

/** Zet de taal (bv. uit het profiel van de ingelogde gebruiker) en onthoudt hem in deze browser. */
export function zetTaal(code: string | null | undefined) {
  const nieuw: Taal = code === 'en' ? 'en' : 'nl'
  if (nieuw === huidige) return
  huidige = nieuw
  try {
    localStorage.setItem(OPSLAG, nieuw)
  } catch {
    // geen toegang tot localStorage: de taal geldt dan alleen voor deze sessie
  }
}

const gemeld = new Set<string>()

export function t(tekst: string, waarden?: Record<string, string | number>): string {
  let uit = tekst
  if (huidige === 'en') {
    const vertaald = EN[tekst]
    if (vertaald !== undefined) {
      uit = vertaald
    } else if (import.meta.env.DEV && !gemeld.has(tekst)) {
      gemeld.add(tekst)
      console.warn('[vertaling ontbreekt]', tekst)
    }
  }
  if (waarden) uit = uit.replace(/\{(\w+)\}/g, (m, k: string) => (k in waarden ? String(waarden[k]) : m))
  return uit
}
