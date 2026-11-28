import { useEffect, useMemo, useRef, useState } from 'react';
import type { StoryboardFilm } from 'shared';
import FilmShot from './FilmShot.tsx';
import { MIN_SHOT_MS, lineDuration, shotDuration } from './filmMath.ts';
import { hasVoice, narrate, stopNarration } from './narration.ts';

interface Props {
  film: StoryboardFilm;
  apiBase: string;
  /** The board's narration voice (a hero's own), when it has one. */
  voice?: string | undefined;
  /** Called once the last shot has faded out. */
  onEnd: () => void;
  /** The shot to start on (0 = the start). */
  startAt?: number;
  /** Holds everything where it is: camera, timers and narration (a line in progress is read again on resume). */
  paused?: boolean;
  /** Told each time a new shot begins. */
  onShot?: (index: number) => void;
}

const BLACK_MS = 900;
// Must match the .storyboard-curtain opacity transition in storyboard.css.
const CURTAIN_MS = 1000;

interface Showing { index: number; fadeInMs: number }

// Plays one storyboard film: each shot's lines read one at a time (a fixed pace without a voice), the camera moving
// over its layers meanwhile, then the director's transition — a cut, a dissolve, a fade through black, or the
// state-dissolve that brings in a paired shot while the first is still moving.
export default function FilmPlayer({ film, apiBase, voice, onEnd, startAt = 0, paused = false, onShot }: Props) {
  const assets = useMemo(() => new Map(film.assets.map(a => [a.id, a])), [film]);
  // Bottom first: the outgoing shot stays under the incoming one until a dissolve finishes.
  const [showing, setShowing] = useState<Showing[]>([{ index: startAt, fadeInMs: 0 }]);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  // Pausing cuts the line being read; the reading loop hears it here and reads the line again on resume.
  const cutRef = useRef(false);
  useEffect(() => { if (paused) { cutRef.current = true; stopNarration('storyboardVoice'); } }, [paused]);
  // Every picture fetched and decoded up front, so none pops in blank after a cut, a dissolve or a fade from black.
  const loaded = useMemo(() => Promise.all(film.assets.flatMap(a => {
    if (!a.url || typeof Image !== 'function') return [];
    const img = new Image();
    img.src = `${apiBase}${a.url}`;
    return [img.decode().catch(() => {})];
  })), [film, apiBase]);
  const onShotRef = useRef(onShot);
  onShotRef.current = onShot;
  const [black, setBlack] = useState(true);
  const [caption, setCaption] = useState('');
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  const current = showing.at(-1)!.index;
  const shot = film.shots[current];

  useEffect(() => {
    if (!shot) { onEndRef.current(); return; }
    let cancelled = false;
    const timers: number[] = [];
    // A wait that stops counting while paused.
    const TICK = 100;
    const later = (ms: number) => new Promise<void>(r => {
      let left = ms;
      const tick = () => {
        if (cancelled) return;
        if (!pausedRef.current) left -= TICK;
        if (left <= 0) r(); else timers.push(window.setTimeout(tick, Math.min(TICK, left)));
      };
      timers.push(window.setTimeout(tick, Math.min(TICK, ms)));
    });
    const unpaused = () => later(0);
    onShotRef.current?.(current);
    // Moving on to the next shot re-runs this effect and cancels the last one's timers, so each shot lifts the curtain
    // and clears away the shot it dissolved from itself — the shot before can't do it after handing over.
    const incoming = showing.at(-1)?.fadeInMs ?? 0;
    if (showing.length > 1) void later(incoming).then(() => { if (!cancelled) setShowing(s => s.slice(-1)); });
    void (async () => {
      // The opening waits for its pictures (a few seconds at most) before the curtain lifts.
      if (current === startAt) await Promise.race([loaded, later(4000)]);
      await later(50);
      if (cancelled) return;
      setBlack(false);
      if (current === startAt) await later(BLACK_MS);
      const started = Date.now();
      if (hasVoice('storyboardVoice')) {
        for (const line of shot.lines) {
          for (;;) {
            if (cancelled) return;
            await unpaused();
            setCaption(line);
            cutRef.current = false;
            // At least the line's reading time, whatever the voice does: a line the TTS can't speak (or speaks
            // faster than it reads) still holds the screen long enough to be read.
            await Promise.all([narrate(line, 'storyboardVoice', undefined, voice), later(lineDuration(line))]);
            if (!cutRef.current) break; // read through; a pause mid-line reads it again once resumed
          }
        }
        await later(Math.max(shot.holdMs, MIN_SHOT_MS - (Date.now() - started)));
      } else {
        for (const line of shot.lines) { if (cancelled) return; setCaption(line); await later(lineDuration(line)); }
        await later(shot.lines.length ? shot.holdMs : shotDuration(shot));
      }
      if (cancelled) return;
      setCaption('');
      const { effect, ms } = shot.transition;
      const next = current + 1;
      if (next >= film.shots.length || effect === 'fade-black') {
        setBlack(true);
        // Fully black (the curtain's own fade is CURTAIN_MS) before the next shot is put up behind it.
        await later(Math.max(ms, CURTAIN_MS + 100));
        if (cancelled) return;
        if (next >= film.shots.length) { onEndRef.current(); return; }
        setShowing([{ index: next, fadeInMs: 0 }]);
      } else if (effect === 'cut') {
        setShowing([{ index: next, fadeInMs: 0 }]);
      } else {
        setShowing(s => [s.at(-1)!, { index: next, fadeInMs: ms }]);
      }
    })();
    return () => { cancelled = true; timers.forEach(clearTimeout); stopNarration('storyboardVoice'); };
  }, [current]);

  return (
    <div className="film-screen">
      {showing.map(({ index, fadeInMs }) => {
        const s = film.shots[index];
        // The camera keeps moving through the transition after it, so a dissolve blends two moving pictures.
        return s && <FilmShot key={s.id} shot={s} assets={assets} apiBase={apiBase} fadeInMs={fadeInMs} paused={paused} durationMs={shotDuration(s) + s.transition.ms + 1500} />;
      })}
      <div className={`storyboard-curtain${black ? '' : ' storyboard-curtain--lifted'}`} />
      {caption && <p key={caption} className="storyboard-caption">{caption}</p>}
    </div>
  );
}
