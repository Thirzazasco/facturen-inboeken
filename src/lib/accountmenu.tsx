import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from './supabase'
import { t } from './taal'

/** Accountknop rechtsboven in de kop: naam, e-mail, Mijn instellingen en Uitloggen. */
export function AccountMenu() {
  const { session, rol, profiel, beheerder } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const buiten = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const toets = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', buiten)
    document.addEventListener('keydown', toets)
    return () => {
      document.removeEventListener('mousedown', buiten)
      document.removeEventListener('keydown', toets)
    }
  }, [open])

  if (!session) return null
  const email = session.user.email ?? ''
  const naam = profiel?.naam ?? email
  const afkorting = profiel?.code ?? email.slice(0, 2).toUpperCase()

  return (
    <div className="accountmenu" ref={ref}>
      <button
        type="button"
        className="account-knop"
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('Mijn account')}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="account-avatar">{afkorting}</span>
        <span className="account-naam">{naam}</span>
      </button>
      {open && (
        <div className="account-paneel" role="menu">
          <div className="account-kop">
            <strong>{naam}</strong>
            <span className="stil klein">{email}</span>
            {rol && <span className="stil klein">{t('Rol:')} {rol}</span>}
          </div>
          <Link to="/instellingen" role="menuitem" onClick={() => setOpen(false)}>
            {t('Mijn instellingen')}
          </Link>
          {beheerder && (
            <>
              <div className="menu-kop">{t('Beheer')}</div>
              <Link to="/gebruikers" role="menuitem" onClick={() => setOpen(false)}>
                {t('Gebruikers')}
              </Link>
              <Link to="/veiligheid" role="menuitem" onClick={() => setOpen(false)}>
                {t('Veiligheid')}
              </Link>
            </>
          )}
          <div className="menu-kop">{t('Workflow')}</div>
          <Link to="/codering" role="menuitem" onClick={() => setOpen(false)}>
            {t('Codering')}
          </Link>
          {beheerder && (
            <Link to="/autoroutes" role="menuitem" onClick={() => setOpen(false)}>
              {t('Autoroutes')}
            </Link>
          )}
          <button type="button" role="menuitem" className="menu-item" onClick={() => supabase.auth.signOut()}>
            {t('Uitloggen')}
          </button>
        </div>
      )}
    </div>
  )
}
