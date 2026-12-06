import { useEffect, useState, type ReactNode } from 'react';
import { filmReady, type StoryboardFilm, type StoryboardSlide } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import FilmPlayer from '../FilmPlayer.tsx';
import { API } from '../coGm/gmFetch.ts';
import { base64Of } from '../base64Of.ts';
import type { BoardCall } from './boardApi.ts';
import { addShot, blankFilm, filmFromSlides, moveShot, removeShot, saveProblem, shotPicture } from './boardOps.ts';
import PicturePanel from './PicturePanel.tsx';
import ShotEditor from './ShotEditor.tsx';

interface Props {
  title: string;
  kind: StoryboardFilm['kind'];
  /** Whose voice a new board's narration is in. */
  speaker: string;
  call: BoardCall;
  /** A hero's board can draw from their portrait. */
  hasPortrait?: boolean;
  /** The board's music field (StoryboardMusicField), on its own route as character creation and the Jukebox set it. */
  music?: ReactNode;
  /** The board's narration voice, for the preview. */
  voice?: string | undefined;
  onClose: () => void;
  /** After each save (the GM's Storyboards tab re-reads which boards are done). */
  onSaved?: () => void;
}

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.');
/** Blank narration lines are dropped when saved. */
const tidy = (film: StoryboardFilm): StoryboardFilm => ({ ...film, shots: film.shots.map(s => ({ ...s, lines: s.lines.filter(l => l.trim()) })) });

/** The storyboard builder (docs/CO-GM.md, chunk 5b): a board laid out by hand, written whole by the AI or both — its
 * pictures uploaded or drawn — then previewed and saved where it always lived. Nothing the AI makes is kept until Save. */
