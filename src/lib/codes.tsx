import { useEffect, useMemo, useState } from 'react'
import { db } from './supabase'
import { Zoeklijst, type Optie } from './invoer'
import type { BcCode, Regeltype } from './types'
import { t } from './taal'

const PAGINA = 1000
const cache = new Map<string, Promise<BcCode[]>>()

/** Alle codes (artikel, resource, vast activum, toeslag, toewijzingsrekening) van een administratie, per pagina opgehaald. */
async function haalCodes(bedrijf: string): Promise<BcCode[]> {
  const alle: BcCode[] = []
  for (let van = 0; ; van += PAGINA) {
    const { data, error } = await db()
      .from('bc_codes')
      .select('bc_bedrijf, soort, code, omschrijving, geblokkeerd')
      .eq('bc_bedrijf', bedrijf)
      .order('soort')
      .order('code')
      .range(van, van + PAGINA - 1)
    if (error) throw error
    const rijen = (data as BcCode[]) ?? []
    alle.push(...rijen)
    if (rijen.length < PAGINA) break
  }
  return alle
}

/** Codes uit BC van één administratie, gegroepeerd per regeltype. Eén keer per administratie opgehaald. */
// eslint-disable-next-line react-refresh/only-export-components
export function useCodes(bedrijf: string | null | undefined) {
  const [codes, setCodes] = useState<BcCode[]>([])

  useEffect(() => {
    if (!bedrijf) {
      setCodes([])
      return
    }
    let actueel = true
    let belofte = cache.get(bedrijf)
    if (!belofte) {
      belofte = haalCodes(bedrijf)
      cache.set(bedrijf, belofte)
      belofte.catch(() => cache.delete(bedrijf))
    }
    belofte.then((c) => actueel && setCodes(c)).catch(() => actueel && setCodes([]))
    return () => {
      actueel = false
    }
  }, [bedrijf])

  return useMemo(() => {
    const per: Partial<Record<Regeltype, BcCode[]>> = {}
    for (const c of codes) (per[c.soort] ??= []).push(c)
    return per
  }, [codes])
}

/**
 * Zoekveld voor een artikel-, resource-, activa-, toeslag- of toewijzingscode: typ een deel van de code of de
 * omschrijving en kies uit de lijst. Een code die er niet in staat kan ook getypt worden.
 */
export function CodeKeuze({
  codes,
  waarde,
  onChange,
  disabled,
  label,
  placeholder,
}: {
  codes: BcCode[]
  waarde: string | null
  onChange: (code: string | null) => void
  disabled?: boolean
  label: string
  placeholder?: string
}) {
  const opties = useMemo<Optie[]>(() => {
    const o = codes
      .filter((c) => !c.geblokkeerd)
      .map((c) => ({ waarde: c.code, label: `${c.code} · ${c.omschrijving ?? ''}`.replace(/ · $/, '') }))
    if (waarde && !o.some((x) => x.waarde === waarde)) o.unshift({ waarde, label: waarde })
    return o
  }, [codes, waarde])

  return (
    <div className="rekeningkeuze">
      <Zoeklijst label={label} opties={opties} waarde={waarde} onChange={onChange} disabled={disabled} placeholder={placeholder} vrijeInvoer />
      {waarde && !disabled && (
        <button type="button" className="icoonknop klein" onClick={() => onChange(null)} title={t('Code leegmaken')} aria-label={t('Code leegmaken')}>
          {t('×')}
        </button>
      )}
    </div>
  )
}
