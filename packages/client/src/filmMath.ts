// The film player's arithmetic: where a shot's canvas sits on screen for a camera view, how its nearer layers drift,
// and how long a shot runs when there's no voice to time it.
import { FILM_CANVASES, filmViewRect, type FilmCanvas, type FilmGrade, type FilmShot, type FilmView } from 'shared';

/** The CSS transform putting `view` of the canvas exactly over a stage `stageWidth` wide (16:9, like the view). */
export function cameraTransform(canvas: FilmCanvas, view: FilmView, stageWidth: number): string {
  const rect = filmViewRect(canvas, view);
  const scale = stageWidth / rect.width;
  return `translate(${-rect.x * scale}px, ${-rect.y * scale}px) scale(${scale})`;
}

/** A layer's extra drift over the shot, in canvas pixels: nearer layers (depth above 1) slide further than the plate. */
export function layerDrift(shot: FilmShot, depth: number): { x: number; y: number } {
  const from = filmViewRect(shot.canvas, shot.camera.from), to = filmViewRect(shot.canvas, shot.camera.to);
  const k = depth - 1;
  return { x: -(to.x + to.width / 2 - from.x - from.width / 2) * k, y: -(to.y + to.height / 2 - from.y - from.height / 2) * k };
}

const WORDS_PER_SECOND = 2.6;
export const MIN_SHOT_MS = 4000;

/** How long one line takes to read aloud at a steady pace — the least it stays on screen. */
export const lineDuration = (line: string) => Math.max(1500, line.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND * 1000);

/** How long a shot holds the screen when read at a steady pace: its lines, then its hold. */
export function shotDuration(shot: FilmShot): number {
  return Math.max(MIN_SHOT_MS, shot.lines.reduce((ms, l) => ms + lineDuration(l), 0) + shot.holdMs);
}

export const canvasSize = (canvas: FilmCanvas) => FILM_CANVASES[canvas];

/** Each colour grade as a CSS filter on the picture and a tint laid over it (soft-light). Drawn by the player, so a
 * grade costs nothing and can shift during a shot. */
export const GRADES: Record<FilmGrade, { filter: string; tint: string }> = {
  neutral: { filter: 'none', tint: 'rgba(0, 0, 0, 0)' },
  warm: { filter: 'sepia(0.18) saturate(1.1) brightness(1.03)', tint: 'rgba(255, 170, 90, 0.18)' },
  cold: { filter: 'saturate(0.7) brightness(0.93) hue-rotate(-6deg)', tint: 'rgba(60, 110, 200, 0.32)' },
  bleak: { filter: 'saturate(0.35) contrast(1.05) brightness(0.92)', tint: 'rgba(60, 70, 80, 0.2)' },
  night: { filter: 'saturate(0.5) brightness(0.68) contrast(1.1)', tint: 'rgba(20, 40, 110, 0.4)' },
  memory: { filter: 'sepia(0.55) saturate(0.8) brightness(1.05) contrast(0.95)', tint: 'rgba(255, 220, 170, 0.15)' },
  dread: { filter: 'saturate(0.6) contrast(1.15) brightness(0.85)', tint: 'rgba(110, 20, 30, 0.25)' },
};
