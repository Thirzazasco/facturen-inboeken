const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' })

export function bedrag(n: number | null | undefined, valuta = 'EUR') {
  if (n == null) return '–'
  if (valuta && valuta !== 'EUR') {
    return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: valuta }).format(n)
  }
  return euro.format(n)
}

export function datum(d: string | null | undefined) {
  if (!d) return '–'
  return new Date(d).toLocaleDateString('nl-NL')
}

const nl2 = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function formatBedrag(n: number | null | undefined) {
  return n == null || Number.isNaN(n) ? '' : nl2.format(n)
}

/** Leest "1.235,40", "1235,4" en "1235.40". Geeft null bij leeg of onleesbaar. */
export function leesBedrag(tekst: string): number | null {
  const t = tekst.trim().replace(/\s|€/g, '')
  if (!t) return null
  const genormaliseerd = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
  const n = Number(genormaliseerd)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

