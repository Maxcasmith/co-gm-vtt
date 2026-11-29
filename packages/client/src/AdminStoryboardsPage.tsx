import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AppConfig, Campaign, Character, StoryboardArchiveEntry, StoryboardArchiveSummary, StoryboardDirectionView } from 'shared';
import { characterVoiceOptions } from 'shared';
import { initNarration } from './narration.ts';
import { fadeOutAndStop } from './audioFade.ts';
import AdminPageShell from './AdminPageShell.tsx';
import { adminTokenHeader } from './adminAuth.ts';
import { Button } from './components/Button/Button.tsx';
import FilmPlayer from './FilmPlayer.tsx';
import './styles/storyboard-admin.css';

const API = `http://${window.location.hostname}:3001`;
type Kind = StoryboardDirectionView['pack']['kind'];
const CAMPAIGN_OPENING = '';
const SOURCE_LABEL: Record<StoryboardArchiveSummary['source'], string> = { admin: 'Admin', probe: 'Probe', generation: 'Game' };
const when = (iso: string) => new Date(iso).toLocaleString();
// The api signs admin logins with a per-process secret, so any API restart (the dev server restarts on every save)
// signs the admin out; say so instead of a bare "Unauthorized".
const SIGNED_OUT = 'Your admin login has expired (the API restarted). Log out and back in, then try again.';
const failure = (response: Response, data: { error?: string }, fallback: string) => response.status === 401 ? SIGNED_OUT : data.error ?? fallback;

