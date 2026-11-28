import { useState } from 'react';
import { Button } from './components/Button/Button.tsx';
import SettingsSidebar from './SettingsSidebar.tsx';
import AdminHomePage from './AdminHomePage.tsx';
import AdminCampaignsPage from './AdminCampaignsPage.tsx';
import AdminModulesPage from './AdminModulesPage.tsx';
import AdminContentSourcesPage from './AdminContentSourcesPage.tsx';
import AdminSavedAdventuresPage from './AdminSavedAdventuresPage.tsx';
import AdminTilesPage from './AdminTilesPage.tsx';
import AdminPropsPage from './AdminPropsPage.tsx';
import AdminIconsPage from './AdminIconsPage.tsx';
import AdminItemsPage from './AdminItemsPage.tsx';
import AdminBestiaryPage from './AdminBestiaryPage.tsx';
import AdminFacesPage from './AdminFacesPage.tsx';
import AdminJukeboxPage from './AdminJukeboxPage.tsx';
import AdminLoadingPage from './AdminLoadingPage.tsx';
import AdminPlotHooksPage from './AdminPlotHooksPage.tsx';
import AdminPuzzlesPage from './AdminPuzzlesPage.tsx';
import AdminStoryboardsPage from './AdminStoryboardsPage.tsx';
import CustomProvidersPage from './CustomProvidersPage.tsx';
import AiWorkflowsPage from './AiWorkflowsPage.tsx';
import AdminTestBattlePage from './AdminTestBattlePage.tsx';
import './app.css';

const API = `http://${window.location.hostname}:3001`;

export type AdminTab =
  | 'home' | 'campaigns' | 'saved-adventures' | 'modules' | 'content-sources' | 'tiles' | 'props' | 'icons' | 'items' | 'bestiary' | 'faces' | 'jukebox' | 'loading' | 'plot-hooks' | 'puzzles' | 'storyboards' | 'workflows' | 'custom-providers' | 'test-battle';

export default function AdminLayout({ initialTab }: { initialTab: AdminTab }) {
  const [password, setPassword] = useState('');
  // Issued by /api/admin/auth for the license owner's account password; '' until then.
  const [adminToken, setAdminToken] = useState('');
  const [error, setError]       = useState('');
  const [tab, setTab]           = useState<AdminTab>(initialTab);
  const [settingsOpen, setSettingsOpen] = useState(false);

  async function handleAuth() {
    const r = await fetch(`${API}/api/admin/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await r.json() as { ok: boolean; token?: string };
    if (r.ok && data.ok && data.token) {
      setAdminToken(data.token);
      setPassword('');
      setError('');
    } else {
      setError('Incorrect password');
      setPassword('');
    }
  }

  function goTo(next: AdminTab) {
    setTab(next);
    window.history.pushState({}, '', next === 'home' ? '/admin' : `/admin/${next}`);
  }

  if (!adminToken) {
    return (
      <div className="admin-gate">
        <div className="admin-gate-card">
          <span className="admin-gate-icon" aria-hidden="true">🔒</span>
          <span className="home-eyebrow">Restricted Chamber</span>
          <h1 className="admin-title">Dungeon Master&apos;s Study</h1>
          <p className="admin-gate-sub">Enter the password of the account this license belongs to.</p>
          {error && <p className="admin-error">{error}</p>}
          <input
            className="modal-input admin-pw-input"
            type="password"
            placeholder="Password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleAuth()}
            autoFocus
          />
          <Button onClick={handleAuth}>Enter</Button>
          <a className="admin-gate-back" href="/">← Back home</a>
        </div>
      </div>
    );
  }

  const onHome = () => goTo('home');

  return (
    <>
      {tab === 'home' && <AdminHomePage onNavigate={goTo} onOpenSettings={() => setSettingsOpen(true)} />}
      {tab === 'campaigns' && <AdminCampaignsPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'saved-adventures' && <AdminSavedAdventuresPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'modules' && <AdminModulesPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'content-sources' && <AdminContentSourcesPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'tiles' && <AdminTilesPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'props' && <AdminPropsPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'icons' && <AdminIconsPage onHome={onHome} />}
      {tab === 'items' && <AdminItemsPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'bestiary' && <AdminBestiaryPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'faces' && <AdminFacesPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'jukebox' && <AdminJukeboxPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'loading' && <AdminLoadingPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'plot-hooks' &&<AdminPlotHooksPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'puzzles' && <AdminPuzzlesPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'storyboards' && <AdminStoryboardsPage adminToken={adminToken} onHome={onHome} />}
      {tab === 'workflows' && <AiWorkflowsPage adminToken={adminToken} onHome={onHome} onOpenCustomProviders={() => goTo('custom-providers')} />}
      {tab === 'test-battle' && <AdminTestBattlePage onHome={onHome} />}
      {tab === 'custom-providers' && <CustomProvidersPage adminToken={adminToken} onBack={() => goTo('workflows')} />}

      <SettingsSidebar
        open={settingsOpen}
        adminToken={adminToken}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}