export default function BoardBuilder({ title, kind, speaker, call, hasPortrait = false, music, voice, onClose, onSaved }: Props) {
  const [film, setFilm] = useState<StoryboardFilm | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  /** What the preview is playing: the board, or one shot of it. */
  const [playing, setPlaying] = useState<StoryboardFilm | null>(null);
  const [showPictures, setShowPictures] = useState(true);
  const [fromSlides, setFromSlides] = useState(false);

  useEffect(() => {
    call('', 'GET')
      .then(raw => {
        const board = raw as { film?: StoryboardFilm; slides?: StoryboardSlide[] } | null;
        // An old slideshow board: a film made from its slides to start from (the slides stay, server-side).
        const opened = !board?.film && board?.slides?.length ? filmFromSlides(board.slides, kind, speaker) : board?.film ?? blankFilm(kind, speaker);
        setFromSlides(!board?.film && !!board?.slides?.length);
        setFilm(opened);
        setSelected(opened.shots[0]?.id ?? null); // the first shot open to start
      })
      .catch(err => { setError(message(err)); setFilm(blankFilm(kind, speaker)); });
  }, [call, kind, speaker]);

  if (!film) return <section className="board-builder" aria-label={title}><p>Loading…</p></section>;

  const change = (next: StoryboardFilm) => { setFilm(next); setSaved(false); };
  /** Runs one server call, showing what it's doing and why it failed. */
  const run = async <T,>(doing: string, then: () => Promise<T>): Promise<T | undefined> => {
    setBusy(doing);
    setError('');
    try { return await then(); } catch (err) { setError(message(err)); return undefined; } finally { setBusy(''); }
  };
  const upload = async (file: File) => {
    const made = await run('Uploading…', async () => (await call('/pictures', 'POST', { base64image: await base64Of(file) })) as { url: string });
    if (!made) throw new Error('upload failed');
    return made.url;
  };
  const write = () => void run('Writing the board…', async () => {
    const { film: written } = (await call('/write', 'POST', brief.trim() ? { material: brief.trim() } : {})) as { film: StoryboardFilm };
    change(written);
    setSelected(written.shots[0]?.id ?? null);
  });
  const drawOne = async (from: StoryboardFilm, asset: string) => ((await call('/draw', 'POST', { film: from, asset })) as { film: StoryboardFilm }).film;
  const draw = (asset: string) => void run('Drawing…', async () => change(await drawOne(film, asset)));
  const missing = film.assets.filter(a => !a.url);
  /** One at a time, each sent the board as the last left it. */
  const drawMissing = () => void run('Drawing…', async () => {
    const drawable = missing.filter(m => m.prompt.trim());
    let next = film;
    for (const [i, a] of drawable.entries()) {
      setBusy(`Drawing ${i + 1} of ${drawable.length}…`);
      next = await drawOne(next, a.id);
      change(next);
    }
  });
  const save = () => void run('Saving…', async () => { await call('', 'PUT', { film: tidy(film) }); setSaved(true); onSaved?.(); });

  const problem = saveProblem(film);
  const shot = film.shots.find(s => s.id === selected);
  const playable = !problem && filmReady(film);

  /** How far each step has got: the Storyboards list's colours. */
  const steps = {
    story: film.shots.length ? 'done' : 'none',
    pictures: !film.assets.length ? 'none' : missing.length ? 'draft' : 'done',
    save: saved ? 'done' : problem ? 'none' : 'draft',
  } as const;

  return (
    <section className="board-builder" aria-label={title}>
      <div className="board-row board-bar">
        <h2 className="board-title">{title}</h2>
        <Button size="sm" variant="outline" color="secondary" onClick={onClose}>Close</Button>
      </div>
      {error && <p className="board-error" role="alert">{error}</p>}
      {fromSlides && <p className="board-note">Made from the old slideshow: Save turns it into a film. The slideshow itself is kept.</p>}

      <ol className="board-steps">
        <li className={`board-step board-step--${steps.story}`} aria-label="1. Story">
          <h3 className="board-heading">1. Story</h3>
          <Textarea label="Brief (optional)" hint="The AI writes the whole board from this, or from the game's own story when empty" rows={2} value={brief} onChange={e => setBrief(e.target.value)} />
          <Button size="sm" variant="outline" disabled={!!busy} onClick={write}>Write it for me</Button>
          {music && (
            <section className="board-music" aria-label="Music">
              <h4 className="board-subheading">Music</h4>
              {music}
            </section>
          )}
        </li>
        <li className={`board-step board-step--${steps.pictures}`} aria-label="2. Pictures">
          <h3 className="board-heading">2. Pictures</h3>
          <p className="board-note">{film.assets.length ? `${film.assets.length - missing.length} of ${film.assets.length} drawn` : 'No pictures yet'}</p>
          {missing.length > 0 && (
            <Button size="sm" variant="outline" disabled={!!busy || !missing.some(m => m.prompt.trim())} onClick={drawMissing}>Draw the missing ones</Button>
          )}
          <Button size="sm" variant="ghost" aria-expanded={showPictures} onClick={() => setShowPictures(v => !v)}>{showPictures ? 'Hide pictures' : 'Show pictures'}</Button>
        </li>
        <li className={`board-step board-step--${steps.save}`} aria-label="3. Watch and save">
          <h3 className="board-heading">3. Watch and save</h3>
          <p className="board-status" role="status">{busy || problem || (saved ? 'Saved' : 'Not saved yet')}</p>
          <div className="board-row">
            <Button size="sm" variant="outline" disabled={!playable} title={playable ? undefined : 'Every picture a shot shows needs drawing first'} onClick={() => setPlaying(film)}>Preview</Button>
            <Button size="sm" disabled={!!problem || !!busy} onClick={save}>Save</Button>
          </div>
        </li>
      </ol>

      <nav className="board-strip" aria-label="Shots">
        {film.shots.map((s, i) => {
          const pic = shotPicture(film, s);
          return (
            <div key={s.id} className={`board-strip-card${s.id === selected ? ' board-strip-card--open' : ''}`}>
              <button type="button" className="board-strip-pick" aria-current={s.id === selected} onClick={() => setSelected(s.id)}>
                <span className="board-strip-thumb">{pic?.url ? <img src={API + pic.url} alt="" /> : null}</span>
                <span className="board-strip-name">{`Shot ${i + 1}: ${s.beat || 'untitled'}`}</span>
              </button>
              <div className="board-strip-tools">
                <Button size="sm" variant="ghost" aria-label={`Move shot ${i + 1} earlier`} disabled={i === 0} onClick={() => change(moveShot(film, s.id, -1))}>←</Button>
                <Button size="sm" variant="ghost" aria-label={`Move shot ${i + 1} later`} disabled={i === film.shots.length - 1} onClick={() => change(moveShot(film, s.id, 1))}>→</Button>
                <Button size="sm" variant="ghost" color="danger" aria-label={`Remove shot ${i + 1}`} onClick={() => change(removeShot(film, s.id))}>✕</Button>
              </div>
            </div>
          );
        })}
        {film.shots.length < 40 && (
          <Button size="sm" variant="outline" className="board-strip-add" onClick={() => { const next = addShot(film); change(next); setSelected(next.shots.at(-1)!.id); }}>Add a shot</Button>
        )}
      </nav>

      <div className={`board-work${showPictures ? ' board-work--pictures' : ''}`}>
        {shot
          ? <ShotEditor film={film} shot={shot} onChange={change} onPlay={setPlaying} />
          : <p className="board-shot board-note">{film.shots.length ? 'Pick a shot above to edit it.' : 'No shots yet: have the AI write the board, or add a shot.'}</p>}
        {showPictures && <PicturePanel film={film} hasPortrait={hasPortrait} busy={!!busy} onChange={change} upload={upload} draw={draw} />}
      </div>

      {playing && (
        <div className="board-preview">
          <FilmPlayer film={playing} apiBase={API} voice={voice} onEnd={() => setPlaying(null)} />
          <Button size="sm" variant="outline" color="secondary" className="board-preview-close" onClick={() => setPlaying(null)}>Stop preview</Button>
        </div>
      )}
    </section>
  );
}
