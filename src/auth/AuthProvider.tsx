import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { db, supabase } from '../lib/supabase'
import type { Rol } from '../lib/types'

/** De eigen rij in route_ontvangers: afkorting en naam voor het accountmenu. */
export interface Profiel {
  code: string
  naam: string
  /** taal van de app: 'nl' of 'en' */
  taal: string
}

interface AuthState {
  session: Session | null
  rol: Rol | null
  laden: boolean
  magWijzigen: boolean
  /** rol Beheerder: mag het gebruikersbeheer openen */
  beheerder: boolean
  /** afkorting en naam van de ingelogde gebruiker (null zolang nog niet geladen) */
  profiel: Profiel | null
  /** opnieuw lezen na het opslaan van Mijn instellingen */
  herlaadProfiel: () => Promise<void>
}

const AuthContext = createContext<AuthState>({
  session: null,
  rol: null,
  laden: true,
  magWijzigen: false,
  beheerder: false,
  profiel: null,
  herlaadProfiel: async () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [rol, setRol] = useState<Rol | null>(null)
  const [beheerder, setBeheerder] = useState(false)
  const [profiel, setProfiel] = useState<Profiel | null>(null)
  const [laden, setLaden] = useState(true)

  const herlaadProfiel = useCallback(async () => {
    if (!session) return
    const { data } = await db().from('route_ontvangers').select('code, naam, taal').eq('user_id', session.user.id).maybeSingle()
    setProfiel(data ? { code: data.code as string, naam: data.naam as string, taal: data.taal as string } : null)
  }, [session])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      if (!data.session) setLaden(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!session) {
      setRol(null)
      setProfiel(null)
      return
    }
    setLaden(true)
    let actueel = true
    async function laadRol(uid: string) {
      const leesRol = async () => (await db().from('gebruikers').select('rol').eq('user_id', uid).maybeSingle()).data
      let data = await leesRol()
      if (!data) {
        // Nieuwe gebruiker: de beheerder heeft het e-mailadres al vastgelegd; koppel dit account bij de eerste login.
        const { data: gekoppeld } = await db().rpc('toegang_claimen')
        if (gekoppeld) data = await leesRol()
      }
      const { data: o } = await db().from('route_ontvangers').select('rollen, code, naam, taal').eq('user_id', uid).maybeSingle()
      if (!actueel) return
      setRol((data?.rol as Rol) ?? null)
      setBeheerder(((o?.rollen as string[] | undefined) ?? []).includes('beheerder'))
      setProfiel(o ? { code: o.code as string, naam: o.naam as string, taal: o.taal as string } : null)
      setLaden(false)
    }
    laadRol(session.user.id)
    return () => {
      actueel = false
    }
  }, [session])

  return (
    <AuthContext.Provider value={{ session, rol, laden, magWijzigen: rol === 'crediteuren', beheerder, profiel, herlaadProfiel }}>
      {children}
    </AuthContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext)
