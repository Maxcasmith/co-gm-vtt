import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FilmAsset, FilmShot as Shot } from 'shared';
import { cameraTransform, GRADES, layerDrift } from './filmMath.ts';
import FilmParticles, { PARTICLE_EFFECTS } from './FilmParticles.tsx';

interface Props {
  shot: Shot;
  assets: Map<string, FilmAsset>;
  /** How long the camera takes over its move; the shot may stay up longer, held at the end. */
  durationMs: number;
  /** Fades in over this long when mounted on top of the shot before it (a dissolve). */
  fadeInMs: number;
  apiBase: string;
  /** Holds the camera, drift and fades where they are. */
  paused?: boolean;
}

const EASING: Record<Shot['camera']['easing'], string> = { linear: 'linear', 'ease-in-out': 'ease-in-out', 'ease-out': 'ease-out' };

// One shot of a storyboard film: its layers stacked on a canvas the size the images were drawn at, moved by the
// Web Animations API so the camera's view fills the stage. Nearer layers drift further than the plate; layers fade
// at the fractions of the shot the director set.
export default function FilmShot({ shot, assets, durationMs, fadeInMs, apiBase, paused = false }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const layers = useRef<Array<HTMLDivElement | null>>([]);
  const tint = useRef<HTMLDivElement>(null);
  // The stage's width sets the camera's pixel moves; a resize (full screen on or off) redoes them from where they were.
  const [width, setWidth] = useState(0);
  const startedAt = useRef<number | null>(null);
  const runningRef = useRef<Animation[]>([]);
  // While paused, the clock the camera is timed from stops too, so a resize after a pause keeps its place.
  const pausedSince = useRef<number | null>(null);

  // Layout effects, not effects: the camera and any fade-in must be in place before the first paint, or a new shot
  // shows for one frame unscaled at the canvas's top left (and a dissolving one at full opacity) — the flicker on cuts
  // and dissolves.
  useLayoutEffect(() => {
    const box = stage.current;
    if (!box) return;
    setWidth(box.clientWidth);
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => setWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = canvas.current, box = stage.current;
    if (!el || !box || typeof el.animate !== 'function') return; // no Web Animations (jsdom): the layers just sit still
    const stageWidth = width || box.clientWidth;
    if (!stageWidth) return;
    startedAt.current ??= performance.now();
    const elapsed = (pausedSince.current ?? performance.now()) - startedAt.current;
    const timing = { duration: durationMs, easing: EASING[shot.camera.easing], fill: 'forwards' as const };
    const running = [el.animate([
      { transform: cameraTransform(shot.canvas, shot.camera.from, stageWidth) },
      { transform: cameraTransform(shot.canvas, shot.camera.to, stageWidth) },
    ], timing)];
    if (fadeInMs > 0) running.push(box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fadeInMs, easing: 'ease-in-out', fill: 'both' }));
    // The grade: held, or shifting from one to the other across the shot.
    const from = GRADES[shot.grade?.from ?? 'neutral'], to = GRADES[shot.grade?.to ?? shot.grade?.from ?? 'neutral'];
    running.push(el.animate([{ filter: from.filter }, { filter: to.filter }], timing));
    if (tint.current) running.push(tint.current.animate([{ backgroundColor: from.tint }, { backgroundColor: to.tint }], timing));
    shot.layers.forEach((layer, i) => {
      const node = layers.current[i];
      if (!node) return;
      const drift = layerDrift(shot, layer.depth);
      if (drift.x || drift.y) running.push(node.animate([{ transform: 'translate(0, 0)' }, { transform: `translate(${drift.x}px, ${drift.y}px)` }], timing));
      if (layer.fadeIn) running.push(node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: layer.fadeIn.ms, delay: layer.fadeIn.at * durationMs, fill: 'both' }));
      if (layer.fadeOut) running.push(node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: layer.fadeOut.ms, delay: layer.fadeOut.at * durationMs, fill: 'forwards' }));
    });
    // Picked up where they were when the stage last changed size.
    for (const a of running) { a.currentTime = elapsed; if (pausedSince.current !== null) a.pause(); }
    runningRef.current = running;
    return () => running.forEach(a => a.cancel());
  }, [shot, durationMs, fadeInMs, width]);

  useEffect(() => {
    if (paused) {
      pausedSince.current ??= performance.now();
      runningRef.current.forEach(a => a.pause());
    } else if (pausedSince.current !== null) {
      if (startedAt.current !== null) startedAt.current += performance.now() - pausedSince.current;
      pausedSince.current = null;
      runningRef.current.forEach(a => a.play());
    }
  }, [paused]);

  return (
    <div ref={stage} className={`film-stage${paused ? ' film-stage--paused' : ''}`}>
      <div ref={canvas} className={`film-canvas film-canvas--${shot.canvas}`}>
        {shot.layers.map((layer, i) => {
          const asset = assets.get(layer.asset);
          return (
            <div key={`${layer.asset}-${i}`} ref={node => { layers.current[i] = node; }} className="film-layer">
              {asset?.url
                ? <img src={`${apiBase}${asset.url}`} alt="" className="film-layer-image" />
                : <div className={`film-placeholder film-placeholder--${asset?.role ?? 'plate'}`}>{asset ? `${asset.role}: ${asset.prompt.split('\n')[1] ?? asset.id}` : layer.asset}</div>}
            </div>
          );
        })}
      </div>
      <div ref={tint} className="film-grade" />
      {shot.effects?.map(e => PARTICLE_EFFECTS.has(e.kind)
        ? <FilmParticles key={e.kind} effect={e} paused={paused} />
        : <div key={e.kind} className={`film-fx film-fx--${e.kind} film-fx--${e.strength}`} />)}
    </div>
  );
}
