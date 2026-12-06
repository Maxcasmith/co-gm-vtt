import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppConfig, Campaign, Character, PlanningEvent, ScenarioStoryboard, StoryboardMusic, StoryboardQueuePayload, WorldGenFailure } from 'shared';
import StoryboardOverlay from './StoryboardOverlay.tsx';
import DeleteResourcesModal from './DeleteResourcesModal.tsx';
import { useAppMeta } from './AppMetaContext.tsx';
import { Button } from './components/Button/Button.tsx';
import { StatusDot } from './components/StatusDot/StatusDot.tsx';
import { StoryboardRing } from './components/StoryboardRing/StoryboardRing.tsx';
import Badge from './create-campaign/Badge.tsx';
import { StreamTabs } from './components/StreamTabs/StreamTabs.tsx';
import { WorldGenFailures } from './components/WorldGenFailures/WorldGenFailures.tsx';
import { applyPlanningEvent, EMPTY_PLANNING, type PlanningState } from './components/StreamTabs/planningState.ts';
import { clearLogin, gameHeaders, logIn, readLogin } from './login.ts';
import { clearGmLogin, gmLogIn, readGmToken } from './coGm/gmLogin.ts';

/** The select's value for the GM seat — not a character id (those are UUIDs). */
const GM_SEAT = '__gm__';
import { initNarration } from './narration.ts';
import './app.css';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

interface Props { campaignId: string }

const API = `http://${window.location.hostname}:3001`;