// Admin → Storyboards: runs the storyboard director (text only — no images are drawn) on a saved game or a written
// brief, and shows what every pass decided, the engine checks still failing, and the film with placeholder layers.
// The archive below the form keeps every run (here, the probe's and real games') to open and replay.
export default function AdminStoryboardsPage({ adminToken, onHome }: { adminToken: string; onHome: () => void }) {
  const [source, setSource] = useState<'saved' | 'brief'>('saved');
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [campaignId, setCampaignId] = useState('');
  const [party, setParty] = useState<Character[]>([]);
  const [characterId, setCharacterId] = useState(CAMPAIGN_OPENING);
  const [kind, setKind] = useState<Kind>('character');
  const [title, setTitle] = useState('');
  const [material, setMaterial] = useState('');
  const [appearance, setAppearance] = useState('');
  const [result, setResult] = useState<StoryboardDirectionView | null>(null);
  const [playing, setPlaying] = useState(0);
  // Preview transport: the shot it starts on (a jump remounts the player there), the shot showing, and pause.
  const [startAt, setStartAt] = useState(0);
  const [shotIndex, setShotIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  function jumpTo(index: number) {
    if (!result) return;
    setStartAt(Math.max(0, Math.min(index, result.film.shots.length - 1)));
    setPaused(false);
    setPlaying(p => p + 1);
  }
  // The preview fades to black at the end of the film; this says so instead of leaving a black frame.
  const [ended, setEnded] = useState(false);
  // Preview playback: the narration voice (from the voice pool) and a music track URL, both optional.
  const [voices, setVoices] = useState<string[]>([]);
  const [voice, setVoice] = useState('');
  const [music, setMusic] = useState('');
  // A local file for the preview, played from the browser's own memory.
  function pickMusic(file: File | undefined) {
    setMusic(old => { if (old) URL.revokeObjectURL(old); return file ? URL.createObjectURL(file) : ''; });
  }
  useEffect(() => () => { if (music) URL.revokeObjectURL(music); }, [music]);
  useEffect(() => {
    fetch(`${API}/api/config`).then(r => r.json()).then((c: AppConfig) => {
      initNarration(c.workflows, c.customProviders);
      setVoices(characterVoiceOptions(c.workflows, undefined));
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!music.trim() || !result || ended || paused) return;
    const audio = new Audio(music);
    audio.volume = 0.35;
    audio.loop = true;
    void audio.play().catch(() => {});
    // Fades out at the end of the film, on a jump or replay, and on pause, rather than cutting off.
    return () => fadeOutAndStop(audio, ended ? 2500 : 600);
  }, [playing, music, ended, paused, result === null]); // eslint-disable-line react-hooks/exhaustive-deps
  const frame = useRef<HTMLDivElement>(null);
  const [fullScreen, setFullScreen] = useState(false);
  useEffect(() => {
    const onChange = () => setFullScreen(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  function toggleFullScreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen();
  }
  useEffect(() => setEnded(false), [playing]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [archive, setArchive] = useState<StoryboardArchiveSummary[]>([]);
  const [openId, setOpenId] = useState('');

  function loadArchive() {
    fetch(`${API}/api/admin/storyboards/archive`, { headers: adminTokenHeader(adminToken) })
      .then(r => r.json()).then((data: StoryboardArchiveSummary[]) => setArchive(data)).catch(() => {});
  }
  useEffect(loadArchive, [adminToken]); // eslint-disable-line react-hooks/exhaustive-deps

  const [drawStatus, setDrawStatus] = useState<StoryboardArchiveEntry['drawing'] | null>(null);
  const drawing = !!drawStatus?.running;

  // Draws the open run's images in the background: a paid image call each, so only on a click and a confirm. The run
  // is then re-read every few seconds (below) to show each image as it lands.
  async function drawImages() {
    if (!result || !openId || drawing) return;
    const left = result.film.assets.filter(a => !a.url).length || result.film.assets.length;
    if (!window.confirm(`Draw ${left} images for "${result.pack.title}" with the image model? Each one is a paid call.`)) return;
    setError('');
    try {
      const response = await fetch(`${API}/api/admin/storyboards/archive/${openId}/images`, { method: 'POST', headers: adminTokenHeader(adminToken) });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(failure(response, data, 'The images could not be drawn.'));
      setDrawStatus({ done: 0, total: result.film.assets.length, startedAt: new Date().toISOString(), running: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The images could not be drawn.');
    }
  }

  // Redraws one bad picture (a paid call): the server forgets it and draws only what's missing.
  async function redraw(assetId: string) {
    if (!openId || drawing) return;
    const had = result?.film.assets.find(a => a.id === assetId)?.url;
    if (!window.confirm(`${had ? 'Redraw' : 'Draw'} this image with the image model? It is one paid call.`)) return;
    setError('');
    try {
      const response = await fetch(`${API}/api/admin/storyboards/archive/${openId}/images/${assetId}`, { method: 'POST', headers: adminTokenHeader(adminToken) });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(failure(response, data, 'The image could not be redrawn.'));
      setDrawStatus({ done: 0, total: result?.film.assets.length ?? 0, startedAt: new Date().toISOString(), running: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The image could not be redrawn.');
    }
  }

  useEffect(() => {
    if (!openId || !drawing) return;
    const timer = window.setInterval(() => {
      fetch(`${API}/api/admin/storyboards/archive/${openId}`, { headers: adminTokenHeader(adminToken) })
        .then(r => r.json()).then((entry: StoryboardArchiveEntry) => {
          setResult(entry.direction);
          setDrawStatus(entry.drawing ?? null);
          if (!entry.drawing?.running) { setPlaying(p => p + 1); loadArchive(); }
        }).catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [openId, drawing]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openArchived(id: string) {
    setError('');
    try {
      const response = await fetch(`${API}/api/admin/storyboards/archive/${id}`, { headers: adminTokenHeader(adminToken) });
      const data = await response.json() as StoryboardArchiveEntry & { error?: string };
      if (!response.ok) throw new Error(failure(response, data, 'Could not open that storyboard.'));
      setResult(data.direction);
      setDrawStatus(data.drawing ?? null);
      setOpenId(id);
      setPlaying(p => p + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that storyboard.');
    }
  }

  useEffect(() => {
    fetch(`${API}/api/admin/campaigns`, { headers: adminTokenHeader(adminToken) })
      .then(r => r.json()).then((data: Campaign[]) => setCampaigns(data)).catch(() => {});
  }, [adminToken]);

  useEffect(() => {
    setParty([]);
    setCharacterId(CAMPAIGN_OPENING);
    if (!campaignId) return;
    fetch(`${API}/api/campaigns/${campaignId}/party`).then(r => r.json()).then((data: Character[]) => setParty(data)).catch(() => {});
  }, [campaignId]);

  const ready = source === 'saved' ? !!campaignId : !!title.trim() && !!material.trim();

  async function direct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError('');
    setResult(null);
    const body = source === 'saved'
      ? { campaignId, ...(characterId ? { characterId } : {}) }
      : { kind, title, material, ...(kind === 'character' && appearance.trim() ? { appearance } : {}) };
    try {
      const response = await fetch(`${API}/api/admin/storyboards/direct`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) }, body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({})) as StoryboardDirectionView & { error?: string; archiveId?: string | null };
      if (!response.ok) throw new Error(failure(response, data, 'Storyboard direction failed.'));
      setResult(data);
      setOpenId(data.archiveId ?? '');
      setDrawStatus(null);
      setPlaying(p => p + 1);
      loadArchive();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Storyboard direction failed.');
    } finally {
      setBusy(false);
    }
  }

  const unresolved = result ? Object.entries(result.problems).flatMap(([pass, list]) => list.map(p => `${pass}: ${p}`)) : [];

  return (
    <AdminPageShell title="Storyboards" onHome={onHome}>
      <div className="storyboard-admin">
        <div className="storyboard-admin-side">
        <form className="admin-table-card admin-table-card--form storyboard-admin-form" onSubmit={direct}>
          <p>Runs the storyboard director passes with the Storyboard Captions workflow: roadmap, cast, script, composition and the critic. No images are drawn; the preview shows each layer as a labelled block.</p>
          <label>
            Source
            <select className="modal-input" value={source} onChange={e => setSource(e.target.value as 'saved' | 'brief')}>
              <option value="saved">A saved game</option>
              <option value="brief">A written brief</option>
            </select>
          </label>
          {source === 'saved' ? (
            <>
              <label>
                Game
                <select className="modal-input" value={campaignId} onChange={e => setCampaignId(e.target.value)}>
                  <option value="">Choose a game…</option>
                  {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>
                Board
                <select className="modal-input" value={characterId} onChange={e => setCharacterId(e.target.value)} disabled={!campaignId}>
                  <option value={CAMPAIGN_OPENING}>The campaign's opening</option>
                  {party.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            </>
          ) : (
            <>
              <label>
                Type
                <select className="modal-input" value={kind} onChange={e => setKind(e.target.value as Kind)}>
                  <option value="character">Character</option>
                  <option value="campaign">Campaign</option>
                  <option value="dungeon">Dungeon crawl</option>
                </select>
              </label>
              <label>
                {kind === 'character' ? 'Character name' : 'Title'}
                <input className="modal-input" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} />
              </label>
              <label>
                {kind === 'character' ? 'Backstory' : 'Material'}
                <textarea className="modal-input" value={material} onChange={e => setMaterial(e.target.value)} maxLength={24000} rows={7} />
              </label>
              {kind === 'character' && (
                <label>
                  Appearance (optional)
                  <textarea className="modal-input" value={appearance} onChange={e => setAppearance(e.target.value)} maxLength={2000} rows={2} />
                </label>
              )}
            </>
          )}
          <div className="storyboard-admin-actions">
            <Button type="submit" disabled={busy || !ready}>Direct storyboard</Button>
            {busy && <span role="status">Directing… (several model calls — minutes on a local model)</span>}
            {error && <p className="admin-error" role="alert">{error}</p>}
          </div>
        </form>

        <section aria-label="Storyboard archive" className="admin-table-card admin-table-card--form storyboard-admin-archive">
          <h2>Archive</h2>
          {archive.length ? (
            <ul className="storyboard-admin-archive-list">
              {archive.map(e => (
                <li key={e.id} className={e.id === openId ? 'storyboard-admin-archive-open' : undefined}>
                  <span>{when(e.at)} · {SOURCE_LABEL[e.source]}{e.model ? ` (${e.model})` : ''} · {e.kind} · <strong>{e.title}</strong>{e.drawn ? ' · with images' : ''}</span>
                  <Button variant="outline" size="sm" onClick={() => void openArchived(e.id)}>Open</Button>
                </li>
              ))}
            </ul>
          ) : <p>No storyboards directed yet.</p>}
        </section>

        </div>
        <div className="storyboard-admin-detail">
        {!result && <p className="admin-table-card admin-table-card--form">Direct a storyboard, or open one from the archive, to see it here.</p>}
        {result && (
          <section aria-label="Directed storyboard" className="storyboard-admin-result">
            <div className="admin-table-card admin-table-card--form">
              <div className="storyboard-admin-actions">
                <h2>{result.pack.title}</h2>
                <Button variant="outline" onClick={() => jumpTo(0)}>Replay</Button>
                {openId && (
                  <Button variant="outline" color="danger" onClick={() => void drawImages()} disabled={drawing}>
                    {result.film.assets.some(a => a.url) ? 'Redraw' : 'Draw'} {result.film.assets.length} images (paid)
                  </Button>
                )}
                {drawStatus && (drawStatus.running
                  ? <span role="status">Drawing images: {drawStatus.done} of {drawStatus.total}…</span>
                  : drawStatus.error && <span className="admin-error" role="alert">{drawStatus.done} of {drawStatus.total} drawn. {drawStatus.error}</span>)}
              </div>
              <div className="storyboard-admin-playback">
                <label>
                  Voice
                  <select className="modal-input" value={voice} onChange={e => setVoice(e.target.value)} disabled={!voices.length}>
                    <option value="">{voices.length ? 'The storyboard voice' : 'No voices (AI Workflows → Audio)'}</option>
                    {voices.map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                </label>
                <label>
                  Music (an audio file, played under the preview only — it isn't uploaded)
                  <input className="modal-input" type="file" accept="audio/*" onChange={e => pickMusic(e.target.files?.[0])} />
                </label>
              </div>
              <div ref={frame} className="film-frame">
                <FilmPlayer key={playing} film={result.film} apiBase={API} voice={voice || undefined} startAt={startAt} paused={paused} onShot={setShotIndex} onEnd={() => setEnded(true)} />
                {ended && <p className="film-ended">End of the storyboard — press Replay to watch it again.</p>}
                <Button variant="ghost" size="sm" className="film-fullscreen" onClick={toggleFullScreen} aria-label={fullScreen ? 'Exit full screen' : 'Full screen'}>
                  {fullScreen ? 'Exit full screen' : 'Full screen'}
                </Button>
              </div>
              <div className="film-transport" role="group" aria-label="Playback">
                <Button variant="outline" size="sm" onClick={() => jumpTo(shotIndex - 1)} disabled={shotIndex === 0}>Previous</Button>
                <Button variant="outline" size="sm" onClick={() => ended ? jumpTo(0) : setPaused(p => !p)}>{ended ? 'Play again' : paused ? 'Play' : 'Pause'}</Button>
                <Button variant="outline" size="sm" onClick={() => jumpTo(shotIndex + 1)} disabled={shotIndex >= result.film.shots.length - 1}>Next</Button>
                <span className="film-transport-shots">
                  {result.film.shots.map((s, i) => (
                    <Button key={s.id} variant={i === shotIndex && !ended ? 'fill' : 'ghost'} size="sm" onClick={() => jumpTo(i)} aria-label={`Shot ${i + 1}`}>{i + 1}</Button>
                  ))}
                </span>
              </div>
            </div>

            <div className="admin-table-card admin-table-card--form">
              <h3>Roadmap</h3>
              <dl className="storyboard-admin-details">
                <dt>Speaker</dt><dd>{result.roadmap.speaker.who} ({result.roadmap.speaker.person} person) — {result.roadmap.speaker.stance}</dd>
                <dt>Wants</dt><dd>{result.roadmap.want}</dd>
                <dt>In the way</dt><dd>{result.roadmap.obstacle}</dd>
                <dt>Stands to lose</dt><dd>{result.roadmap.stake}</dd>
                <dt>Handoff</dt><dd>{result.roadmap.handoff}</dd>
                <dt>Echo</dt><dd>"{result.roadmap.echo.phrase}" — {result.roadmap.echo.firstMeaning} → {result.roadmap.echo.lastMeaning}</dd>
                <dt>Motif</dt><dd>{result.roadmap.motif}</dd>
                <dt>Kept open</dt><dd>{result.roadmap.keepOpen.join('; ') || '—'}</dd>
                <dt>Kept back</dt><dd>{result.pack.hidden.join(', ') || '—'}</dd>
              </dl>
              <ol className="storyboard-admin-beats">
                {result.roadmap.beats.map(b => (
                  <li key={b.id}><strong>{b.purpose}</strong> — {b.happens} <em>({b.feelingBefore} → {b.feelingAfter})</em>{b.link && <> · {b.link}</>}</li>
                ))}
              </ol>
            </div>

            <div className="admin-table-card admin-table-card--form">
              <h3>Script{result.revised.includes('script') && ' (revised on the critic’s notes)'}</h3>
              {result.script.beats.map(b => (
                <p key={b.beat} className="storyboard-admin-voice"><strong>{b.beat}</strong> {b.lines.join(' ')}</p>
              ))}
            </div>

            <div className="admin-table-card admin-table-card--form">
              <h3>Shots{result.revised.includes('composition') && ' (revised on the critic’s notes)'}</h3>
              <p>{result.composition.look.medium} · {result.composition.look.palette} · {result.composition.look.light}</p>
              <ol className="storyboard-admin-shots">
                {result.film.shots.map((shot, i) => {
                  const c = result.composition.shots[i];
                  return (
                    <li key={shot.id}>
                      <dl className="storyboard-admin-details">
                        <dt>Shot {i + 1}</dt><dd>{shot.beat} · {shot.canvas} {c?.framing}{shot.pairOf ? ` · pair of ${shot.pairOf}` : ''} · {shot.transition.effect}</dd>
                        <dt>Says</dt><dd>{c?.says}</dd>
                        <dt>Light</dt><dd>{c?.light}</dd>
                        <dt>Grade</dt><dd>{shot.grade ? `${shot.grade.from}${shot.grade.to ? ` → ${shot.grade.to}` : ''}` : 'neutral'}</dd>
                        <dt>Atmosphere</dt><dd>{shot.effects?.map(e => `${e.kind} (${e.strength})`).join(', ') || '—'}</dd>
                        <dt>Camera</dt><dd>({shot.camera.from.x}, {shot.camera.from.y}, {shot.camera.from.zoom}%) → ({shot.camera.to.x}, {shot.camera.to.y}, {shot.camera.to.zoom}%)</dd>
                        <dt>Layers{c?.layering && c.layering !== 'none' ? ` (${c.layering})` : ''}</dt><dd>{c?.layers.map(l => `${l.role}${l.reuse ? ` (reuses ${l.reuse})` : ''}, depth ${l.depth}${l.appear ? `, in at ${Math.round(l.appear * 100)}%` : ''}${l.leave != null ? `, out at ${Math.round(l.leave * 100)}%` : ''}${l.fade && l.fade !== 'none' ? `, fades ${l.fade}` : ''}: ${l.shows}`).join('\n')}</dd>
                        <dt>Voice</dt><dd className="storyboard-admin-voice">{shot.lines.join(' ') || '(silent)'}</dd>
                        {openId && (
                          <><dt>Images</dt><dd className="storyboard-admin-actions">
                            {shot.layers.map(l => {
                              const asset = result.film.assets.find(a => a.id === l.asset);
                              return asset && (
                                <span key={l.asset} className="storyboard-admin-thumb">
                                  {asset.url ? <img src={`${API}${asset.url}`} alt={`${asset.role} of shot ${i + 1}`} /> : <span className="storyboard-admin-thumb-empty">{asset.role} not drawn</span>}
                                  <Button variant="outline" size="sm" color="danger" disabled={drawing} onClick={() => void redraw(asset.id)}>{asset.url ? 'Redraw' : 'Draw'} {asset.role} (paid)</Button>
                                </span>
                              );
                            })}
                          </dd></>
                        )}
                      </dl>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="admin-table-card admin-table-card--form">
              <h3>Cast</h3>
              <dl className="storyboard-admin-details">
                {[...result.cast.people.map(p => ({ id: p.id, name: p.isHero ? `${p.name} (hero)` : p.name, traits: p.traits })), ...result.cast.things].map(e => (
                  <div key={e.id} className="storyboard-admin-pair"><dt>{e.name}</dt><dd>{e.traits}</dd></div>
                ))}
              </dl>
            </div>

            <div className="admin-table-card admin-table-card--form">
              <h3>Critic</h3>
              <dl className="storyboard-admin-details">
                <dt>Heard</dt><dd>{result.review.listening.who}; wants {result.review.listening.wants}; stakes {result.review.listening.stakes}; ends {result.review.listening.whereItEnds}</dd>
                <dt>Unclear</dt><dd>{result.review.listening.unclear.join('\n') || '—'}</dd>
                <dt>Script</dt><dd>{result.review.verdict.script.pass ? 'Pass' : 'Fail'}{result.review.verdict.script.notes.length ? `\n${result.review.verdict.script.notes.join('\n')}` : ''}</dd>
                <dt>Pictures</dt><dd>{result.review.verdict.pictures.pass ? 'Pass' : 'Fail'}{result.review.verdict.pictures.notes.length ? `\n${result.review.verdict.pictures.notes.join('\n')}` : ''}</dd>
                <dt>Checks failing</dt><dd>{unresolved.join('\n') || '—'}</dd>
              </dl>
            </div>
          </section>
        )}
        </div>
      </div>
    </AdminPageShell>
  );
}
