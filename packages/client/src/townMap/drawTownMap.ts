import type { PlayerTownMap, TownPoint } from 'shared';
import { TOWN_LANE_HALF as LANE_HALF, TOWN_STREET_HALF as STREET_HALF, seededRandom } from 'shared';
import { toScreen, type Camera } from '../worldMap/useMapCamera.ts';

// Parchment-and-ink town map. World units are the layout's metres (api townMap.ts); streets are
// inked at the same half-widths the layout kept buildings clear of.

export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 6;

const PAPER = '#eadcb8';
const PAPER_DARK = '#d9c79c';
const INK = '#4a3a28';
const ROAD = '#f1e6c8';
const WATER = '#a9bdb4';
const ROOF = '#c4ab7c';
const PLACE_ROOF = '#a8553a';
const LABEL_FONT = "italic 600 14px 'Crimson Pro', Georgia, serif";
const GATE_FONT = "11px 'Cinzel', serif";

/** Zoom that fits the whole town in a `w`×`h` canvas. */
export const fitZoom = (town: PlayerTownMap, w: number, h: number) =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(w, h) / (town.radius * 2.3)));

/** Where a place's building is — the marker and "centre on party" use it. */
export const placeCentre = (town: PlayerTownMap, slug: string | null): TownPoint | null =>
  (slug && town.buildings.find(b => b.place === slug)) || null;

function tracePath(ctx: CanvasRenderingContext2D, pts: TownPoint[], close: boolean): void {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (close) ctx.closePath();
}

/** Where a street or lane meets the wall — each one gets a gatehouse. */
function wallCrossings(walls: TownPoint[][], lines: TownPoint[][]): TownPoint[] {
  const out: TownPoint[] = [];
  for (const line of lines) for (let k = 1; k < line.length; k++) {
    const p = line[k - 1]!, q = line[k]!;
    for (const wall of walls) for (let i = 1; i < wall.length; i++) {
      const a = wall[i - 1]!, b = wall[i]!;
      const d = (q.x - p.x) * (b.y - a.y) - (q.y - p.y) * (b.x - a.x);
      if (!d) continue;
      const t = ((a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x)) / d;
      const u = ((a.x - p.x) * (q.y - p.y) - (a.y - p.y) * (q.x - p.x)) / d;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) });
    }
  }
  return out;
}

/** The road leaving each gate: on out past the edge of the drawn town. */
const roadOut = (g: TownPoint): TownPoint[] => {
  const a = Math.atan2(g.y, g.x);
  return [g, { x: g.x + Math.cos(a) * 400, y: g.y + Math.sin(a) * 400 }];
};

/** Paper blotches around the town — seeded by name, so they never shimmer between redraws. */
const blotchCache = new Map<string, Array<{ x: number; y: number; r: number }>>();
function blotches(town: PlayerTownMap) {
  let list = blotchCache.get(town.slug);
  if (!list) {
    const rand = seededRandom(`paper:${town.slug}`);
    list = Array.from({ length: 160 }, () => ({ x: (rand() - 0.5) * town.radius * 5, y: (rand() - 0.5) * town.radius * 5, r: 10 + rand() * 60 }));
    blotchCache.set(town.slug, list);
  }
  return list;
}

export interface DrawTownInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  cam: Camera;
  town: PlayerTownMap;
  /** The building the group is at, and its track colour. */
  hub: string | null;
  partyColour: string;
}

