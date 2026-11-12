import { useEffect, useState } from 'react';
import { allLogins, clearLogin } from './login.ts';
import type { Campaign } from 'shared';
import { useAppMeta } from './AppMetaContext.tsx';
import { Button } from './components/Button/Button.tsx';
import Badge from './create-campaign/Badge.tsx';
import TypeBadge from './create-campaign/TypeBadge.tsx';
import { StatusDot } from './components/StatusDot/StatusDot.tsx';
import { truncate } from './create-campaign/textUtils.ts';
import HomePageShell from './HomePageShell.tsx';
import Paginated from './Paginated.tsx';
import './app.css';

interface Game {
  id: string;
  name: string;
  type: Campaign['type'];
  synopsis?: string;
  tags?: string[];
  worldStatus?: Campaign['worldStatus'];
  testWorld?: boolean;
  finished?: boolean;
  hasCover?: boolean;
}

const API = `http://${window.location.hostname}:3001`;
const COVER_GRADIENTS = 5;

function campaignToGame(c: Campaign): Game {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    synopsis: c.scenarioSynopsis ?? c.concept?.description,
    tags: c.tags,
    worldStatus: c.worldStatus,
    testWorld: c.testWorld,
    finished: c.finished,
    hasCover: c.hasCover,
  };
}

function coverGradientClass(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return `game-card-cover--g${Math.abs(hash) % COVER_GRADIENTS}`;
}

const GAMES_PER_PAGE = 6;

export default function HomePage() {
  const { platform } = useAppMeta();
  const [games, setGames] = useState<Game[] | null>(null);
  const [sessions, setSessions] = useState(allLogins);

  function fetchGamesPage(page: number, size: number) {
    const start = (page - 1) * size;
    return Promise.resolve({ items: games?.slice(start, start + size) ?? [], total: games?.length ?? 0 });
  }

  function fetchCampaigns() {
    fetch(`${API}/api/campaigns`)
      .then(r => r.json())
      .then((campaigns: Campaign[]) => setGames(campaigns.map(campaignToGame)))
      .catch(() => setGames([]));
  }

  useEffect(() => { fetchCampaigns(); }, []);

  // While any game is still generating, check back — its status dot and cover art (coverArt.ts) land in the background.
  const generating = games?.some(g => g.worldStatus === 'pending' || g.worldStatus === 'building') ?? false;
  useEffect(() => {
    if (!generating) return;
    const timer = setInterval(fetchCampaigns, 15000);
    return () => clearInterval(timer);
  }, [generating]);

  function forgetLogin(campaignId: string) {
    clearLogin(campaignId);
    setSessions(prev => prev.filter(s => s.campaignId !== campaignId));
  }

  // A finished crawl's story is over — nothing to continue (its lobby shows the Hall of Fame).
  const resumable = sessions.filter(s => !games?.find(g => g.id === s.campaignId)?.finished);

  return (
      <HomePageShell
        eyebrow="The Chronicle Awaits"
        title="Campaigns"
        tagline="Choose your table and step back into the story."
        actions={platform === 'desktop' && <Button variant="outline" color="secondary" navigate="/admin">Admin</Button>}
      >
        <div className="home-create-cta">
          <Button navigate="/create">+ Create New Game</Button>
          {platform === 'web' && <Button variant="outline" color="secondary" navigate="/saved-adventures">My Saved Adventures</Button>}
        </div>

        {games === null && (
          <ul className="game-grid">
            {[0, 1, 2].map(i => (
              <li key={i} className="game-card game-card--skeleton">
                <span className="game-card-cover skeleton-line skeleton-line--cover" />
                <div className="game-card-body">
                  <span className="skeleton-line skeleton-line--title" />
                  <span className="skeleton-line skeleton-line--meta" />
                </div>
              </li>
            ))}
          </ul>
        )}

        {games !== null && games.length === 0 && (
          <div className="empty-state">
            <span className="empty-state-icon" aria-hidden="true">🎲</span>
            <p className="empty-state-text">No campaigns yet — ask your GM to create one.</p>
          </div>
        )}

        {games !== null && games.length > 0 && (
          <Paginated key={games.length} fetchPage={fetchGamesPage} pageSize={GAMES_PER_PAGE} reloadKey={games}>
            {pageGames => (
          <ul className="game-grid">
            {pageGames.map(game => (
              <li key={game.id} className="game-card">
                <a className="game-card-link" href={`/${game.id}/lobby`}>
                  <StatusDot status={game.worldStatus} />
                  {game.hasCover
                    ? <img className="game-card-cover" src={`${API}/api/campaigns/${game.id}/cover`} alt="" />
                    : <div className={`game-card-cover game-card-cover--fallback ${coverGradientClass(game.id)}`}>
                        {game.name[0]?.toUpperCase()}
                      </div>}
                  <div className="game-card-body">
                    <span className="game-name">{game.name}</span>
                    {game.synopsis && <p className="game-card-synopsis">{truncate(game.synopsis, 120)}</p>}
                    <div className="create-badge-row game-card-tags">
                      <TypeBadge sourceType={game.type} />
                      {game.testWorld && <Badge>Test</Badge>}
                      {game.tags?.slice(0, 4).map(tag => <Badge key={tag}>{tag}</Badge>)}
                    </div>
                  </div>
                </a>
              </li>
            ))}
          </ul>
            )}
          </Paginated>
        )}

        {resumable.length > 0 && (
          <section className="continue-section">
            <h2 className="continue-title">Continue as</h2>
            <div className="continue-row">
              {resumable.map(char => {
                const campaignName = games?.find(g => g.id === char.campaignId)?.name ?? char.campaignId;
                const portraitCharId = char.portraitPath
                  ? char.portraitPath.split('/')[1] ?? char.characterId
                  : char.characterId;
                return (
                  <div key={char.characterId} className="continue-item">
                  <a className="continue-card" href={`/${char.campaignId}/game`}>
                    <div className="continue-portrait">
                      {char.portraitPath
                        ? <img
                            src={`${API}/api/campaigns/${char.campaignId}/party/${portraitCharId}/portrait`}
                            className="continue-portrait-img"
                            alt={char.name}
                          />
                        : <span className="continue-portrait-initial">{char.name[0]?.toUpperCase()}</span>
                      }
                    </div>
                    <span className="continue-name">{char.name}</span>
                    <span className="continue-campaign">{campaignName}</span>
                  </a>
                  <Button
                    variant="outline"
                    color="secondary"
                    size="sm"
                    className="continue-remove"
                    onClick={() => forgetLogin(char.campaignId)}
                    aria-label={`Remove ${char.name}`}
                    title={`Remove ${char.name}`}
                  >×</Button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </HomePageShell>
  );
}
