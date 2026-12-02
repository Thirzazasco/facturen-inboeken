/** Selectie toevoegen aan wat er al staat (shift-klik) of de inhoud vervangen. */
export function plakTekst(huidig: string | null | undefined, selectie: string, toevoegen: boolean) {
  const h = (huidig ?? '').trim()
  return toevoegen && h ? `${h} ${selectie}` : selectie
}

const MAANDEN: Record<string, number> = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mrt: 3, maart: 3, mar: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  aug: 8, augustus: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
}

function iso(j: number, m: number, d: number): string | null {
  if (j < 1990 || j > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(j, m - 1, d))
  if (dt.getUTCFullYear() !== j || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${j}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Leest 02-12-2026, 2/12/26, 2.12.2026, 2026-12-02, "2 dec 2026" en "2 december 2026". Null als het geen datum is. */
export function leesDatum(tekst: string): string | null {
  const s = tekst.trim().toLowerCase()
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = s.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/)
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1])
  m = s.match(/(\d{1,2})\s*(?:e|ste|de)?\s+([a-zé]+)\.?,?\s+(\d{4}|\d{2})\b/)
  if (m && MAANDEN[m[2]]) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], MAANDEN[m[2]], +m[1])
  return null
}

/** Eerste bedrag in een stuk tekst: "EUR 1.234,56", "€ 1234,5", "1,234.56". Null als er geen getal in staat. */
export function leesBedragUitTekst(tekst: string): number | null {
  const m = tekst.match(/-?\d[\d.,]*/)
  if (!m) return null
  const s = m[0].replace(/[.,]+$/, '')
  const komma = s.lastIndexOf(',')
  const punt = s.lastIndexOf('.')
  let decimaal: string
  if (komma >= 0 && punt >= 0) {
    decimaal = komma > punt ? ',' : '.'
  } else if (komma >= 0) {
    decimaal = /^-?\d{1,3}(,\d{3})+$/.test(s) ? '' : ','
  } else if (punt >= 0) {
    decimaal = /^-?\d{1,3}(\.\d{3})+$/.test(s) ? '' : '.'
  } else {
    decimaal = ''
  }
  let norm = s
  if (decimaal === ',') norm = s.replace(/\./g, '').replace(',', '.')
  else if (decimaal === '.') norm = s.replace(/,/g, '')
  else norm = s.replace(/[.,]/g, '')
  const n = Number(norm)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}
