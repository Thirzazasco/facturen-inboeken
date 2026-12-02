import { useRef, useState, type FormEvent } from 'react'
import { BUCKET, db, supabase } from './supabase'
import { useAuth } from '../auth/AuthProvider'
import { useAdministratie } from './administratie'
import { startUitlezen } from './bc'
import { t } from './taal'

const TOEGESTAAN = ['application/pdf', 'image/png', 'image/jpeg']
const MAX_BYTES = 20 * 1024 * 1024

async function sha256(bestand: File): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', await bestand.arrayBuffer())
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Bestandsnaam veilig maken voor het storage-pad (spaties en rare tekens eruit). */
function veiligeNaam(naam: string): string {
  return naam.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-120) || 'document'
}

interface Props {
  /** Voorkeur voor de administratie (bv. het filter of de enige gekozen chip). */
  standaardBedrijf: string | null
  /** Na uploaden: id van de eerste nieuwe factuur. */
  onKlaar: (eersteFactuurId: string | null) => void
}

/**
 * Knop + venster om handmatig een inkoopfactuur toe te voegen (PDF of afbeelding).
 * Elk bestand wordt een document in storage (map handmatig/) en een lege factuur in `te_controleren`
 * bij de gekozen administratie. Daarna laat n8n het bestand uitlezen en de factuur voorinvullen (`startUitlezen`).
 */
export function DocumentToevoegen({ standaardBedrijf, onKlaar }: Props) {
  const { session, magWijzigen } = useAuth()
  const { bedrijven } = useAdministratie()
  const venster = useRef<HTMLDialogElement>(null)
  const [bestanden, setBestanden] = useState<File[]>([])
  const [bedrijf, setBedrijf] = useState<string>(standaardBedrijf ?? '')
  const [bezig, setBezig] = useState(false)
  const [fouten, setFouten] = useState<string[]>([])

  if (!magWijzigen) return null

  function openen() {
    setBestanden([])
    setFouten([])
    setBedrijf(standaardBedrijf ?? (bedrijven.length === 1 ? bedrijven[0].code : ''))
    venster.current?.showModal()
  }

  function kies(lijst: FileList | null) {
    const gekozen = Array.from(lijst ?? [])
    const problemen: string[] = []
    const goed = gekozen.filter((b) => {
      if (!TOEGESTAAN.includes(b.type)) problemen.push(t('{name}: alleen PDF, PNG of JPG', { name: b.name }))
      else if (b.size > MAX_BYTES) problemen.push(t('{name}: groter dan 20 MB', { name: b.name }))
      else return true
      return false
    })
    setBestanden(goed)
    setFouten(problemen)
  }

  async function uploadEen(bestand: File): Promise<string> {
    const hash = await sha256(bestand)
    const { data: bestaand } = await db().from('documenten').select('id').eq('sha256', hash).limit(1)
    if (bestaand && bestaand.length > 0) throw new Error(t('dit bestand is al eerder binnengekomen'))

    const documentId = crypto.randomUUID()
    const factuurId = crypto.randomUUID()
    const pad = `handmatig/${bedrijf}/${documentId}/${veiligeNaam(bestand.name)}`

    const { error: eOpslag } = await supabase.storage.from(BUCKET).upload(pad, bestand, { contentType: bestand.type })
    if (eOpslag) throw new Error(eOpslag.message)

    const { error: eDoc } = await db().from('documenten').insert({
      id: documentId,
      bestandsnaam: bestand.name,
      type: bestand.type === 'application/pdf' ? 'pdf' : 'overig',
      storage_pad: pad,
      sha256: hash,
      bron: 'upload',
      bc_bedrijf: bedrijf,
      geupload_door: session!.user.id,
    })
    if (eDoc) throw new Error(eDoc.code === '23505' ? t('dit bestand is al eerder binnengekomen') : eDoc.message)

    const { error: eFactuur } = await db().from('facturen').insert({
      id: factuurId,
      document_id: documentId,
      status: 'te_controleren',
      bc_bedrijf: bedrijf,
      uitgelezen_met: 'handmatig',
    })
    if (eFactuur) throw new Error(eFactuur.message)
    return factuurId
  }

  async function uploaden(e: FormEvent) {
    e.preventDefault()
    if (!bedrijf || bestanden.length === 0) return
    setBezig(true)
    setFouten([])
    const problemen: string[] = []
    let eerste: string | null = null
    for (const b of bestanden) {
      try {
        const id = await uploadEen(b)
        eerste ??= id
      } catch (err) {
        problemen.push(`${b.name}: ${(err as Error).message}`)
      }
    }
    setBezig(false)
    setFouten(problemen)
    if (problemen.length === 0) venster.current?.close()
    if (eerste) {
      startUitlezen()
      onKlaar(eerste)
    }
  }

  return (
    <>
      <button className="icoonknop" onClick={openen} title={t('Inkoopfactuur toevoegen')} aria-label={t('Inkoopfactuur toevoegen')}>
        +
      </button>
      <dialog ref={venster} className="venster" aria-labelledby="upload-titel" onCancel={(e) => bezig && e.preventDefault()}>
        <form onSubmit={uploaden}>
          <h2 id="upload-titel">{t('Inkoopfactuur toevoegen')}</h2>
          <p className="stil klein">
            {t('Voor facturen die niet via de invoices-postbus binnenkomen. Elk bestand wordt een aparte factuur om te valideren; GPT leest het bestand uit en vult de velden alvast voor.')}
          </p>

          <label>
            {t('Administratie')}
            <select required value={bedrijf} onChange={(e) => setBedrijf(e.target.value)} disabled={bezig}>
              <option value="">{t('Kies een administratie')}</option>
              {bedrijven.map((b) => (
                <option key={b.code} value={b.code}>{b.naam}</option>
              ))}
            </select>
          </label>

          <label>
            {t('Bestand(en)')}
            <input type="file" multiple required accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" disabled={bezig} onChange={(e) => kies(e.target.files)} />
          </label>
          {bestanden.length > 1 && <p className="stil klein">{t('{n} bestanden → {n} facturen', { n: bestanden.length })}</p>}

          {fouten.length > 0 && (
            <ul className="fout klein venster-fouten">
              {fouten.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}

          <div className="venster-knoppen">
            <button type="button" onClick={() => venster.current?.close()} disabled={bezig}>
              {fouten.length > 0 && !bezig ? t('Sluiten') : t('Annuleren')}
            </button>
            <button type="submit" className="primair" disabled={bezig || !bedrijf || bestanden.length === 0}>
              {bezig ? t('Bezig met uploaden…') : t('Toevoegen')}
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
