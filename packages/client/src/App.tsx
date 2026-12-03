import HomePage from './HomePage.tsx';
import GmGamePage from './coGm/GmGamePage.tsx';
import CreateCampaignPage from './create-campaign/CreateCampaignPage.tsx';
import SavedAdventuresPage from './SavedAdventuresPage.tsx';
import GamePage from './GamePage.tsx';
import GameLobbyPage from './GameLobbyPage.tsx';
import PlayerCreatePage from './PlayerCreatePage.tsx';
import GameSettingsPage from './GameSettingsPage.tsx';
import GameJukeboxPage from './GameJukeboxPage.tsx';
import GamePasswordGate from './GamePasswordGate.tsx';
import MemorialPage from './MemorialPage.tsx';
import HallOfFamePage from './HallOfFamePage.tsx';
import AdminLayout, { type AdminTab } from './AdminLayout.tsx';
import LicenseGate from './LicenseGate.tsx';
import { AppMetaProvider } from './AppMetaContext.tsx';
import WorldReadyWatcher from './WorldReadyWatcher.tsx';
import { ROSTER_ID } from './testBattle.ts';

const ADMIN_TABS: AdminTab[] = ['campaigns', 'saved-adventures', 'modules', 'content-sources', 'tiles', 'props', 'icons', 'items', 'bestiary', 'faces', 'jukebox', 'loading', 'plot-hooks', 'puzzles', 'storyboards', 'workflows', 'custom-providers', 'test-battle'];

export default function App() {
  const parts = window.location.pathname.split('/').filter(Boolean);

  return <AppMetaProvider><LicenseGate>{renderRoute(parts)}<WorldReadyWatcher /></LicenseGate></AppMetaProvider>;
}

function renderRoute(parts: string[]) {
  if (parts[0] === 'admin') {
    const requested = parts[1] as AdminTab | undefined;
    const initialTab = requested && ADMIN_TABS.includes(requested) ? requested : 'home';
    return <AdminLayout initialTab={initialTab} />;
  }

  // Before the generic /{campaignId}/player/create below — the roster is a campaign of its own.
  if (parts.length === 3 && parts[0] === 'test-battle' && parts[1] === 'player' && parts[2] === 'create') {
    return <PlayerCreatePage campaignId={ROSTER_ID} testBattle />;
  }

  if (parts[0] === 'create') return <CreateCampaignPage />;

  if (parts[0] === 'saved-adventures') return <SavedAdventuresPage />;

  // /{campaignId}/player/create
  if (parts.length === 3 && parts[1] === 'player' && parts[2] === 'create') {
    return <GamePasswordGate campaignId={parts[0]!}><PlayerCreatePage campaignId={parts[0]!} /></GamePasswordGate>;
  }

  // /{campaignId}/game
  if (parts.length === 2 && parts[1] === 'game') {
    return <GamePage campaignId={parts[0]!} />;
  }

  // /{campaignId}/gm — a co-GM game's GM seat (the server refuses anyone but its GM)
  if (parts.length === 2 && parts[1] === 'gm') {
    return <GmGamePage campaignId={parts[0]!} />;
  }

  // /{campaignId}/lobby
  if (parts.length === 2 && parts[1] === 'lobby') {
    return <GamePasswordGate campaignId={parts[0]!}><GameLobbyPage campaignId={parts[0]!} /></GamePasswordGate>;
  }

  // /{campaignId}/memorial
  if (parts.length === 2 && parts[1] === 'memorial') {
    return <GamePasswordGate campaignId={parts[0]!}><MemorialPage campaignId={parts[0]!} /></GamePasswordGate>;
  }

  // /{campaignId}/hall-of-fame
  if (parts.length === 2 && parts[1] === 'hall-of-fame') {
    return <GamePasswordGate campaignId={parts[0]!}><HallOfFamePage campaignId={parts[0]!} /></GamePasswordGate>;
  }

  // /{campaignId}/game-settings
  if (parts.length === 2 && parts[1] === 'game-settings') {
    return <GamePasswordGate campaignId={parts[0]!}><GameSettingsPage campaignId={parts[0]!} /></GamePasswordGate>;
  }

  // /{campaignId}/jukebox
  if (parts.length === 2 && parts[1] === 'jukebox') {
    return <GamePasswordGate campaignId={parts[0]!}><GameJukeboxPage campaignId={parts[0]!} /></GamePasswordGate>;
  }

  return <HomePage />;
}
