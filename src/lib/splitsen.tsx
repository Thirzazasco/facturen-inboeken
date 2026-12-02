import { useRef, useState } from 'react'
import { BUCKET, db, supabase } from './supabase'
import { startUitlezen } from './bc'
import { t } from './taal'

interface Deel {
  paginas: string
  isFactuur: boolean
}

interface Props {
  /** Factuur die wordt opgeknipt (status te_controleren). */
  factuurId: string
  bedrijf: string
  /** Het PDF-document van die factuur. */
  storagePad: string
  bestandsnaam: string | null
  disabled?: boolean
  /** Na het splitsen: de oorspronkelijke factuur is weg uit Valideren. */
  onKlaar: () => void
}

/** "1-2, 4" -> [0, 1, 3] (nul-gebaseerde pagina-indexen, oplopend, zonder dubbelen). null = ongeldig. */
function leesBereik(tekst: string, aantal: number): number[] | null {
  const delen = tekst.split(/[,;]/).map((s) => s.trim()).filter(Boolean)
  if (delen.length === 0) return null
  const set = new Set<number>()
  for (const d of delen) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(d)
    if (!m) return null
    const van = Number(m[1])
    const tot = m[2] ? Number(m[2]) : van
    if (van < 1 || tot < van || tot > aantal) return null
    for (let p = van; p <= tot; p++) set.add(p - 1)
  }
  return [...set].sort((a, b) => a - b)
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

function veiligeNaam(naam: string): string {
  return naam.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-120) || 'document'
}

/**
 * Knop + venster om een PDF in delen op te knippen (stap Splitsen uit Blue10). Je geeft per deel de pagina's op
 * (bv. 1-2 en 3); elk deel wordt een eigen document met een eigen factuur in `te_controleren`, of direct
 * `geen_factuur` als je "Factuur" uitvinkt (pakbon, voorwaarden). De PDF wordt in de browser geknipt; de
 * database-functie `document_splitsen` legt het vast. Het origineel blijft in storage staan.
 */
