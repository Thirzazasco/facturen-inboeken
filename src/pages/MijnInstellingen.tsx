import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { db } from '../lib/supabase'
import { NOTIFICATIE_LABEL, type Notificatie } from '../lib/types'
import { t } from '../lib/taal'

interface Eigen {
  voornaam: string
  achternaam: string
  afkorting: string
  email: string
  notificatie: Notificatie
  taal: string
}

function Rij({ label, info, children }: { label: string; info?: string; children: ReactNode }) {
  return (
    <div className="gb-rij">
      <label>{label}</label>
      <span className="gb-info" title={info} aria-hidden={!info}>{info ? 'ⓘ' : ''}</span>
      <div className="gb-veld">{children}</div>
    </div>
  )
}

/** Fout in de invoer, of null als alles klopt (de database controleert dit ook). */
function controle(e: Eigen): string | null {
  if (!e.voornaam.trim() || !e.achternaam.trim()) return t('Voornaam en achternaam zijn verplicht.')
  const afk = e.afkorting.trim()
  if (!afk) return t('Afkorting is verplicht.')
  if (afk.length > 12 || /\s/.test(afk)) return t('De afkorting mag maximaal 12 tekens hebben en geen spaties bevatten.')
  return null
}

/** Mijn instellingen: persoonlijke gegevens van de ingelogde gebruiker (zoals Blue10 > Mijn instellingen). */
export default function MijnInstellingen() {
  const { session, herlaadProfiel } = useAuth()
  const [oorspronkelijk, setOorspronkelijk] = useState<Eigen | null>(null)
  const [form, setForm] = useState<Eigen | null>(null)
  const [laden, setLaden] = useState(true)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [opgeslagen, setOpgeslagen] = useState(false)

  useEffect(() => {
    if (!session) return
    let actueel = true
    db()
      .from('route_ontvangers')
      .select('code, naam, voornaam, achternaam, email, notificatie, taal')
      .eq('user_id', session.user.id)
      .eq('soort', 'persoon')
      .maybeSingle()
      .then(({ data, error }) => {
        if (!actueel) return
        if (error) {
          setFout(error.message)
        } else if (data) {
          // Oudere rijen hebben alleen een naam: splits die in voor- en achternaam.
          const delen = String(data.naam ?? '').trim().split(/\s+/)
          const eigen: Eigen = {
            voornaam: (data.voornaam as string | null) ?? delen[0] ?? '',
            achternaam: (data.achternaam as string | null) ?? delen.slice(1).join(' '),
            afkorting: data.code as string,
            email: (data.email as string | null) ?? session.user.email ?? '',
            notificatie: data.notificatie as Notificatie,
            taal: data.taal as string,
          }
          setOorspronkelijk(eigen)
          setForm(eigen)
        }
        setLaden(false)
      })
    return () => {
      actueel = false
    }
  }, [session])

  if (laden) return <p className="stil midden">{t('Laden…')}</p>
  if (!form || !oorspronkelijk) {
    return (
      <div className="instellingen">
        <h2>{t('Mijn instellingen')}</h2>
        <p className="melding fout-vlak">
          {fout ?? t('Er is geen account gevonden voor jouw inlog. Vraag de beheerder om je toe te voegen.')}
        </p>
      </div>
    )
  }

  const zet = <K extends keyof Eigen>(k: K, v: Eigen[K]) => {
    setForm({ ...form, [k]: v })
    setOpgeslagen(false)
  }
  const volledigeNaam = `${form.voornaam.trim()} ${form.achternaam.trim()}`.trim()
  const fouttekst = controle(form)
  const gewijzigd = JSON.stringify(form) !== JSON.stringify(oorspronkelijk)

  async function opslaan(e: FormEvent) {
    e.preventDefault()
    if (!form || fouttekst) return
    setBezig(true)
    setFout(null)
    const schoon: Eigen = {
      ...form,
      voornaam: form.voornaam.trim(),
      achternaam: form.achternaam.trim(),
      afkorting: form.afkorting.trim(),
    }
    const { error } = await db().rpc('mijn_instellingen_opslaan', {
      p_voornaam: schoon.voornaam,
      p_achternaam: schoon.achternaam,
      p_afkorting: schoon.afkorting,
      p_notificatie: schoon.notificatie,
      p_taal: schoon.taal,
    })
    setBezig(false)
    if (error) {
      setFout(error.message)
      return
    }
    setOorspronkelijk(schoon)
    setForm(schoon)
    setOpgeslagen(true)
    await herlaadProfiel()
  }

  return (
    <form className="instellingen" onSubmit={opslaan}>
      <h2>{t('Mijn instellingen')}</h2>
      <section className="gb-sectie">
        <h3>{t('Contactgegevens')}</h3>
        <Rij label={t('Naam')}>
          <input value={volledigeNaam} disabled className="alleen-lezen" aria-label={t('Naam')} />
        </Rij>
        <Rij label={t('Voornaam')}>
          <input value={form.voornaam} onChange={(e) => zet('voornaam', e.target.value)} autoComplete="given-name" />
        </Rij>
        <Rij label={t('Achternaam')}>
          <input value={form.achternaam} onChange={(e) => zet('achternaam', e.target.value)} autoComplete="family-name" />
        </Rij>
        <Rij label={t('Afkorting')} info={t('Staat in de route-historie als jij een factuur opstuurt of goedkeurt. Een nieuwe afkorting loopt door in de historie.')}>
          <input value={form.afkorting} onChange={(e) => zet('afkorting', e.target.value)} maxLength={12} />
        </Rij>
        <Rij label={t('E-mailadres')} info={t('Het e-mailadres is gekoppeld aan je inlog en kan alleen door de beheerder worden gewijzigd.')}>
          <input value={form.email} disabled className="alleen-lezen" aria-label={t('E-mailadres')} />
        </Rij>
        <Rij label={t('Notificatiefrequentie')} info={t('Mailnotificaties worden al opgeslagen maar nog niet verstuurd.')}>
          <select value={form.notificatie} onChange={(e) => zet('notificatie', e.target.value as Notificatie)}>
            {(Object.keys(NOTIFICATIE_LABEL) as Notificatie[]).map((n) => (
              <option key={n} value={n}>{NOTIFICATIE_LABEL[n]}</option>
            ))}
          </select>
        </Rij>
        <Rij label={t('Taal')}>
          <select value={form.taal} onChange={(e) => zet('taal', e.target.value)}>
            <option value="nl">Nederlands (Nederland)</option>
            <option value="en">English</option>
          </select>
        </Rij>
      </section>

      {gewijzigd && fouttekst && <p className="melding let-op-vlak">{fouttekst}</p>}
      {fout && <p className="melding fout-vlak">{fout}</p>}
      {opgeslagen && !gewijzigd && <p className="ok">{t('Opgeslagen.')}</p>}

      <div className="instellingen-acties">
        <button type="submit" className="primair" disabled={bezig || !gewijzigd || !!fouttekst}>
          {bezig ? t('Opslaan…') : t('Opslaan')}
        </button>
      </div>
    </form>
  )
}