export default function GameLobbyPage({ campaignId }: Props) {
  const { platform, isDev, storyboards } = useAppMeta();
  const [campaignName, setCampaignName] = useState('');
  // Dungeon-crawl worlds get the rich scenario synopsis written before the dungeon itself (see
  // routes/campaigns.ts's dungeon-crawl branch); every other type falls back to its concept
  // description, the same text GameListings already shows on the grid card.
  const [synopsis, setSynopsis] = useState('');
  const [hasCover, setHasCover] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState('');
  const coverDialogRef = useRef<HTMLDialogElement>(null);
  // Also dungeon-crawl only, and only present once generation finished (see generateScenarioStoryboard) —
  // its mere presence is the "was this generated" check, same as PartyMemberOverlay does for a character's own.
  const [scenarioStoryboard, setScenarioStoryboard] = useState<ScenarioStoryboard | null>(null);
  const [playingStoryboard, setPlayingStoryboard] = useState(false);
  const [party, setParty] = useState<Character[]>([]);
  // Each character's storyboard generation, 0..1 — null until first fetched, so finished parties never flash red.
  const [storyboardProgress, setStoryboardProgress] = useState<Record<string, number> | null>(null);
  const storyboardsDone = !!storyboardProgress && party.every(c => (storyboardProgress[c.id] ?? 0) >= 1);
  const showRings = storyboards && !!storyboardProgress && !storyboardsDone;
  // The Memorial button only appears once someone has fallen for good.
  const [hasFallen, setHasFallen] = useState(false);
  // The crawl's story has ended (ending.json): the lobby leads to its Hall of Fame instead of back into play.
  const [finished, setFinished] = useState(false);
  // Character login: pick who you're playing, then its password. A saved login joins straight away.
  const [savedLogin, setSavedLogin] = useState(() => readLogin(campaignId));
  const [characterId, setCharacterId] = useState('');
  const [password, setPassword] = useState('');
  const [joinError, setJoinError] = useState('');
  const [loading, setLoading] = useState(false);
  const [deletingCampaign, setDeletingCampaign] = useState(false);
  const [worldStatus, setWorldStatus] = useState<Campaign['worldStatus']>();
  const [coGm, setCoGm] = useState(false);
  // A co-GM game's GM picks "Game Master" from the same select, with the owner's account password (coGm/gmLogin.ts).
  const [savedGm, setSavedGm] = useState(() => !!readGmToken(campaignId));
  const gmPicked = coGm && characterId === GM_SEAT;
  // Why generation stopped, when it failed (worldStatus 'failed').
  const [generationError, setGenerationError] = useState('');
  const [retrying, setRetrying] = useState(false);
  // Red: still generating up to the point it's playable — characters can be made, nobody can join.
  const notPlayable = worldStatus === 'pending' || worldStatus === 'failed';
  const [testWorld, setTestWorld] = useState(false);
  const [storyboardMusic, setStoryboardMusic] = useState<string | undefined>();
  // The Planning VDM's calls in flight (world build, post-session work) — the Progress tab, shown
  // only while there's something to show.
  const [planning, setPlanning] = useState<PlanningState>(EMPTY_PLANNING);
  // World-generation steps that failed, with a retry each — development only (isDev
  // exactly when the API runs with NODE_ENV=development; the routes 404 otherwise).
  const [failures, setFailures] = useState<WorldGenFailure[]>([]);
  const [lobbyTab, setLobbyTab] = useState<'lobby' | 'progress' | 'failures'>('lobby');
  const showProgress = planning.streams.length > 0 || planning.world !== null;
  const showFailures = isDev && failures.length > 0;
  const activeTab = (lobbyTab === 'progress' && showProgress) || (lobbyTab === 'failures' && showFailures) ? lobbyTab : 'lobby';

  function copyLobbyLink() {
    void navigator.clipboard.writeText(window.location.href);
  }

  const loadMeta = useCallback(() => {
    fetch(`${API}/api/campaigns/${campaignId}`)
      .then(r => r.json())
      .then((c: { name?: string; mode?: Campaign['mode']; scenarioSynopsis?: string; concept?: { name: string; description: string }; worldStatus?: Campaign['worldStatus']; generating?: { error?: string }; testWorld?: boolean; cover?: true; storyboardMusic?: StoryboardMusic }) => {
        setCampaignName(c.name ?? campaignId);
        setCoGm(c.mode === 'co-gm');
        // A game with nobody in it yet: the GM is the only one who can join.
        if (c.mode === 'co-gm') setCharacterId(prev => prev || GM_SEAT);
        setWorldStatus(c.worldStatus);
        setGenerationError(c.generating?.error ?? '');
        setTestWorld(c.testWorld === true);
        setHasCover(c.cover === true);
        setStoryboardMusic(c.storyboardMusic?.url);
        setSynopsis(c.scenarioSynopsis ?? c.concept?.description ?? '');
      })
      .catch(() => setCampaignName(campaignId));
  }, [campaignId]);

  // While it's being made playable, check back until the dot changes.
  useEffect(() => {
    loadMeta();
    if (worldStatus !== 'pending') return;
    const timer = setInterval(loadMeta, 15000);
    return () => clearInterval(timer);
  }, [loadMeta, worldStatus]);

  // The storyboard's narration voice (the in-game page loads the same).
  useEffect(() => {
    fetch(`${API}/api/config`).then(r => r.json()).then((c: AppConfig) => initNarration(c.workflows, c.customProviders)).catch(() => {});
  }, []);

  // A crawl's storyboard is made while it generates — fetched again once it's playable.
  useEffect(() => {
    if (notPlayable) return;
    fetch(`${API}/api/campaigns/${campaignId}/scenario-storyboard`)
      .then(r => (r.ok ? r.json() : null))
      .then((data: ScenarioStoryboard | null) => setScenarioStoryboard(data))
      .catch(() => {});
  }, [campaignId, notPlayable]);

  // Development only: one cover for a game that has none (coverArt.ts). Waits for the image (~a minute).
  async function generateCover() {
    setCoverBusy(true);
    setCoverError('');
    const r = await fetch(`${API}/api/campaigns/${campaignId}/cover`, { method: 'POST' }).catch(() => null);
    if (!r?.ok) setCoverError(((await r?.json().catch(() => ({}))) as { error?: string } | undefined)?.error ?? 'Cover art generation failed.');
    setCoverBusy(false);
    loadMeta();
  }

  async function retryGeneration() {
    setRetrying(true);
    await fetch(`${API}/api/campaigns/${campaignId}/generation/retry`, { method: 'POST' }).catch(() => {});
    setRetrying(false);
    loadMeta();
  }

  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}/party`)
      .then(r => r.json())
      .then((chars: Character[]) => {
        setParty(chars);
        setCharacterId(prev => prev || chars[0]?.id || '');
      })
      .catch(() => {});
    fetch(`${API}/api/campaigns/${campaignId}/memorial`)
      .then(r => r.json())
      .then((fallen: Character[]) => setHasFallen(fallen.length > 0))
      .catch(() => {});
    fetch(`${API}/api/campaigns/${campaignId}/hall-of-fame`)
      .then(r => r.json())
      .then((d: { ending: unknown }) => setFinished(!!d.ending))
      .catch(() => {});
  }, [campaignId]);

  // The lobby isn't in the campaign's socket room (that's joined in-game), so it polls until every storyboard is done.
  useEffect(() => {
    if (!storyboards || storyboardsDone) return;
    const load = () => fetch(`${API}/api/campaigns/${campaignId}/storyboard-progress`)
      .then(r => (r.ok ? r.json() : null))
      .then((data: Record<string, number> | null) => { if (data) setStoryboardProgress(data); })
      .catch(() => {});
    void load();
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [campaignId, storyboards, storyboardsDone]);

  useEffect(() => {
    const loadFailures = () => {
      if (!isDev) return;
      fetch(`${API}/api/campaigns/${campaignId}/worldgen/failures`)
        .then(r => (r.ok ? r.json() : []))
        .then((data: WorldGenFailure[]) => setFailures(data))
        .catch(() => {});
    };
    loadFailures();
    const source = new EventSource(`${API}/api/campaigns/${campaignId}/planning`);
    source.onmessage = e => {
      const evt = JSON.parse(e.data as string) as PlanningEvent;
      setPlanning(p => applyPlanningEvent(p, evt));
      // The build finishing turns the dot green without a reload.
      if (evt.type === 'world' && evt.world === null) setWorldStatus(s => (s === 'building' ? 'ready' : s));
      // worldgen.json was just saved — a step may have failed or been retried.
      if (evt.type === 'world') loadFailures();
    };
    return () => source.close();
  }, [campaignId, isDev]);

  async function retryFailure(f: WorldGenFailure): Promise<string | null> {
    const res = await fetch(`${API}/api/campaigns/${campaignId}/worldgen/retry`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step: f.step, target: f.target }),
    });
    const body = await res.json().catch(() => null) as WorldGenFailure[] | { error?: string } | null;
    if (Array.isArray(body)) { setFailures(body); return null; }
    return body?.error ?? 'Retry failed';
  }

  // A saved login for someone no longer in the party (died, buried) is dead weight.
  const savedMember = savedLogin && party.find(c => c.id === savedLogin.characterId);

  // A saved GM login sits down straight away, like a hero's.
  const gmSaved = coGm && savedGm && !savedMember;

  async function handleJoin() {
    if (savedMember) { window.location.href = `/${campaignId}/game`; return; }
    if (gmSaved) { window.location.href = `/${campaignId}/gm`; return; }
    if (!characterId || !password || loading) return;
    setLoading(true);
    setJoinError('');
    try {
      if (gmPicked) await gmLogIn(campaignId, password);
      else await logIn(campaignId, characterId, password);
      window.location.href = `/${campaignId}/${gmPicked ? 'gm' : 'game'}`;
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Could not connect to server');
    } finally {
      setLoading(false);
    }
  }

  function switchCharacter() {
    clearLogin(campaignId);
    setSavedLogin(null);
  }

  function leaveGmSeat() {
    clearGmLogin(campaignId);
    setSavedGm(false);
  }

  if (playingStoryboard && scenarioStoryboard) {
    const queue: StoryboardQueuePayload = {
      entries: [{ characterId: 'scenario', characterName: '', slides: scenarioStoryboard.slides, ...(scenarioStoryboard.film ? { film: scenarioStoryboard.film } : {}), ...(storyboardMusic ? { music: storyboardMusic } : {}) }],
    };
    return <StoryboardOverlay queue={queue} campaignId={campaignId} onDone={() => setPlayingStoryboard(false)} />;
  }

  return (
    <div className="home">
      <div className="home-atmosphere" aria-hidden="true" />
      <div className="page-panel game-lobby-page">
        <div className="settings-sidebar-header">
          <Button variant="outline" color="secondary" navigate="/">&larr; Back</Button>
          <h2 className="settings-title lobby-title"><StatusDot status={worldStatus} /> {campaignName}{testWorld && <Badge>Test</Badge>}</h2>
        </div>

        {(showProgress || showFailures) && (
          <div className="lobby-tabs" role="tablist">
            <button type="button" role="tab" className="lobby-tab" aria-selected={activeTab === 'lobby'} onClick={() => setLobbyTab('lobby')}>Lobby</button>
            {showProgress && <button type="button" role="tab" className="lobby-tab" aria-selected={activeTab === 'progress'} onClick={() => setLobbyTab('progress')}>Progress</button>}
            {showFailures && <button type="button" role="tab" className="lobby-tab" aria-selected={activeTab === 'failures'} onClick={() => setLobbyTab('failures')}>Failures</button>}
          </div>
        )}

        {activeTab === 'progress' ? (
          <div className="settings-body">
            <StreamTabs state={planning} />
          </div>
        ) : activeTab === 'failures' ? (
          <div className="settings-body">
            <WorldGenFailures failures={failures} onRetry={retryFailure} />
          </div>
        ) : (
        <div className="settings-body lobby-body">
          <div className="lobby-story">
          {worldStatus === 'pending' && (
            <p className="modal-hint">Still being generated — make your characters now; Join opens once it's playable.</p>
          )}
          {worldStatus === 'failed' && (
            <div className="modal-form">
              <p className="modal-error">Generation stopped: {generationError}</p>
              <Button variant="outline" onClick={() => void retryGeneration()} disabled={retrying}>Retry from where it stopped</Button>
            </div>
          )}
          {hasCover && (<>
            <Button variant="ghost" className="lobby-cover-btn" onClick={() => coverDialogRef.current?.showModal()} aria-label="View cover full size">
              <img className="lobby-cover" src={`${API}/api/campaigns/${campaignId}/cover`} alt={campaignName} />
            </Button>
            {/* Clicking the image or the backdrop closes it; Escape does natively. */}
            <dialog ref={coverDialogRef} className="cover-dialog" onClick={() => coverDialogRef.current?.close()}>
              <img src={`${API}/api/campaigns/${campaignId}/cover`} alt={campaignName} />
            </dialog>
          </>)}
          {/* Generation makes its own cover — offered only once it's done without one (the status change refetches hasCover). */}
          {isDev && !hasCover && worldStatus !== 'pending' && worldStatus !== 'building' && (
            <div className="modal-form">
              <Button variant="outline" className="lobby-synopsis-play" onClick={() => void generateCover()} disabled={coverBusy}>
                {coverBusy ? 'Generating cover…' : 'Generate Cover'}
              </Button>
              {coverError && <p className="modal-error">{coverError}</p>}
            </div>
          )}
          {synopsis && <p className="lobby-synopsis">{synopsis}</p>}
          {scenarioStoryboard && (
            <Button variant="outline" className="lobby-synopsis-play" onClick={() => setPlayingStoryboard(true)}>▶ Play Storyboard</Button>
          )}
          </div>
          <div className="lobby-party">
          {party.length === 0 && (
            <p className="party-empty">There are currently no adventurers in the party.</p>
          )}
          {party.length > 0 && (
            <ul className="party-list">
              {party.map(char => (
                <li key={char.id} className="party-list-item">
                  <StoryboardRing fraction={showRings ? storyboardProgress?.[char.id] ?? 0 : undefined}>
                    <div className="party-list-portrait">
                      {char.portraitPath
                        ? <img src={`${API}/api/campaigns/${char.campaignId}/party/${char.id}/portrait`} alt={char.name} />
                        : <span>{char.name[0]?.toUpperCase()}</span>
                      }
                    </div>
                  </StoryboardRing>
                  <span className="party-list-name">{char.name}</span>
                  {showRings && (storyboardProgress?.[char.id] ?? 0) < 1 && <span className="party-list-meta">Generating Storyboard...</span>}
                  {char.class && <span className="party-list-meta">{char.species} {char.class}</span>}
                </li>
              ))}
            </ul>
          )}
          {finished ? null : savedMember ? (
            <div className="lobby-playing-as">
              <div className="party-list-portrait lobby-playing-as-portrait">
                {savedMember.portraitPath
                  ? <img src={`${API}/api/campaigns/${savedMember.campaignId}/party/${savedMember.id}/portrait`} alt={savedMember.name} />
                  : <span>{savedMember.name[0]?.toUpperCase()}</span>
                }
              </div>
              <div className="lobby-playing-as-text">
                <span className="lobby-playing-as-label">Playing as</span>
                <strong className="lobby-playing-as-name">{savedMember.name}</strong>
                <Button variant="ghost" className="btn-create-player-link" onClick={switchCharacter}>Not you? Switch character</Button>
              </div>
            </div>
          ) : gmSaved ? (
            <div className="lobby-playing-as">
              <div className="lobby-playing-as-text">
                <span className="lobby-playing-as-label">Playing as</span>
                <strong className="lobby-playing-as-name">Game Master</strong>
                <Button variant="ghost" className="btn-create-player-link" onClick={leaveGmSeat}>Not you? Switch character</Button>
              </div>
            </div>
          ) : (party.length > 0 || coGm) && (
            <div className="modal-form">
              <label className="modal-label">
                Character
                <select className="modal-select" value={characterId} onChange={e => setCharacterId(e.target.value)}>
                  {coGm && <option value={GM_SEAT}>Game Master</option>}
                  {party.map(char => <option key={char.id} value={char.id}>{char.name}</option>)}
                </select>
              </label>
              <label className="modal-label">
                {gmPicked ? 'Account Password' : 'Character Password'}
                <input
                  className="modal-input"
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') void handleJoin(); }}
                  placeholder={gmPicked ? "The game owner's account password" : 'Your character password'}
                />
              </label>
              {joinError && <p className="modal-error">{joinError}</p>}
            </div>
          )}
          </div>
        </div>
        )}

        <div className="modal-actions modal-actions--split settings-footer">
          {!finished && (
            <Button variant="ghost" className="btn-create-player-link" navigate={`/${campaignId}/player/create`}>
              Create a character
            </Button>
          )}
          <div className="modal-action-btns">
            <Tooltip as={Button} variant="outline" color="secondary" clickText="✓ Copied" onClick={copyLobbyLink}>🔗 Copy Link</Tooltip>
            {hasFallen && <Button variant="outline" color="secondary" navigate={`/${campaignId}/memorial`}>Memorial</Button>}
            <Button variant="outline" color="secondary" navigate={`/${campaignId}/jukebox`}>Jukebox</Button>
            <Button variant="outline" color="secondary" navigate={`/${campaignId}/game-settings`}>Game Settings</Button>
            {finished ? <Button navigate={`/${campaignId}/hall-of-fame`}>Hall of Fame</Button> : (
              <Tooltip as={Button} text={notPlayable ? 'Not playable yet — still being generated' : undefined}
                onClick={() => void handleJoin()}
                disabled={notPlayable || (!savedMember && !gmSaved && (!characterId || !password || loading))}
              >Join</Tooltip>
            )}
          </div>
        </div>
      </div>
      {platform === 'web' && (
        <Tooltip as={Button} text={worldStatus === 'building' || worldStatus === 'pending' ? 'Still being generated — can be deleted once it\'s finished' : undefined}
          variant="outline" color="danger" className="lobby-delete-campaign"
          disabled={worldStatus === 'building' || worldStatus === 'pending'}
          onClick={() => setDeletingCampaign(true)}
        >Delete Game</Tooltip>
      )}
      <DeleteResourcesModal
        open={deletingCampaign}
        name={campaignName}
        deleteUrl={`/api/campaigns/${campaignId}`}
        headers={gameHeaders(campaignId)}
        onClose={() => setDeletingCampaign(false)}
        onDeleted={() => { window.location.href = '/'; }}
      />
    </div>
  );
}
