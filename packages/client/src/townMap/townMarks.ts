import type { GenreTone, LandTerrain, PlayerTownMap, TownPoint } from 'shared';
import { pointInPolygon, seededRandom, segmentDistance } from 'shared';
import { townColour, townPalette } from './palette.ts';

// The land round a town, drawn as the world map's hex shows it: tree clumps in forest, humps on hills,
// outcrops and scree on a mountain, pools and reeds in a bog, fields and tufts on plains, dunes and
// scrub in desert; under snow, pines and drifts instead. Thick outside the town, a few between the
// outer houses, never on water, a street or a building. Seeded per town, so they never move.

type Kind = 'tree' | 'pine' | 'hump' | 'rock' | 'scree' | 'pool' | 'reeds' | 'tuft' | 'field' | 'dune' | 'scrub' | 'drift';
export interface Mark { kind: Kind; x: number; y: number; s: number; a: number; v: number }

/** What grows on each land: kind, clumps per hectare, marks per clump [min, max], clump spread and
 * mark size (metres, [min, max]). */
type Growth = [Kind, number, [number, number], number, [number, number]];
const LAND: Record<LandTerrain, Growth[]> = {
  plains: [['field', 0.4, [1, 1], 0, [50, 100]], ['tree', 0.25, [1, 3], 10, [3, 5]], ['tuft', 3, [1, 2], 6, [1.2, 2]]],
  forest: [['tree', 1.8, [4, 9], 22, [3.5, 6.5]], ['tuft', 0.6, [1, 2], 6, [1.2, 2]]],
  hills: [['hump', 0.8, [1, 3], 45, [22, 45]], ['tuft', 2, [1, 2], 6, [1.2, 2]], ['tree', 0.2, [1, 4], 14, [3, 5]]],
  bog: [['pool', 1, [1, 3], 25, [6, 16]], ['reeds', 3, [2, 4], 8, [1, 1]], ['tree', 0.15, [1, 2], 8, [3, 4.5]]],
  mountain: [['rock', 1.2, [1, 4], 25, [6, 18]], ['scree', 2, [4, 8], 10, [0.8, 1.8]], ['pine', 0.2, [1, 3], 12, [3, 5]]],
  desert: [['dune', 0.7, [1, 2], 60, [30, 60]], ['scrub', 2, [1, 3], 6, [1.2, 2.5]]],
};
/** Under snow: trees are pines, fields and grass lie under drifts, and drifts lie everywhere. */
const SNOWED: Partial<Record<Kind, Kind>> = { tree: 'pine', tuft: 'drift', field: 'drift', scrub: 'drift' };
const SNOW_DRIFTS: Growth = ['drift', 2, [1, 2], 10, [3, 6]];
/** Small enough to stand between the outer houses (one in eight of them do). */
const IN_TOWN = new Set<Kind>(['tree', 'pine', 'tuft', 'scrub', 'drift', 'reeds', 'scree']);

const cache = new Map<string, Mark[]>();

/** The town's marks, out to `half` metres either side of the centre. `lines` = every street, lane and
 * road out, with its half-width. */