export function drawTownMap({ ctx, width, height, dpr, cam, town, hub, partyColour }: DrawTownInput): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);

  // World space from here: 1 unit = 1 metre.
  const z = cam.zoom;
  ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (width / 2 - cam.x * z), dpr * (height / 2 - cam.y * z));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.fillStyle = PAPER_DARK;
  ctx.globalAlpha = 0.25;
  for (const b of blotches(town)) { ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;

  // Water: wash, then an inked shore with a fainter echo line inside it.
  for (const poly of town.water) {
    tracePath(ctx, poly, true);
    ctx.fillStyle = WATER;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // Streets: an inked kerb (wide dark stroke) under the road surface.
  const lines: Array<[TownPoint[], number]> = [
    ...town.gates.map(g => [roadOut(g), STREET_HALF] as [TownPoint[], number]),
    ...town.streets.map(l => [l, STREET_HALF] as [TownPoint[], number]),
    ...town.lanes.map(l => [l, LANE_HALF] as [TownPoint[], number]),
  ];
  ctx.strokeStyle = INK;
  for (const [l, half] of lines) { ctx.lineWidth = half * 2 + 1.2; tracePath(ctx, l, false); ctx.stroke(); }
  ctx.strokeStyle = ROAD;
  for (const [l, half] of lines) { ctx.lineWidth = half * 2; tracePath(ctx, l, false); ctx.stroke(); }

  // Buildings: a hatched shadow down-right, then the roof. Named places in red.
  for (const b of town.buildings) {
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.a);
    ctx.fillStyle = 'rgba(74, 58, 40, 0.35)';
    ctx.fillRect(-b.w / 2 + 1, -b.h / 2 + 1, b.w, b.h);
    ctx.fillStyle = b.place ? PLACE_ROOF : ROOF;
    ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    // Ridge line, when zoomed in far enough to see it.
    if (z > 1.4) {
      ctx.beginPath();
      if (b.w >= b.h) { ctx.moveTo(-b.w / 2, 0); ctx.lineTo(b.w / 2, 0); } else { ctx.moveTo(0, -b.h / 2); ctx.lineTo(0, b.h / 2); }
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Wall, with a tower every few bends (and at each end on the shore) and a gatehouse wherever a
  // street goes through.
  if (town.walls?.length) {
    ctx.strokeStyle = INK;
    ctx.fillStyle = PAPER_DARK;
    for (const run of town.walls) {
      tracePath(ctx, run, false);
      ctx.lineWidth = 4;
      ctx.stroke();
      for (const [i, p] of run.entries()) {
        if (i % 3 && i !== run.length - 1) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
    for (const p of wallCrossings(town.walls, [...town.gates.map(roadOut), ...town.streets])) {
      ctx.fillRect(p.x - 7, p.y - 7, 14, 14);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(p.x - 7, p.y - 7, 14, 14);
    }
  }

  // Screen space from here: labels stay a readable size at any zoom.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const label = (text: string, p: TownPoint, font: string, dy: number) => {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 4;
    ctx.strokeStyle = PAPER;
    ctx.strokeText(text, p.x, p.y + dy);
    ctx.fillStyle = INK;
    ctx.fillText(text, p.x, p.y + dy);
  };
  for (const g of town.gates) {
    const a = Math.atan2(g.y, g.x);
    const at = toScreen(cam, width, height, { x: g.x + Math.cos(a) * 30, y: g.y + Math.sin(a) * 30 });
    label(`${g.toward[0]!.toUpperCase()}${g.toward.slice(1)} road`, at, GATE_FONT, 0);
  }
  // Place names: above the building, or below it if that spot's taken — the party's place first.
  const taken: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];
  ctx.font = LABEL_FONT;
  const named = town.buildings.filter(b => b.place).sort((a, b) => Number(b.place === hub) - Number(a.place === hub));
  for (const b of named) {
    const text = town.names[b.place!] ?? '';
    const at = toScreen(cam, width, height, b);
    const half = ctx.measureText(text).width / 2, reach = Math.max(b.w, b.h) * z / 2;
    const box = (dy: number) => ({ x0: at.x - half, x1: at.x + half, y0: at.y + dy - 16, y1: at.y + dy });
    const free = (r: ReturnType<typeof box>) => !taken.some(t => r.x0 < t.x1 && t.x0 < r.x1 && r.y0 < t.y1 && t.y0 < r.y1);
    const dy = [-reach - 4, reach + 18].find(d => free(box(d))) ?? -reach - 4;
    taken.push(box(dy));
    label(text, at, LABEL_FONT, dy);
  }

  // The party: a ringed pin on its building.
  const here = placeCentre(town, hub);
  if (here) {
    const at = toScreen(cam, width, height, here);
    ctx.beginPath();
    ctx.arc(at.x, at.y, 7, 0, Math.PI * 2);
    ctx.fillStyle = partyColour;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = PAPER;
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }

  // Compass rose, top right.
  const cx = width - 44, cy = 44;
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy - 22); ctx.lineTo(cx + 5, cy); ctx.lineTo(cx, cy + 22); ctx.lineTo(cx - 5, cy); ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy - 22); ctx.lineTo(cx + 5, cy); ctx.lineTo(cx - 5, cy); ctx.closePath(); ctx.fill();
  label('N', { x: cx, y: cy - 24 }, GATE_FONT, 0);
}
