import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { supabase } from './lib/supabase'
import Login from './pages/Login'
import Inbox from './pages/Inbox'
import Beoordelen from './pages/Beoordelen'
import Overzicht from './pages/Overzicht'
import Documentdetail from './pages/Documentdetail'
import Codering from './pages/Codering'
import Gebruikers from './pages/Gebruikers'
import Autoroutes from './pages/Autoroutes'
import Veiligheid from './pages/Veiligheid'
import MijnInstellingen from './pages/MijnInstellingen'
import { AccountMenu } from './lib/accountmenu'
import { AdministratieProvider, SelectieChips } from './lib/administratie'
import { huidigeTaal, t, zetTaal } from './lib/taal'

function Inhoud() {
  const { session, rol, laden, beheerder } = useAuth()

  if (laden) return <p className="stil midden">{t('Laden…')}</p>
  if (!session) return <Login />
  if (!rol) {
    return (
      <div className="login">
        <h1>{t('Geen toegang')}</h1>
        <p>
          {t('Je bent ingelogd als')} {session.user.email}{t(', maar hebt nog geen rol in de facturen-app. Vraag de beheerder om je toe te voegen.')}
        </p>
        <button onClick={() => supabase.auth.signOut()}>{t('Uitloggen')}</button>
      </div>
    )
  }

  return (
    <AdministratieProvider>
      <header>
        <img className="logo-kop" src="/zasco-zwaan.png" alt="Zasco" />
        <strong className="merk">{t('Facturen')}</strong>
        <nav>
          <NavLink to="/" end>{t('Dashboard')}</NavLink>
          <NavLink to="/valideren">{t('Valideren')}</NavLink>
          <NavLink to="/documenten">{t('Documenten')}</NavLink>
        </nav>
        <AccountMenu />
      </header>
      <div className="selectiebalk">
        <span className="stil">{t('Jouw selectie')}</span>
        <SelectieChips />
      </div>
      <main>
        <Routes>
          <Route path="/" element={<Overzicht />} />
          <Route path="/valideren" element={<Beoordelen />} />
          <Route path="/valideren/:id" element={<Beoordelen />} />
          <Route path="/factuur/:id" element={<Beoordelen />} />
          <Route path="/documenten" element={<Inbox />} />
          <Route path="/documenten/:id" element={<Documentdetail />} />
          <Route path="/codering" element={<Codering />} />
          <Route path="/instellingen" element={<MijnInstellingen />} />
          {beheerder && <Route path="/gebruikers" element={<Gebruikers />} />}
          {beheerder && <Route path="/autoroutes" element={<Autoroutes />} />}
          {beheerder && <Route path="/veiligheid" element={<Veiligheid />} />}
          {beheerder && <Route path="/gebruikers/:code" element={<Gebruikers />} />}
          <Route path="/overzicht" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </AdministratieProvider>
  )
}

/** Zet de taal uit het profiel en laadt de inhoud opnieuw als de taal wisselt (de teksten staan niet in React-state). */
function Shell() {
  const { profiel } = useAuth()
  if (profiel) zetTaal(profiel.taal)
  return <Inhoud key={huidigeTaal()} />
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </AuthProvider>
  )
}
