// Street and lane names on the town map, in screen space: lettered along the way, kept upright, repeated along a long
// street so one is always in view. Zoomed out only main streets show; lanes join once there's room to read them.
// A name that would sit on a place's label (or another street's) is skipped — places win.
import type { PlayerTownMap, TownPoint } from 'shared';
import { toScreen, type Camera } from '../worldMap/useMapCamera.ts';

/** Pixels per metre from which main streets, then lanes, are lettered — and below which nothing on the town map
 * lights on hover or answers a click. */
export const STREETS_Z = 0.8;
const LANES_Z = 2.6;
/** Screen pixels between repeats of one street's name. */
const REPEAT_PX = 520;
const STREET_FONT = "italic 700 18px 'Crimson Pro', Georgia, serif";
const LANE_FONT = "italic 600 15px 'Crimson Pro', Georgia, serif";

type Box = { x0: number; x1: number; y0: number; y1: number };

/** The point `s` metres along `path`, and the heading of the segment it's on. */
function pointAlong(path: TownPoint[], s: number): { p: TownPoint; a: number } {
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1]!, b = path[k]!, seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (s <= seg || k === path.length - 1) {
      const t = seg ? Math.min(1, s / seg) : 0;
      return { p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, a: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    s -= seg;
  }
  return { p: path[0]!, a: 0 };
}

const lengthOf = (path: TownPoint[]) => path.slice(1).reduce((n, p, k) => n + Math.hypot(p.x - path[k]!.x, p.y - path[k]!.y), 0);

/** Letters every way in view; `taken` holds the place labels' boxes and grows with the street names drawn.
 * Returns each name's box with its way (a `town.ways` index), so a click on a name opens that street. */
export function drawStreetLabels(ctx: CanvasRenderingContext2D, town: PlayerTownMap, cam: Camera, width: number, height: number, taken: Box[], lit = -1): Array<Box & { way: number }> {
  const z = cam.zoom;
  const hits: Array<Box & { way: number }> = [];
  if (z < STREETS_Z || !town.ways?.length) return hits;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // Main streets first, so a lane gives way to the street it leaves.
  const ways = town.ways.map((way, i) => ({ way, i })).sort((a, b) => Number(b.way.major) - Number(a.way.major));
  for (const { way, i } of ways) {
    if (!way.major && z < LANES_Z) continue;
    ctx.font = way.major ? STREET_FONT : LANE_FONT;
    const textW = ctx.measureText(way.name).width;
    const len = lengthOf(way.path);
    // The way must be longer on screen than its name, with a little to spare.
    if (len * z < textW * 1.15) continue;
    const step = REPEAT_PX / z;
    const count = Math.max(1, Math.floor(len / step));
    for (let n = 0; n < count; n++) {
      const { p, a } = pointAlong(way.path, (len / count) * (n + 0.5));
      const at = toScreen(cam, width, height, p);
      if (at.x < -textW || at.x > width + textW || at.y < -20 || at.y > height + 20) continue;
      const upright = Math.cos(a) < 0 ? a + Math.PI : a;
      const hw = textW / 2 + 4, hh = way.major ? 11 : 9;
      const ex = Math.abs(Math.cos(upright)) * hw + Math.abs(Math.sin(upright)) * hh;
      const ey = Math.abs(Math.sin(upright)) * hw + Math.abs(Math.cos(upright)) * hh;
      const box = { x0: at.x - ex, x1: at.x + ex, y0: at.y - ey, y1: at.y + ey };
      if (taken.some(t => box.x0 < t.x1 && t.x0 < box.x1 && box.y0 < t.y1 && t.y0 < box.y1)) continue;
      taken.push(box);
      hits.push({ ...box, way: i });
      ctx.save();
      ctx.translate(at.x, at.y);
      ctx.rotate(upright);
      // The hovered street glows gold, like a hovered roof.
      const glow = i === lit;
      if (glow) { ctx.shadowColor = 'rgba(255, 200, 70, 0.95)'; ctx.shadowBlur = 14; }
      ctx.lineWidth = 5;
      ctx.strokeStyle = glow ? '#fff3c4' : '#f4ebd8';
      ctx.strokeText(way.name, 0, 0);
      ctx.shadowBlur = 0;
      ctx.fillStyle = glow ? '#9a6408' : way.major ? '#241e18' : '#3a2f24';
      ctx.fillText(way.name, 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();
  return hits;
}
