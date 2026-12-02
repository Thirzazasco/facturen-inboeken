import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { t } from '../lib/taal'

export default function Login() {
  const [email, setEmail] = useState('')
  const [wachtwoord, setWachtwoord] = useState('')
  const [melding, setMelding] = useState<string | null>(null)
  const [fout, setFout] = useState<string | null>(null)

  async function metMicrosoft() {
    setFout(null)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'azure',
      options: { scopes: 'email', redirectTo: window.location.origin },
    })
    if (error) setFout(error.message)
  }

  async function metLink(e: FormEvent) {
    e.preventDefault()
    setFout(null)
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin, shouldCreateUser: false },
    })
    if (error) setFout(error.message)
    else setMelding(t('Check je mail voor de inloglink.'))
  }

  async function inloggen(e: FormEvent) {
    e.preventDefault()
    setFout(null)
    setMelding(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password: wachtwoord })
    if (error) setFout(error.message)
  }

  return (
    <div className="login">
      <img className="logo-login" src="/zasco-logo.png" alt="Zasco – growing together" />
      <h1>{t('Facturen')}</h1>
      <p className="stil">{t('Inloggen om facturen te beoordelen.')}</p>
      <form onSubmit={inloggen}>
        <label>
          {t('E-mailadres')}
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          {t('Wachtwoord')}
          <input
            type="password"
            required
            value={wachtwoord}
            onChange={(e) => setWachtwoord(e.target.value)}
          />
        </label>
        <button className="primair breed" type="submit">
          {t('Inloggen')}
        </button>
      </form>
      <div className="of">{t('of')}</div>
      <button className="breed" onClick={metMicrosoft}>
        {t('Inloggen met Microsoft')}
      </button>
      <div className="of">{t('of')}</div>
      <form onSubmit={metLink}>
        <label>
          {t('E-mailadres (voor inloglink)')}
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <button className="breed" type="submit">
          {t('Stuur inloglink')}
        </button>
      </form>
      {melding && <p className="ok">{melding}</p>}
      {fout && <p className="fout">{fout}</p>}
    </div>
  )
}