export function townMarks(town: PlayerTownMap, half: number, lines: Array<[TownPoint[], number]>): Mark[] {
  const key = `${town.slug}:${town.terrain}:${!!town.snowy}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const rand = seededRandom(`land:${town.slug}`), R = town.radius;
  const between = ([a, b]: [number, number]) => a + rand() * (b - a);
  const wet = (p: TownPoint) => town.water.some(w => pointInPolygon(p, w));
  const segs = lines.flatMap(([l, h]) => l.slice(1).map((p, k) => [l[k]!, p, h] as const));
  const clear = (p: TownPoint, r: number) => {
    if (Math.abs(p.x) > half || Math.abs(p.y) > half || wet(p)) return false;
    if (segs.some(([a, b, h]) => segmentDistance(p, a, b) < h + r + 1)) return false;
    return Math.hypot(p.x, p.y) > R * 1.1 || !town.buildings.some(b => Math.hypot(b.x - p.x, b.y - p.y) < Math.max(b.w, b.h) / 2 + r + 1);
  };
  const growth = town.snowy
    ? [...LAND[town.terrain].map(([k, ...g]): Growth => [SNOWED[k] ?? k, ...g]), SNOW_DRIFTS]
    : LAND[town.terrain];
  const hectares = (half * 2) ** 2 / 10_000;
  const marks: Mark[] = [];
  for (const [kind, perHa, [lo, hi], spread, size] of growth) {
    for (let c = Math.round(perHa * hectares); c > 0; c--) {
      const at = { x: (rand() * 2 - 1) * half, y: (rand() * 2 - 1) * half };
      const inTown = Math.hypot(at.x, at.y) < R * 0.95;
      if (inTown && (!IN_TOWN.has(kind) || rand() > 0.12)) continue;
      for (let n = lo + Math.floor(rand() * (hi - lo + 1)); n > 0; n--) {
        const m: Mark = { kind, x: at.x + (rand() - 0.5) * spread * 2, y: at.y + (rand() - 0.5) * spread * 2, s: between(size), a: rand() * Math.PI, v: rand() };
        if (kind === 'field' ? fieldClear(m, R, clear) : clear(m, m.s * (kind === 'hump' || kind === 'dune' ? 0.6 : 1))) marks.push(m);
      }
    }
  }
  // Big, flat things first, so trees and rocks stand on them.
  const ORDER: Kind[] = ['field', 'dune', 'hump', 'pool', 'drift', 'tuft', 'scrub', 'scree', 'reeds', 'rock', 'tree', 'pine'];
  marks.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.y - b.y);
  cache.set(key, marks);
  return marks;
}

/** A field (s long, a third as wide, turned by a) lies wholly outside the town, dry and off the roads. */
function fieldClear(m: Mark, R: number, clear: (p: TownPoint, r: number) => boolean): boolean {
  if (Math.hypot(m.x, m.y) < R * 0.95 + m.s / 2) return false;
  const c = Math.cos(m.a), s = Math.sin(m.a), l = m.s / 2, w = m.s / 6;
  return [[0, 0], [-l, -w], [l, -w], [l, w], [-l, w]].every(([u, v]) => clear({ x: m.x + u! * c - v! * s, y: m.y + u! * s + v! * c }, 2));
}

const INK = '#2b2520';
const PINE = '#55705a';

/** Draws the marks inside `view`, in world metres on a ctx already transformed there. */
export function drawTownMarks(ctx: CanvasRenderingContext2D, town: PlayerTownMap, marks: Mark[], view: { x0: number; x1: number; y0: number; y1: number }, tone: GenreTone): void {
  const land = townPalette(town.terrain, tone), snow = townPalette('snow', tone), pal = town.snowy ? snow : land;
  const shape = (fill: string | null, stroke: string | null, width: number, alpha: number, path: (m: Mark) => void, kind: Kind) => {
    ctx.beginPath();
    for (const m of marks) if (m.kind === kind && m.x + m.s > view.x0 && m.x - m.s < view.x1 && m.y + m.s > view.y0 && m.y - m.s < view.y1) path(m);
    ctx.globalAlpha = alpha;
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
    ctx.globalAlpha = 1;
  };
  const circle = (x: number, y: number, r: number) => { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); };
  const rect = (m: Mark, l: number, w: number) => {
    const c = Math.cos(m.a), s = Math.sin(m.a);
    [[-l, -w], [l, -w], [l, w], [-l, w]].forEach(([u, v], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, m.x + u! * c - v! * s, m.y + u! * s + v! * c));
    ctx.closePath();
  };
  const rockPts = (m: Mark) => Array.from({ length: 6 }, (_, i) => {
    const a = m.a + (i / 6) * Math.PI * 2, r = m.s * (0.65 + 0.35 * Math.abs(Math.sin(m.v * 40 + i * 2.3)));
    return { x: m.x + Math.cos(a) * r, y: m.y + Math.sin(a) * r * 0.75 };
  });

  // Fields: strips of ripe crop or green, a faint edge, furrows along their length.
  shape(land.sand, null, 0, 0.75, m => { if (m.v < 0.5) rect(m, m.s / 2, m.s / 6); }, 'field');
  shape(land.mark.light, null, 0, 0.6, m => { if (m.v >= 0.5) rect(m, m.s / 2, m.s / 6); }, 'field');
  shape(null, land.mark.line, 0.5, 0.5, m => {
    const c = Math.cos(m.a), s = Math.sin(m.a), l = m.s / 2;
    for (let v = -m.s / 6 + 3; v < m.s / 6; v += 3.5) { ctx.moveTo(m.x - l * c - v * s, m.y - l * s + v * c); ctx.lineTo(m.x + l * c - v * s, m.y + l * s + v * c); }
  }, 'field');
  shape(null, INK, 0.5, 0.35, m => rect(m, m.s / 2, m.s / 6), 'field');
  // Dunes: a shaded crescent with a lit ridge.
  shape(land.mark.fill, null, 0, 0.55, m => { ctx.moveTo(m.x - m.s, m.y); ctx.quadraticCurveTo(m.x, m.y - m.s * 0.9, m.x + m.s, m.y); ctx.quadraticCurveTo(m.x, m.y - m.s * 0.35, m.x - m.s, m.y); }, 'dune');
  shape(null, land.mark.light, 1.2, 0.9, m => { ctx.moveTo(m.x - m.s, m.y); ctx.quadraticCurveTo(m.x, m.y - m.s * 0.9, m.x + m.s, m.y); }, 'dune');
  // Hill humps.
  const hump = (m: Mark) => { ctx.moveTo(m.x - m.s, m.y); ctx.quadraticCurveTo(m.x, m.y - m.s * 0.9, m.x + m.s, m.y); ctx.closePath(); };
  shape(town.snowy ? snow.groundLight : land.mark.fill, null, 0, 0.7, hump, 'hump');
  shape(null, land.mark.line, 0.9, 0.8, m => { ctx.moveTo(m.x - m.s, m.y); ctx.quadraticCurveTo(m.x, m.y - m.s * 0.9, m.x + m.s, m.y); }, 'hump');
  // Pools (iced over under snow).
  shape(pal.water, INK, 0.4, 1, m => { ctx.moveTo(m.x + Math.cos(m.a) * m.s, m.y + Math.sin(m.a) * m.s); ctx.ellipse(m.x, m.y, m.s, m.s * 0.6, m.a, 0, Math.PI * 2); }, 'pool');
  // Drifts: low curved strokes, two to a drift.
  shape(null, snow.mark.line, 0.9, 0.9, m => {
    ctx.moveTo(m.x - m.s, m.y); ctx.quadraticCurveTo(m.x, m.y - m.s * 0.4, m.x + m.s, m.y);
    ctx.moveTo(m.x - m.s * 0.5, m.y + 1.5); ctx.quadraticCurveTo(m.x, m.y + 1.5 - m.s * 0.2, m.x + m.s * 0.5, m.y + 1.5);
  }, 'drift');
  // Grass tufts, scrub, scree.
  shape(null, land.mark.line, 0.4, 0.8, m => { for (const d of [-0.6, 0, 0.6]) { ctx.moveTo(m.x + d * 0.5, m.y); ctx.lineTo(m.x + d * m.s, m.y - m.s); } }, 'tuft');
  shape(land.mark.line, INK, 0.3, 0.9, m => circle(m.x, m.y, m.s), 'scrub');
  shape(land.mark.line, null, 0, 0.6, m => circle(m.x, m.y, m.s * 0.5), 'scree');
  // Reeds: a few stems, a brown head on each.
  shape(null, land.mark.line, 0.4, 1, m => { for (const d of [-1, 0, 1]) { ctx.moveTo(m.x + d, m.y); ctx.lineTo(m.x + d * 1.6, m.y - 3.5); } }, 'reeds');
  shape(townPalette('bog', tone).mark.fill, null, 0, 1, m => { for (const d of [-1, 0, 1]) { ctx.moveTo(m.x + d * 1.6 + 0.35, m.y - 3.6); ctx.ellipse(m.x + d * 1.6, m.y - 3.6, 0.35, 0.8, 0, 0, Math.PI * 2); } }, 'reeds');
  // Rocks: an outline, a lit face on the top-left.
  shape(land.mark.fill, INK, 0.5, 1, m => { rockPts(m).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); }, 'rock');
  shape(town.snowy ? snow.groundLight : land.mark.light, null, 0, 0.9, m => { const p = rockPts(m); ctx.moveTo(m.x, m.y); ctx.lineTo(p[3]!.x, p[3]!.y); ctx.lineTo(p[4]!.x, p[4]!.y); ctx.closePath(); }, 'rock');
  // Trees: a soft shadow down-right, the crown, a lit patch top-left.
  shape('#1e2a18', null, 0, 0.25, m => circle(m.x + m.s * 0.3, m.y + m.s * 0.3, m.s), 'tree');
  shape(land.mark.fill, INK, 0.5, 1, m => circle(m.x, m.y, m.s), 'tree');
  shape(land.mark.light, null, 0, 0.8, m => circle(m.x - m.s * 0.3, m.y - m.s * 0.3, m.s * 0.45), 'tree');
  // Pines: a dark spire, snow on its tip under snow.
  shape(townColour(PINE, tone), INK, 0.4, 1, m => { ctx.moveTo(m.x, m.y - m.s * 1.3); ctx.lineTo(m.x + m.s * 0.7, m.y + m.s * 0.5); ctx.lineTo(m.x - m.s * 0.7, m.y + m.s * 0.5); ctx.closePath(); }, 'pine');
  if (town.snowy) shape(snow.mark.light, null, 0, 1, m => { ctx.moveTo(m.x, m.y - m.s * 1.3); ctx.lineTo(m.x + m.s * 0.28, m.y - m.s * 0.6); ctx.lineTo(m.x - m.s * 0.28, m.y - m.s * 0.6); ctx.closePath(); }, 'pine');
}
