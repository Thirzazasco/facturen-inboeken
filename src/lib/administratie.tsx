import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { db } from './supabase'
import type { Bedrijf } from './types'
import { t } from './taal'

interface AdministratieState {
  bedrijven: Bedrijf[]
  /** Geselecteerde codes; leeg = alle administraties. */
  selectie: string[]
  zetSelectie: (codes: string[]) => void
  wissel: (code: string) => void
  naam: (code: string | null | undefined) => string
  /** true als de factuur binnen de huidige selectie valt */
  inSelectie: (code: string | null | undefined) => boolean
}

const OPSLAG = 'facturen.selectie'

const AdministratieContext = createContext<AdministratieState>({
  bedrijven: [],
  selectie: [],
  zetSelectie: () => {},
  wissel: () => {},
  naam: (c) => c ?? '–',
  inSelectie: () => true,
})

function leesOpslag(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(OPSLAG) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function AdministratieProvider({ children }: { children: ReactNode }) {
  const [bedrijven, setBedrijven] = useState<Bedrijf[]>([])
  const [selectie, setSelectieState] = useState<string[]>(leesOpslag)

  useEffect(() => {
    db()
      .from('bedrijven')
      .select('code, naam, mailbox, volgorde, bc_company_naam, inkooporder_patroon')
      .eq('actief', true)
      .order('volgorde')
      .then(({ data }) => setBedrijven((data as Bedrijf[]) ?? []))
  }, [])

  const zetSelectie = useCallback((codes: string[]) => {
    setSelectieState(codes)
    try {
      localStorage.setItem(OPSLAG, JSON.stringify(codes))
    } catch {
      /* opslag niet beschikbaar: selectie geldt dan alleen voor deze sessie */
    }
  }, [])

  const wissel = useCallback(
    (code: string) => zetSelectie(selectie.includes(code) ? selectie.filter((c) => c !== code) : [...selectie, code]),
    [selectie, zetSelectie],
  )

  const waarde = useMemo<AdministratieState>(
    () => ({
      bedrijven,
      selectie,
      zetSelectie,
      wissel,
      naam: (code) => bedrijven.find((b) => b.code === code)?.naam ?? code ?? '–',
      inSelectie: (code) => selectie.length === 0 || (!!code && selectie.includes(code)),
    }),
    [bedrijven, selectie, zetSelectie, wissel],
  )

  return <AdministratieContext.Provider value={waarde}>{children}</AdministratieContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAdministratie = () => useContext(AdministratieContext)

/** "Jouw selectie": chips om administraties aan/uit te zetten. */
export function SelectieChips() {
  const { bedrijven, selectie, wissel, zetSelectie } = useAdministratie()
  if (bedrijven.length === 0) return null
  return (
    <div className="chips" role="group" aria-label={t('Jouw selectie')}>
      <button className={`chip ${selectie.length === 0 ? 'aan' : ''}`} onClick={() => zetSelectie([])}>
        {t('Alle')}
      </button>
      {bedrijven.map((b) => (
        <button key={b.code} className={`chip ${selectie.includes(b.code) ? 'aan' : ''}`} onClick={() => wissel(b.code)}>
          {b.naam}
        </button>
      ))}
    </div>
  )
}
