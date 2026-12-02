import type { Factuurregel } from './types'

export const r2 = (n: number) => Math.round(n * 100) / 100
const n0 = (n: number | null | undefined) => Number(n) || 0

export function regelBedragen(r: Factuurregel) {
  const netto = n0(r.bedrag_excl)
  const bruto = r2(netto * (1 + n0(r.btw_pct) / 100))
  return { netto, bruto, btw: r2(bruto - netto) }
}

/** Netto uit aantal × prijs × (1 − korting). Null als aantal of prijs ontbreekt. */
function nettoUitPrijs(r: Pick<Factuurregel, 'aantal' | 'prijs' | 'korting_pct'>): number | null {
  if (r.aantal == null || r.prijs == null) return null
  return r2(Number(r.aantal) * Number(r.prijs) * (1 - n0(r.korting_pct) / 100))
}

/** Rekent een gewijzigde regel door, zodat aantal, prijs, korting en netto op elkaar blijven aansluiten. */
export function herrekenRegel(r: Factuurregel, wijziging: Partial<Factuurregel>, bruto?: number | null): Factuurregel {
  const nieuw = { ...r, ...wijziging }
  if ('aantal' in wijziging || 'prijs' in wijziging || 'korting_pct' in wijziging) {
    const n = nettoUitPrijs(nieuw)
    if (n != null) nieuw.bedrag_excl = n
  } else if ('bedrag_excl' in wijziging && nieuw.aantal) {
    // Netto aangepast: de prijs per eenheid loopt mee.
    const factor = Number(nieuw.aantal) * (1 - n0(nieuw.korting_pct) / 100)
    if (factor !== 0) nieuw.prijs = Math.round((n0(nieuw.bedrag_excl) / factor) * 10000) / 10000
  }
  if (bruto !== undefined && bruto !== null) {
    nieuw.bedrag_excl = r2(bruto / (1 + n0(nieuw.btw_pct) / 100))
    if (nieuw.aantal) {
      const factor = Number(nieuw.aantal) * (1 - n0(nieuw.korting_pct) / 100)
      if (factor !== 0) nieuw.prijs = Math.round((nieuw.bedrag_excl / factor) * 10000) / 10000
    }
  }
  if (nieuw.regeltype === 'opmerking') {
    nieuw.aantal = null
    nieuw.prijs = null
    nieuw.korting_pct = null
    nieuw.bedrag_excl = 0
  }
  return nieuw
}

/**
 * Zet regels om naar Toeslag (artikel) met een gekozen code. Met `samenvoegen`
 * wordt er één regel per btw-percentage van (som van de netto bedragen); de overige regels komen in `verwijderd`.
 */
export function naarToeslag(regels: Factuurregel[], code: string, omschrijving: string | null, samenvoegen: boolean) {
  const omschr = omschrijving?.trim() || null
  if (!samenvoegen) {
    return {
      regels: regels.map((r) => ({ ...r, regeltype: 'toeslag_artikel' as const, artikel_nr: code, bron_codering: 'mens' as const, voorstel_grootboek: null, voorstel_modus: null })),
      verwijderd: [] as string[],
    }
  }
  const groepen = new Map<string, Factuurregel[]>()
  for (const r of regels) {
    const k = String(r.btw_pct ?? '')
    const g = groepen.get(k)
    if (g) g.push(r)
    else groepen.set(k, [r])
  }
  const uit: Factuurregel[] = []
  const verwijderd: string[] = []
  for (const g of groepen.values()) {
    const eerste = g[0]
    const som = r2(g.reduce((s, r) => s + n0(r.bedrag_excl), 0))
    uit.push({
      ...eerste,
      regeltype: 'toeslag_artikel',
      artikel_nr: code,
      omschrijving: omschr ?? eerste.omschrijving,
      aantal: 1,
      prijs: som,
      korting_pct: null,
      bedrag_excl: som,
      grootboekrekening: null,
      bron_codering: 'mens',
      voorstel_grootboek: null,
      voorstel_modus: null,
    })
    for (const r of g.slice(1)) verwijderd.push(r.id)
  }
  uit.sort((a, b) => (a.regelnr ?? 0) - (b.regelnr ?? 0))
  return { regels: uit, verwijderd }
}

/**
 * Welke regels n8n naar BC stuurt (niet bij een orderfactuur): grootboekregels mét rekening (lineType Account) en
 * toeslagregels mét code (lineType Charge; de toewijzing aan ontvangsten doet de inkoopadministratie later in BC).
 */
export function gaatNaarBc(r: Factuurregel) {
  if (r.regeltype === 'grootboek') return !!r.grootboekrekening
  if (r.regeltype === 'toeslag_artikel') return !!r.artikel_nr?.trim()
  return false
}

