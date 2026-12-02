import { useEffect, useRef, useState } from 'react'
import { t } from './taal'

/** Tekst uit de PDF netjes op één regel: regeleinden en dubbele spaties weg. */
function opschonen(tekst: string) {
  return tekst.replace(/\s+/g, ' ').trim()
}

const MIN_ZOOM = 0.5
const MAX_ZOOM = 3

/**
 * PDF-weergave met selecteerbare tekst (pdf.js), zodat een selectie in de PDF direct in een veld van het
 * formulier kan worden gezet. pdf.js wordt pas geladen als er een PDF wordt getoond.
 * Lukt het laden niet (of is het een scan zonder tekstlaag), dan blijft de PDF gewoon zichtbaar.
 */
export default function PdfLezer({ url, onSelectie }: { url: string; onSelectie: (tekst: string) => void }) {
  const houder = useRef<HTMLDivElement>(null)
  const paginas = useRef<HTMLDivElement>(null)
  const [breedte, setBreedte] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [pdf, setPdf] = useState<import('pdfjs-dist').PDFDocumentProxy | null>(null)
  const [fout, setFout] = useState(false)
  const [geenTekst, setGeenTekst] = useState(false)
  const [aantal, setAantal] = useState(0)

  // PDF laden (als bytes: de signed URL werkt dan ook zonder range-verzoeken).
  useEffect(() => {
    let weg = false
    let taak: import('pdfjs-dist').PDFDocumentLoadingTask | null = null
    setPdf(null)
    setFout(false)
    setGeenTekst(false)
    ;(async () => {
      try {
        const [pdfjs, worker, bytes] = await Promise.all([
          import('pdfjs-dist'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
          fetch(url).then((r) => {
            if (!r.ok) throw new Error(String(r.status))
            return r.arrayBuffer()
          }),
          import('pdfjs-dist/web/pdf_viewer.css'),
        ])
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default
        taak = pdfjs.getDocument({ data: new Uint8Array(bytes) })
        const doc = await taak.promise
        if (weg) {
          void taak.destroy()
          return
        }
        setAantal(doc.numPages)
        setPdf(doc)
      } catch (e) {
        console.warn('PDF-lezer: laden mislukt, terugval op de browserviewer', e)
        if (!weg) setFout(true)
      }
    })()
    return () => {
      weg = true
      if (taak) void taak.destroy()
    }
  }, [url])

  // Breedte van het paneel volgen: de PDF past standaard op de breedte.
  useEffect(() => {
    const el = houder.current
    if (!el) return
    const ro = new ResizeObserver(() => setBreedte(Math.floor(el.clientWidth)))
    ro.observe(el)
    setBreedte(Math.floor(el.clientWidth))
    return () => ro.disconnect()
  }, [])

  // Pagina's tekenen: canvas + tekstlaag.
  useEffect(() => {
    const doel = paginas.current
    if (!pdf || !doel || breedte < 50) return
    let geannuleerd = false
    const taken: Array<{ cancel: () => void }> = []
    const beschikbaar = Math.max(breedte - 16, 100)

    ;(async () => {
      const pdfjs = await import('pdfjs-dist')
      const nieuw: HTMLElement[] = []
      let tekens = 0
      for (let n = 1; n <= pdf.numPages; n++) {
        if (geannuleerd) return
        const pagina = await pdf.getPage(n)
        const basis = pagina.getViewport({ scale: 1 })
        const schaal = (beschikbaar / basis.width) * zoom
        const viewport = pagina.getViewport({ scale: schaal })
        const dpr = window.devicePixelRatio || 1

        const wrap = document.createElement('div')
        wrap.className = 'pdf-pagina'
        wrap.style.width = `${Math.floor(viewport.width)}px`
        wrap.style.height = `${Math.floor(viewport.height)}px`
        wrap.style.setProperty('--total-scale-factor', String(schaal))
        wrap.style.setProperty('--scale-round-x', '1px')
        wrap.style.setProperty('--scale-round-y', '1px')

        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(viewport.width * dpr)
        canvas.height = Math.floor(viewport.height * dpr)
        canvas.style.width = '100%'
        canvas.style.height = '100%'
        wrap.appendChild(canvas)

        const tekstlaag = document.createElement('div')
        tekstlaag.className = 'textLayer'
        wrap.appendChild(tekstlaag)
        nieuw.push(wrap)

        const render = pagina.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        })
        taken.push(render)
        const laag = new pdfjs.TextLayer({ textContentSource: pagina.streamTextContent(), container: tekstlaag, viewport })
        taken.push(laag)
        try {
          await Promise.all([render.promise, laag.render()])
        } catch {
          if (geannuleerd) return
        }
        tekens += tekstlaag.textContent?.trim().length ?? 0
      }
      if (geannuleerd) return
      doel.replaceChildren(...nieuw)
      setGeenTekst(tekens === 0)
    })()

    return () => {
      geannuleerd = true
      taken.forEach((x) => {
        try {
          x.cancel()
        } catch {
          /* al klaar */
        }
      })
    }
  }, [pdf, breedte, zoom])

  // Is er niets meer geselecteerd in de PDF (ergens anders geklikt, of een nieuwe selectie begonnen),
  // dan verdwijnt de selectie ook uit de balk en bij de velden.
  useEffect(() => {
    function bijWijziging() {
      const sel = window.getSelection()
      const inPdf = !!sel && !sel.isCollapsed && !!sel.anchorNode && !!houder.current?.contains(sel.anchorNode)
      if (!inPdf) onSelectie('')
    }
    document.addEventListener('selectionchange', bijWijziging)
    return () => document.removeEventListener('selectionchange', bijWijziging)
  }, [onSelectie])

  // Selectie in de PDF doorgeven zodra de muis (of vinger) wordt losgelaten.
  function naSelecteren() {
    window.setTimeout(() => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !houder.current || !sel.anchorNode) return
      if (!houder.current.contains(sel.anchorNode)) return
      const tekst = opschonen(sel.toString())
      if (tekst) onSelectie(tekst)
    }, 0)
  }

  if (fout) return <iframe src={url} title={t('Factuur-PDF')} />

  return (
    <div className="pdflezer">
      <div className="pdf-bediening">
        <button className="icoonknop" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Math.round((z - 0.25) * 100) / 100))} disabled={zoom <= MIN_ZOOM} title={t('Uitzoomen')} aria-label={t('Uitzoomen')}>
          −
        </button>
        <button className="linkknop" onClick={() => setZoom(1)} title={t('Passend op breedte')}>
          {Math.round(zoom * 100)}%
        </button>
        <button className="icoonknop" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Math.round((z + 0.25) * 100) / 100))} disabled={zoom >= MAX_ZOOM} title={t('Inzoomen')} aria-label={t('Inzoomen')}>
          +
        </button>
        {aantal > 1 && <span className="stil klein">{t('{n} pagina’s', { n: aantal })}</span>}
        {geenTekst && <span className="klein pdf-geen-tekst">{t('Geen selecteerbare tekst in deze PDF (scan).')}</span>}
      </div>
      <div className="pdf-paginas" ref={houder} onMouseUp={naSelecteren} onTouchEnd={naSelecteren} onKeyUp={naSelecteren}>
        {!pdf && <p className="stil leeg">{t('PDF laden…')}</p>}
        <div ref={paginas} />
      </div>
    </div>
  )
}