export function DocumentSplitsen({ factuurId, bedrijf, storagePad, bestandsnaam, disabled, onKlaar }: Props) {
  const venster = useRef<HTMLDialogElement>(null)
  const bron = useRef<Uint8Array | null>(null)
  const [aantal, setAantal] = useState(0)
  const [delen, setDelen] = useState<Deel[]>([])
  const [laden, setLaden] = useState(false)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)

  async function openen() {
    setFout(null)
    setAantal(0)
    setDelen([])
    bron.current = null
    venster.current?.showModal()
    setLaden(true)
    try {
      const { data, error } = await supabase.storage.from(BUCKET).download(storagePad)
      if (error || !data) throw new Error(error?.message ?? t('PDF niet gevonden'))
      const bytes = new Uint8Array(await data.arrayBuffer())
      const { PDFDocument } = await import('pdf-lib')
      const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true })
      const n = pdf.getPageCount()
      bron.current = bytes
      setAantal(n)
      if (n < 2) setFout(t('Deze PDF heeft maar 1 pagina; splitsen is niet nodig.'))
      else setDelen([{ paginas: '1', isFactuur: true }, { paginas: n > 2 ? `2-${n}` : '2', isFactuur: true }])
    } catch (e) {
      setFout(t('PDF kon niet worden geopend: {a}', { a: (e as Error).message }))
    } finally {
      setLaden(false)
    }
  }

  function wijzig(i: number, deel: Partial<Deel>) {
    setDelen((d) => d.map((x, j) => (j === i ? { ...x, ...deel } : x)))
  }

  // Controle van de invoer: elk deel een geldig bereik, geen pagina in twee delen.
  const bereiken = delen.map((d) => leesBereik(d.paginas, aantal))
  const gebruikt = new Map<number, number>()
  let overlap: number | null = null
  bereiken.forEach((b) =>
    b?.forEach((p) => {
      if (gebruikt.has(p)) overlap = p + 1
      gebruikt.set(p, (gebruikt.get(p) ?? 0) + 1)
    }),
  )
  const ongeldig = bereiken.some((b) => b === null)
  const nietGebruikt = Array.from({ length: aantal }, (_, p) => p).filter((p) => !gebruikt.has(p)).map((p) => p + 1)
  const kanSplitsen = !bezig && !laden && delen.length >= 2 && !ongeldig && overlap === null

  async function splitsen() {
    if (!kanSplitsen || !bron.current) return
    setBezig(true)
    setFout(null)
    try {
      const { PDFDocument } = await import('pdf-lib')
      const bronPdf = await PDFDocument.load(bron.current, { ignoreEncryption: true })
      const basis = veiligeNaam((bestandsnaam ?? 'document').replace(/\.pdf$/i, ''))
      const payload: Record<string, unknown>[] = []

      for (let i = 0; i < delen.length; i++) {
        const paginas = bereiken[i]!
        const nieuw = await PDFDocument.create()
        const kopieen = await nieuw.copyPages(bronPdf, paginas)
        kopieen.forEach((p) => nieuw.addPage(p))
        const bytes = await nieuw.save()

        const documentId = crypto.randomUUID()
        const label = delen[i].paginas.replace(/\s+/g, '')
        const naam = `${basis}_p${label.replace(/[^\d,-]/g, '_')}.pdf`
        const pad = `handmatig/${bedrijf}/${documentId}/${veiligeNaam(naam)}`
        const { error } = await supabase.storage.from(BUCKET).upload(pad, new Blob([bytes as BlobPart], { type: 'application/pdf' }), {
          contentType: 'application/pdf',
        })
        if (error) throw new Error(t('deel {n} uploaden mislukt: {message}', { n: i + 1, message: error.message }))
        payload.push({
          document_id: documentId,
          bestandsnaam: naam,
          storage_pad: pad,
          sha256: await sha256(bytes),
          paginas: label,
          is_factuur: delen[i].isFactuur,
        })
      }

      const { error } = await db().rpc('document_splitsen', { p_factuur: factuurId, p_delen: payload })
      if (error) throw new Error(error.code === '23505' ? t('een van de delen is al eerder binnengekomen (zelfde inhoud)') : error.message)

      if (delen.some((d) => d.isFactuur)) startUitlezen()
      venster.current?.close()
      onKlaar()
    } catch (e) {
      setFout((e as Error).message)
    } finally {
      setBezig(false)
    }
  }

  return (
    <>
      <button className="icoonknop" onClick={openen} disabled={disabled} title={t('PDF splitsen in meerdere documenten')} aria-label={t('PDF splitsen')}>
        ✂
      </button>
      <dialog ref={venster} className="venster" aria-labelledby="splits-titel" onCancel={(e) => bezig && e.preventDefault()}>
        <form onSubmit={(e) => { e.preventDefault(); void splitsen() }}>
          <h2 id="splits-titel">{t('PDF splitsen')}</h2>
          <p className="stil klein">
            {t('Geef per deel de pagina\'s op (bv.')} <code>1-2</code> {t('of')} <code>1,3</code>{t('). Elk deel wordt een eigen document. Haal het vinkje bij Factuur weg voor een pakbon of voorwaarden: dat deel wordt dan direct "Geen factuur".')}
          </p>

          {laden && <p className="stil">{t('PDF openen…')}</p>}
          {aantal > 0 && <p className="stil klein">{bestandsnaam ?? t('Document')}: {aantal} {t('pagina\'s')}</p>}

          {delen.map((d, i) => (
            <div key={i} className="splits-rij">
              <label>
                {t('Deel')} {i + 1} {t('– pagina\'s')}
                <input
                  value={d.paginas}
                  onChange={(e) => wijzig(i, { paginas: e.target.value })}
                  disabled={bezig}
                  aria-invalid={bereiken[i] === null}
                  placeholder={t('bv. 1-2')}
                />
              </label>
              <label className="splits-vink">
                <input type="checkbox" checked={d.isFactuur} onChange={(e) => wijzig(i, { isFactuur: e.target.checked })} disabled={bezig} />
                {t('Factuur')}
              </label>
              <button
                type="button"
                className="icoonknop"
                onClick={() => setDelen((x) => x.filter((_, j) => j !== i))}
                disabled={bezig || delen.length <= 2}
                title={t('Deel verwijderen')}
                aria-label={t('Deel {n} verwijderen', { n: i + 1 })}
              >
                −
              </button>
            </div>
          ))}

          {aantal > 1 && (
            <button type="button" onClick={() => setDelen((x) => [...x, { paginas: '', isFactuur: true }])} disabled={bezig}>
              {t('+ Deel toevoegen')}
            </button>
          )}

          {ongeldig && <p className="fout klein">{t('Een deel heeft ongeldige pagina\'s. Gebruik nummers van 1 tot')} {aantal}{t(', bv. 1-2 of 1,3.')}</p>}
          {overlap !== null && <p className="fout klein">{t('Pagina')} {overlap} {t('staat in meer dan één deel.')}</p>}
          {!ongeldig && overlap === null && nietGebruikt.length > 0 && aantal > 0 && (
            <p className="stil klein">{t('Pagina')} {nietGebruikt.join(', ')} {t('komt in geen enkel deel en wordt niet overgenomen (het origineel blijft bewaard).')}</p>
          )}
          {fout && <p className="fout klein">{fout}</p>}

          <div className="venster-knoppen">
            <button type="button" onClick={() => venster.current?.close()} disabled={bezig}>{t('Annuleren')}</button>
            <button type="submit" className="primair" disabled={!kanSplitsen}>
              {bezig ? t('Bezig met splitsen…') : t('Splitsen in {length} delen', { length: delen.length })}
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
