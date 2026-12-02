import { useEffect, useState } from 'react'
import { db } from './supabase'
import { useAuth } from '../auth/AuthProvider'
import type { Factuur } from './types'
import { t } from './taal'

/**
 * De stappen van de pijplijn op het dashboard.
 * - valideren: de beoordelaar moet de kop controleren (status te_controleren)
 * - onderweg: gevalideerd, n8n maakt het concept in BC aan (status goedgekeurd; met bc_fout = mislukt)
 * - concept: concept staat in BC, de inkoopadministratie maakt het af
 * - goedkeuren: opgestuurd in de route en nog niet goedgekeurd
 * - geboekt: geboekt in BC
 * - betalen: geboekt en goedgekeurd, maar de crediteurpost in BC is nog niet betaald (betaaldatum komt uit de betaalstatus-sync)
 */
export type Stap = 'valideren' | 'onderweg' | 'concept' | 'goedkeuren' | 'geboekt' | 'betalen'

export const STAP_LABEL: Record<Stap, string> = {
  get valideren() { return t('Valideren') },
  get onderweg() { return t('Naar BC') },
  get concept() { return t('Concept in BC') },
  get goedkeuren() { return t('Goedkeuren') },
  get geboekt() { return t('Geboekt') },
  get betalen() { return t('Betalen') },
}

type StapRij = Pick<Factuur, 'status' | 'ligt_bij' | 'goedgekeurd_op' | 'betaald_op'>

/** In welke stap een factuur zit; null voor ontvangen, afgewezen en geen factuur. */
export function stapVan(r: StapRij): Stap | null {
  switch (r.status) {
    case 'te_controleren':
      return 'valideren'
    case 'goedgekeurd':
      return 'onderweg'
    case 'in_bc':
    case 'geboekt':
      // Een route-actie (opsturen) zet ligt_bij; Goedkeuren zet goedgekeurd_op.
      if (r.ligt_bij && !r.goedgekeurd_op) return 'goedkeuren'
      if (r.status === 'geboekt') return r.goedgekeurd_op && !r.betaald_op ? 'betalen' : 'geboekt'
      return 'concept'
    default:
      return null
  }
}

/** Link naar de lijst met facturen in een stap (Valideren heeft een eigen scherm). */
export function stapLink(stap: Stap, bedrijf?: string): string {
  const b = bedrijf ? `bedrijf=${encodeURIComponent(bedrijf)}` : ''
  if (stap === 'valideren') return `/valideren${b ? `?${b}` : ''}`
  if (stap === 'onderweg') return `/documenten?status=goedgekeurd${b ? `&${b}` : ''}`
  return `/documenten?stap=${stap}${b ? `&${b}` : ''}`
}

/** Wie ben ik in de route: mijn afkorting, de groepen waar ik in zit en mijn voornaam (null zolang het laadt of onbekend). */
export function useMijnRoute(): { codes: string[]; voornaam: string | null } {
  const { session } = useAuth()
  const uid = session?.user.id
  const [stand, setStand] = useState<{ codes: string[]; voornaam: string | null }>({ codes: [], voornaam: null })

  useEffect(() => {
    if (!uid) return
    let actueel = true
    ;(async () => {
      const { data: ik } = await db().from('route_ontvangers').select('code, voornaam').eq('user_id', uid).maybeSingle()
      if (!ik || !actueel) return
      const { data: groepen } = await db().from('groepsleden').select('groep_code').eq('lid_code', ik.code)
      if (!actueel) return
      const codes = [ik.code as string, ...((groepen as { groep_code: string }[] | null) ?? []).map((g) => g.groep_code)]
      setStand({ codes, voornaam: (ik.voornaam as string | null) ?? null })
    })()
    return () => {
      actueel = false
    }
  }, [uid])

  return stand
}
