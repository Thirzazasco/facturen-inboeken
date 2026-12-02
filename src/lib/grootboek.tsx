import { useEffect, useMemo, useState } from 'react'
import { db } from './supabase'
import { Zoeklijst, type Optie } from './invoer'
import type { Grootboekrekening } from './types'
import { t } from './taal'

/** Boekbare grootboekrekeningen (uit BC) van één administratie, op rekeningnummer. */
// eslint-disable-next-line react-refresh/only-export-components
export function useRekeningen(bedrijf: string | null | undefined) {
  const [rekeningen, setRekeningen] = useState<Grootboekrekening[]>([])

  useEffect(() => {
    if (!bedrijf) {
      setRekeningen([])
      return
    }
    let actueel = true
    db()
      .from('grootboekrekeningen')
      .select('bc_bedrijf, nr, naam, categorie, type, direct_posting, geblokkeerd')
      .eq('bc_bedrijf', bedrijf)
      .eq('type', 'Posting')
      .eq('direct_posting', true)
      .eq('geblokkeerd', false)
      .order('nr')
      .limit(2000)
      .then(({ data }) => {
        if (actueel) setRekeningen((data as Grootboekrekening[]) ?? [])
      })
    return () => {
      actueel = false
    }
  }, [bedrijf])

  return rekeningen
}

// eslint-disable-next-line react-refresh/only-export-components
export function rekeningOpties(rekeningen: Grootboekrekening[], huidig?: string | null): Optie[] {
  const opties = rekeningen.map((r) => ({ waarde: r.nr, label: `${r.nr} · ${r.naam ?? ''}`.trim(), sub: r.categorie ?? undefined }))
  // een rekening die er niet (meer) in staat, blijft zichtbaar zodat hij niet stil verdwijnt
  if (huidig && !opties.some((o) => o.waarde === huidig)) {
    opties.unshift({ waarde: huidig, label: t('{huidig} · onbekend of niet boekbaar', { huidig }), sub: undefined })
  }
  return opties
}

/**
 * Zoekveld voor een grootboekrekening: begin te typen met het nummer of een deel van de naam
 * en kies uit de lijst. Toont "4490 · Vervoerskosten".
 */
export function RekeningKeuze({
  rekeningen,
  waarde,
  onChange,
  disabled,
  label = t('Grootboekrekening'),
}: {
  rekeningen: Grootboekrekening[]
  waarde: string | null
  onChange: (nr: string | null) => void
  disabled?: boolean
  label?: string
}) {
  const opties = useMemo(() => rekeningOpties(rekeningen, waarde), [rekeningen, waarde])
  return (
    <div className="rekeningkeuze">
      <Zoeklijst
        label={label}
        opties={opties}
        waarde={waarde}
        onChange={onChange}
        disabled={disabled}
        placeholder={t('Typ nummer of naam…')}
      />
      {waarde && !disabled && (
        <button type="button" className="icoonknop klein" onClick={() => onChange(null)} title={t('Grootboek leegmaken')} aria-label={t('Grootboek leegmaken')}>
          {t('×')}
        </button>
      )}
    </div>
  )
}
