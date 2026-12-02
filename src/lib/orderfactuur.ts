import type { Bedrijf } from './types'

/**
 * Een factuur met inkooporder: de regels komen in BC uit de ontvangst (Ontvangstregels ophalen),
 * niet uit deze app. De beoordelaar controleert alleen de kop.
 *
 * Volgorde: 1) het vinkje van de beoordelaar (`via_inkooporder`), 2) het inkoopordernummer voldoet aan het patroon
 * van de administratie (`bedrijven.inkooporder_patroon`). Alleen "nummer gevuld" is niet genoeg: de AI vult in dat veld
 * ook referenties van de leverancier in (bv. opdrachtnummer 00000013). Moet gelijk blijven aan de SQL-functie
 * `facturen.is_orderfactuur`.
 */
export function isOrderfactuur(
  f: { inkoopordernummer: string | null | undefined; via_inkooporder?: boolean | null; bc_bedrijf?: string | null },
  bedrijven: Pick<Bedrijf, 'code' | 'inkooporder_patroon'>[],
): boolean {
  if (f.via_inkooporder != null) return f.via_inkooporder
  const nr = f.inkoopordernummer?.trim()
  if (!nr) return false
  const patroon = bedrijven.find((b) => b.code === f.bc_bedrijf)?.inkooporder_patroon
  if (!patroon) return false
  try {
    return new RegExp(patroon, 'i').test(nr)
  } catch {
    return false
  }
}

export const ORDERFACTUUR_MELDING = 'Orderfactuur: regels komen uit de ontvangst in BC'
