import { useEffect, useState } from 'react';
import type { StoryboardMusic } from 'shared';
import { Button } from './components/Button/Button.tsx';
import StoryboardMusicField from './StoryboardMusicField.tsx';
import JukeboxEditor from './JukeboxEditor.tsx';
import { gameHeaders } from './login.ts';
import './app.css';

const API = `http://${window.location.hostname}:3001`;

// One game's soundtrack — reached from the lobby like Game Settings. Edits copy a category off the admin defaults.
export default function GameJukeboxPage({ campaignId }: { campaignId: string }) {
  const [storyboardMusic, setStoryboardMusic] = useState<StoryboardMusic | null>(null);
  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}/storyboard-music`).then(r => r.json())
      .then((d: { music?: StoryboardMusic | null }) => setStoryboardMusic(d.music ?? null)).catch(() => {});
  }, [campaignId]);
  return (
    <div className="home">
      <div className="home-atmosphere" aria-hidden="true" />
      <div className="page-panel game-settings-page">
        <div className="settings-sidebar-header">
          <Button variant="outline" color="secondary" navigate={`/${campaignId}/lobby`}>&larr; Back</Button>
          <h2 className="settings-title">Jukebox</h2>
        </div>
        <div className="settings-body">
          <section className="jukebox-category admin-table-card jukebox-storyboard-card">
            <header className="jukebox-category-header">
              <h3 className="jukebox-category-title">Storyboard</h3>
            </header>
            <StoryboardMusicField endpoint={`/api/campaigns/${campaignId}/storyboard-music`} headers={gameHeaders(campaignId)}
              value={storyboardMusic} onChange={setStoryboardMusic} />
          </section>
          <JukeboxEditor base={`/api/campaigns/${campaignId}/jukebox`} headers={gameHeaders(campaignId)} game />
        </div>
      </div>
    </div>
  );
}
