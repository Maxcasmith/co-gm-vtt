import { Button } from './components/Button/Button.tsx';
import JukeboxEditor from './JukeboxEditor.tsx';
import { gameHeaders } from './login.ts';
import './app.css';

// One game's soundtrack — reached from the lobby like Game Settings. Edits copy a category off the admin defaults.
export default function GameJukeboxPage({ campaignId }: { campaignId: string }) {
  return (
    <div className="home">
      <div className="home-atmosphere" aria-hidden="true" />
      <div className="page-panel game-settings-page">
        <div className="settings-sidebar-header">
          <Button variant="outline" color="secondary" navigate={`/${campaignId}/lobby`}>&larr; Back</Button>
          <h2 className="settings-title">Jukebox</h2>
        </div>
        <div className="settings-body">
          <JukeboxEditor base={`/api/campaigns/${campaignId}/jukebox`} headers={gameHeaders(campaignId)} game />
        </div>
      </div>
    </div>
  );
}
