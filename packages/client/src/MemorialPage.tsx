import { useEffect, useState } from 'react';
import type { Character } from 'shared';
import { Button } from './components/Button/Button.tsx';
import CharacterStone from './CharacterStone.tsx';
import './app.css';

interface Props { campaignId: string }

const API = `http://${window.location.hostname}:3001`;

// Every character gone for good in this campaign, each cut into its own stone (GET /memorial —
// permadead/buried with a death record). The lobby only links here once someone has fallen.
export default function MemorialPage({ campaignId }: Props) {
  const [campaignName, setCampaignName] = useState('');
  const [fallen, setFallen] = useState<Character[] | null>(null);

  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}`)
      .then(r => r.json())
      .then((c: { name?: string }) => setCampaignName(c.name ?? campaignId))
      .catch(() => setCampaignName(campaignId));
    fetch(`${API}/api/campaigns/${campaignId}/memorial`)
      .then(r => r.json())
      .then((chars: Character[]) => setFallen(chars))
      .catch(() => setFallen([]));
  }, [campaignId]);

  return (
    <div className="memorial">
      <div className="memorial-candlelight" aria-hidden="true" />
      <Button variant="outline" color="secondary" className="memorial-back" navigate={`/${campaignId}/lobby`}>&larr; Back to Lobby</Button>

      <header className="memorial-header">
        <h1 className="memorial-title">In Memoriam</h1>
        <p className="memorial-dedication">The fallen of {campaignName}, cut in stone so the tale keeps their names.</p>
      </header>

      {fallen?.length === 0 && <p className="memorial-empty">No one has fallen here yet.</p>}

      <ul className="memorial-wall">
        {fallen?.map(c => (
          <CharacterStone key={c.id} character={c}>
            <p>Fell at <strong>{c.death?.diedAt ?? 'an unknown place'}</strong></p>
            <p>Slain by <strong>{c.death?.killedBy ?? 'an unknown hand'}</strong></p>
          </CharacterStone>
        ))}
      </ul>
    </div>
  );
}
