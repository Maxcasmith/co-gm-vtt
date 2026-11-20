// The missive board's marker on the town map: a small notice board pinned to the street-facing wall of the place
// that has one. Screen space, so it reads at any zoom.
import type { PlayerTownMap, TownPoint } from 'shared';
import { TOWN_STEP_M } from 'shared';
import { toScreen, type Camera } from '../worldMap/useMapCamera.ts';

type Box = { x0: number; x1: number; y0: number; y1: number };

/** The nearest point to `p` on a polyline. */
function nearestOn(path: TownPoint[], p: TownPoint): TownPoint {
  let best = path[0]!, bestD = Infinity;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1]!, b = path[k]!, dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    const q = { x: a.x + dx * t, y: a.y + dy * t }, d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestD) { best = q; bestD = d; }
  }
  return best;
}

/** Where on the board place's wall the marker hangs: the wall facing its street (or the town centre). */
export function boardWallPoint(town: PlayerTownMap): TownPoint | null {
  const b = town.board ? town.buildings.find(x => x.place === town.board) : undefined;
  if (!b) return null;
  const way = b.way !== undefined ? town.ways?.[b.way] : undefined;
  const toward = way ? nearestOn(way.path, b) : { x: 0, y: 0 };
  let dx = toward.x - b.x, dy = toward.y - b.y;
  if (!dx && !dy) dy = 1;
  // Into the building's own frame, out to its edge, and back.
  const c = Math.cos(-b.a), s = Math.sin(-b.a);
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  const t = Math.min(lx ? b.w / 2 / Math.abs(lx) : Infinity, ly ? b.h / 2 / Math.abs(ly) : Infinity);
  dx = lx * t; dy = ly * t;
  return { x: b.x + dx * Math.cos(b.a) - dy * Math.sin(b.a), y: b.y + dx * Math.sin(b.a) + dy * Math.cos(b.a) };
}

/** Draws the marker; returns its screen box (so street names keep clear of it), or null with no board in view. */
export function drawBoardMarker(ctx: CanvasRenderingContext2D, town: PlayerTownMap, cam: Camera, width: number, height: number, lit = false): Box | null {
  const p = boardWallPoint(town);
  if (!p) return null;
  const at = toScreen(cam, width, height, p);
  // Almost a character token across (drawTownMap's token radius), and never smaller than an easy spot.
  const k = Math.max(1.5, (0.9 * 2 * Math.max(8, TOWN_STEP_M * cam.zoom * 0.4)) / 20);
  if (at.x < -20 * k || at.x > width + 20 * k || at.y < -20 * k || at.y > height + 20 * k) return null;
  ctx.save();
  ctx.translate(Math.round(at.x), Math.round(at.y));
  ctx.scale(k, k);
  // Two posts, a plank, three pinned notes.
  ctx.fillStyle = '#4a3220';
  ctx.fillRect(-8, -2, 2, 10);
  ctx.fillRect(6, -2, 2, 10);
  // Hovered, it glows gold like a hovered street name.
  if (lit) { ctx.shadowColor = 'rgba(255, 200, 70, 0.95)'; ctx.shadowBlur = 14; }
  ctx.lineWidth = 2.5 / k + 1;
  ctx.strokeStyle = lit ? '#fff3c4' : '#f4ebd8';
  ctx.strokeRect(-10, -12, 20, 13);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#7a5532';
  ctx.fillRect(-10, -12, 20, 13);
  ctx.fillStyle = '#efe4c8';
  ctx.fillRect(-8, -10, 5, 6);
  ctx.fillRect(-2, -9, 5, 7);
  ctx.fillRect(4, -10, 4, 5);
  ctx.fillStyle = '#9b2a1c';
  for (const x of [-5.5, 0.5, 6]) ctx.fillRect(x, -10, 1, 1);
  ctx.restore();
  return { x0: at.x - 12 * k, x1: at.x + 12 * k, y0: at.y - 14 * k, y1: at.y + 10 * k };
}
