/**
 * Minimale .xlsx-schrijver zonder externe pakketten: een xlsx is een zip met een paar XML-bestanden.
 * Genoeg voor één werkblad met kopregel, tekst, getallen, bedragen en datums (echte Excel-types, dus sorteren en optellen werkt).
 */

export type Celtype = 'tekst' | 'getal' | 'bedrag' | 'datum'
export type ExcelWaarde = string | number | null
export interface ExcelKolom {
  kop: string
  type: Celtype
  /** breedte in tekens */
  breedte?: number
}

const enc = new TextEncoder()

// Stijlen (index in cellXfs in styles.xml)
const STIJL = { standaard: 0, kop: 1, datum: 2, bedrag: 3 } as const

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\-mm\\-yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE8F1F6"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>'

const esc = (t: string) =>
  t
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** 0 → A, 25 → Z, 26 → AA */
function kolomLetter(i: number): string {
  let n = i + 1
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/** 'YYYY-MM-DD' (of een timestamp die ermee begint) → Excel-datumnummer; null als het geen datum is. */
function datumNummer(w: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(w)
  if (!m) return null
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 864e5)
}

function celXml(ref: string, w: ExcelWaarde, type: Celtype): string {
  if (w === null || w === '') return ''
  if (type === 'datum' && typeof w === 'string') {
    const n = datumNummer(w)
    if (n !== null) return `<c r="${ref}" s="${STIJL.datum}"><v>${n}</v></c>`
  }
  if ((type === 'getal' || type === 'bedrag') && typeof w === 'number' && Number.isFinite(w)) {
    return `<c r="${ref}"${type === 'bedrag' ? ` s="${STIJL.bedrag}"` : ''}><v>${w}</v></c>`
  }
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(String(w))}</t></is></c>`
}

function bladXml(kolommen: ExcelKolom[], rijen: ExcelWaarde[][]): string {
  const laatsteKol = kolomLetter(Math.max(0, kolommen.length - 1))
  const cols = kolommen.map((k, i) => `<col min="${i + 1}" max="${i + 1}" width="${k.breedte ?? 16}" customWidth="1"/>`).join('')
  let data = ''
  const kop = kolommen
    .map((k, i) => `<c r="${kolomLetter(i)}1" s="${STIJL.kop}" t="inlineStr"><is><t>${esc(k.kop)}</t></is></c>`)
    .join('')
  data += `<row r="1">${kop}</row>`
  rijen.forEach((rij, ri) => {
    const r = ri + 2
    const cellen = kolommen.map((k, ci) => celXml(`${kolomLetter(ci)}${r}`, rij[ci] ?? null, k.type)).join('')
    data += `<row r="${r}">${cellen}</row>`
  })
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${cols}</cols><sheetData>${data}</sheetData>` +
    `<autoFilter ref="A1:${laatsteKol}${rijen.length + 1}"/>` +
    '</worksheet>'
  )
}

// ---- zip (zonder compressie) ----

const CRC_TABEL = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = CRC_TABEL[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zip(bestanden: { naam: string; inhoud: string }[]): Uint8Array<ArrayBuffer> {
  const items = bestanden.map((b) => {
    const naam = enc.encode(b.naam)
    const data = enc.encode(b.inhoud)
    return { naam, data, crc: crc32(data) }
  })
  const lokaal = items.reduce((s, i) => s + 30 + i.naam.length + i.data.length, 0)
  const centraal = items.reduce((s, i) => s + 46 + i.naam.length, 0)
  const uit = new Uint8Array(lokaal + centraal + 22)
  const v = new DataView(uit.buffer)
  let p = 0
  const offsets: number[] = []
  const DOS_TIJD = 0
  const DOS_DATUM = (46 << 9) | (1 << 5) | 1 // 2026-01-01
  for (const i of items) {
    offsets.push(p)
    v.setUint32(p, 0x04034b50, true)
    v.setUint16(p + 4, 20, true)
    v.setUint16(p + 6, 0x0800, true) // UTF-8-bestandsnamen
    v.setUint16(p + 8, 0, true) // opgeslagen, niet gecomprimeerd
    v.setUint16(p + 10, DOS_TIJD, true)
    v.setUint16(p + 12, DOS_DATUM, true)
    v.setUint32(p + 14, i.crc, true)
    v.setUint32(p + 18, i.data.length, true)
    v.setUint32(p + 22, i.data.length, true)
    v.setUint16(p + 26, i.naam.length, true)
    v.setUint16(p + 28, 0, true)
    uit.set(i.naam, p + 30)
    uit.set(i.data, p + 30 + i.naam.length)
    p += 30 + i.naam.length + i.data.length
  }
  const startCentraal = p
  items.forEach((i, idx) => {
    v.setUint32(p, 0x02014b50, true)
    v.setUint16(p + 4, 20, true)
    v.setUint16(p + 6, 20, true)
    v.setUint16(p + 8, 0x0800, true)
    v.setUint16(p + 10, 0, true)
    v.setUint16(p + 12, DOS_TIJD, true)
    v.setUint16(p + 14, DOS_DATUM, true)
    v.setUint32(p + 16, i.crc, true)
    v.setUint32(p + 20, i.data.length, true)
    v.setUint32(p + 24, i.data.length, true)
    v.setUint16(p + 28, i.naam.length, true)
    v.setUint32(p + 42, offsets[idx], true)
    uit.set(i.naam, p + 46)
    p += 46 + i.naam.length
  })
  v.setUint32(p, 0x06054b50, true)
  v.setUint16(p + 8, items.length, true)
  v.setUint16(p + 10, items.length, true)
  v.setUint32(p + 12, p - startCentraal, true)
  v.setUint32(p + 16, startCentraal, true)
  return uit
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

/** Bouwt een .xlsx met één werkblad: kopregel (vet, vastgezet, met filter) en de rijen eronder. */
export function maakXlsx(werkblad: string, kolommen: ExcelKolom[], rijen: ExcelWaarde[][]): Blob {
  const naam = esc(werkblad.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Blad1')
  const bytes = zip([
    {
      naam: '[Content_Types].xml',
      inhoud:
        XML +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    },
    {
      naam: '_rels/.rels',
      inhoud:
        XML +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    },
    {
      naam: 'xl/workbook.xml',
      inhoud:
        XML +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${naam}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      naam: 'xl/_rels/workbook.xml.rels',
      inhoud:
        XML +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>',
    },
    { naam: 'xl/styles.xml', inhoud: STYLES_XML },
    { naam: 'xl/worksheets/sheet1.xml', inhoud: bladXml(kolommen, rijen) },
  ])
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/** Laat de browser het bestand downloaden. */
export function downloadBlob(blob: Blob, bestandsnaam: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = bestandsnaam
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
