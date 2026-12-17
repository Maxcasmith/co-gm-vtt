import type { GenreTone, PlayerTownMap, TownCell, TownGrid, TownPoint } from 'shared';
import { TOWN_HEX_M, TOWN_LANE_HALF as LANE_HALF, TOWN_STEP_M, TOWN_STREET_HALF as STREET_HALF, pointInPolygon, seededRandom, townPointOf } from 'shared';
import { drawTimeOfDay } from '../worldMap/terrainArt.ts';
import { drawToken, flushNameplates } from '../canvas/drawToken.ts';
import { toScreen, toWorld, type Camera } from '../worldMap/useMapCamera.ts';
import { drawBoardMarker } from './boardMarker.ts';
import { drawPoiMarkers } from './poiMarker.ts';
import { drawStreetLabels } from './streetLabels.ts';
import { RED_ROOF_ODDS, brighter, townColour, townPalette } from './palette.ts';
import { drawTownMarks, townMarks, type Mark } from './townMarks.ts';

// Hand-inked town map in the style of a printed adventure map: a mottled wash, sandy streets,
// hip-roofed houses with heavy outlines and chimneys, the places the party has found a shade brighter.
// Colours come from the land of the town's hex (palette.ts). World units are the layout's metres
// (api townMap.ts); streets are drawn at the same half-widths the layout kept buildings clear of.

/** Dev Tools' story-event areas (DevEventsPanel), by town slug — tinted over the grid while set. */
let eventAreaCells: Record<string, TownCell[]> = {};
export function setEventAreaCells(cells: Record<string, TownCell[]>): void { eventAreaCells = cells; }
export const eventAreaCellsShown = () => Object.keys(eventAreaCells).length > 0;

export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 60;
/** A hex this many pixels across or more shows the grid; a drag's drop hex lights from further out. */
const GRID_MIN_PX = 14, HOVER_MIN_PX = 6;

const INK = '#2b2520';
/** A street figure's ring: no group colour, plain parchment brown. */
const FIGURE_RING = '#8a7a63';
const WALL_STONE = '#a7a596';
/** How far a found place's roof is lifted toward white — enough to spot, not enough to break the picture. */
const FOUND_ROOF = 0.22;
const BRIDGE_DECK = '#a88a62';
/** Snow lying on a roof, over its own colour. */
const ROOF_SNOW = 'rgba(244, 247, 250, 0.6)';
/** Light falls from the top left: a roof facet facing it is lit, one facing away is shaded. */
const LIGHT = { x: -0.6, y: -0.8 };
/** Detail by zoom (pixels per metre): below ROOF_SHADING_Z a roof is a flat outlined block; board
 * lines on the slopes only from ROOF_BOARDS_Z; shadows and street spill only from SOFT_DETAIL_Z. */
const ROOF_SHADING_Z = 2;
const ROOF_BOARDS_Z = 8;
/** House shadows and the sandy spill either side of a street. */
const SOFT_DETAIL_Z = 3;
const LABEL_HALO = '#e9ead3';
const LABEL_FONT = "italic 700 19px 'Crimson Pro', Georgia, serif";
const COMPASS_FONT = "11px 'Cinzel', serif";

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

/** Metres either side of the centre the town picture covers — wide enough for the roads out. */
const townHalf = (town: PlayerTownMap) => Math.max(town.radius * 2.5, town.radius + 420);

/** Every road out, street and lane, with its half-width. */
const townLines = (town: PlayerTownMap): Array<[TownPoint[], number]> => [
  ...town.gates.map(g => [roadOut(g), STREET_HALF] as [TownPoint[], number]),
  ...town.streets.map(l => [l, STREET_HALF] as [TownPoint[], number]),
  ...town.lanes.map(l => [l, LANE_HALF] as [TownPoint[], number]),
];

/** Where a road or street runs over water (a river, in practice): one span per crossing, from bank
 * to bank, a little past each. */
function bridgesOf(town: PlayerTownMap, lines: Array<[TownPoint[], number]>): Array<{ a: TownPoint; b: TownPoint; half: number }> {
  const wet = (p: TownPoint) => town.water.some(w => pointInPolygon(p, w));
  const spans: Array<{ a: TownPoint; b: TownPoint; half: number }> = [];
  for (const [line, half] of lines) {
    let from: TownPoint | null = null, last: TownPoint | null = null;
    for (let k = 1; k < line.length; k++) {
      const p = line[k - 1]!, q = line[k]!, steps = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 1.5);
      for (let i = 0; i <= steps; i++) {
        const at = { x: p.x + (q.x - p.x) * i / steps, y: p.y + (q.y - p.y) * i / steps };
        if (wet(at)) { from ??= last ?? at; last = at; continue; }
        if (from) spans.push({ a: from, b: at, half });
        from = null;
        last = at;
      }
    }
    if (from && last) spans.push({ a: from, b: last, half });
  }
  return spans;
}

interface Decor {
  blotches: Array<{ x: number; y: number; r: number; light: boolean }>;
  /** Per building, by index: roof colour, and a chimney's spot on the roof (or none). */
  roofs: Array<{ colour: string; chimney: TownPoint | null }>;
  lines: Array<[TownPoint[], number]>;
  bridges: Array<{ a: TownPoint; b: TownPoint; half: number }>;
  marks: Mark[];
}

/** Everything decorative, seeded by the town — worked out once, so it never shimmers between redraws. */
const decorCache = new Map<string, { key: string; decor: Decor }>();
function decor(town: PlayerTownMap, tone: GenreTone): Decor {
  // Keyed on the building count too: a building added once the town is full needs a roof of its own — and on the GM's
  // redraws (rev). One per town, so a town being drawn doesn't pile up a decor per edit.
  const key = `${town.terrain}:${!!town.snowy}:${tone}:${town.buildings.length}:${town.rev ?? 0}`;
  const hit = decorCache.get(town.slug);
  if (hit?.key === key) return hit.decor;
  const rand = seededRandom(`paper:${town.slug}`);
  const R = town.radius;
  const spread = () => ({ x: (rand() - 0.5) * R * 5, y: (rand() - 0.5) * R * 5 });
  const blotches = Array.from({ length: 200 }, () => ({ ...spread(), r: 10 + rand() * 60, light: rand() < 0.5 }));

  const pal = townPalette(town.snowy ? 'snow' : town.terrain, tone);
  // One draw picks the roof: its low end is red tile, the rest the land's usual roofs.
  const redOdds = pal.red.length ? RED_ROOF_ODDS : 0;
  const roofs = town.buildings.map(b => ({
    colour: ((r: number) => r < redOdds
      ? pal.red[Math.floor((r / redOdds) * pal.red.length)]!
      : pal.roofs[Math.floor(((r - redOdds) / (1 - redOdds)) * pal.roofs.length)]!)(rand()),
    chimney: rand() < 0.6 ? { x: (rand() - 0.5) * b.w * 0.6, y: (rand() - 0.5) * b.h * 0.6 } : null,
  }));
  const lines = townLines(town);
  const out = { blotches, roofs, lines, bridges: bridgesOf(town, lines), marks: townMarks(town, townHalf(town), lines) };
  decorCache.set(town.slug, { key, decor: out });
  return out;
}

/** A hip roof on a `w`×`h` building already translated and rotated (by `angle`) into place: four
 * facets shaded by the light, the ridge and hips inked, board lines along the slopes up close. */
function hipRoof(ctx: CanvasRenderingContext2D, w: number, h: number, angle: number, colour: string, z: number, snowy: boolean): void {
  ctx.save();
  // Work with the long side along x.
  if (h > w) { ctx.rotate(Math.PI / 2); angle += Math.PI / 2; [w, h] = [h, w]; }
  const hw = w / 2, hh = h / 2, ridge = hw - hh;
  ctx.fillStyle = colour;
  ctx.fillRect(-hw, -hh, w, h);
  if (snowy) { ctx.fillStyle = ROOF_SNOW; ctx.fillRect(-hw, -hh, w, h); }
  ctx.strokeStyle = INK;
  if (z < ROOF_SHADING_Z) {
    ctx.lineWidth = 0.7;
    ctx.strokeRect(-hw, -hh, w, h);
    ctx.restore();
    return;
  }
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const facets: Array<[number[][], TownPoint]> = [
    [[[-hw, -hh], [hw, -hh], [ridge, 0], [-ridge, 0]], { x: 0, y: -1 }],
    [[[-hw, hh], [hw, hh], [ridge, 0], [-ridge, 0]], { x: 0, y: 1 }],
    [[[-hw, -hh], [-ridge, 0], [-hw, hh]], { x: -1, y: 0 }],
    [[[hw, -hh], [ridge, 0], [hw, hh]], { x: 1, y: 0 }],
  ];
  for (const [pts, n] of facets) {
    const lit = (n.x * cos - n.y * sin) * LIGHT.x + (n.x * sin + n.y * cos) * LIGHT.y;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x!, y!) : ctx.moveTo(x!, y!)));
    ctx.closePath();
    ctx.fillStyle = lit > 0 ? `rgba(255, 255, 255, ${0.2 * lit})` : `rgba(0, 0, 0, ${-0.25 * lit})`;
    ctx.fill();
  }
  if (z >= ROOF_BOARDS_Z) {
    // Boards along each long slope: at d from the ridge a slope runs ±(ridge + d).
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    for (let d = 0.8; d < hh - 0.3; d += 0.8) for (const s of [-1, 1]) { ctx.moveTo(-ridge - d, s * d); ctx.lineTo(ridge + d, s * d); }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.lineWidth = 0.3;
  ctx.beginPath();
  ctx.moveTo(-hw, -hh); ctx.lineTo(-ridge, 0); ctx.lineTo(-hw, hh);
  ctx.moveTo(hw, -hh); ctx.lineTo(ridge, 0); ctx.lineTo(hw, hh);
  ctx.moveTo(-ridge, 0); ctx.lineTo(ridge, 0);
  ctx.stroke();
  ctx.lineWidth = 0.7;
  ctx.strokeRect(-hw, -hh, w, h);
  ctx.restore();
}

export interface DrawTownInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  cam: Camera;
  town: PlayerTownMap;
  /** The building the group is at (its label goes first). */
  hub: string | null;
  /** The movement grid (shared townGrid.ts) — faint hexes once zoomed in close enough to walk. */
  grid: TownGrid;
  /** Draw the grid's faint hexes once zoomed in close enough (default). Off for a look-only town (the World overlay). */
  showGrid?: boolean | undefined;
  /** Buildings (indices into `town.buildings`) whose roofs are lit gold — the one hovered, the one picked. */
  goldRoofs?: number[] | undefined;
  /** The street or lane (a `town.ways` index) under the pointer — its name glows. */
  litWay?: number | undefined;
  /** The missive board's icon is hovered — it glows like a street name. */
  litBoard?: boolean | undefined;
  /** My token mid-drag: the hex it left (lit blue — gold vanishes on the parchment), the pointer (`at`, a dashed line runs to it), the hex it would drop
   * on (lit pale; a house's door over a house) and the walk there in feet (null with no way there). */
  drag?: { from: TownCell; at: TownPoint; to: TownCell | null; ft: number | null } | null | undefined;
  /** Every character's token where it's drawn this frame (mid-walk too), ringed in its group's colour. */
  tokens: Array<{ name: string; at: TownPoint; colour: string; img?: HTMLImageElement | undefined }>;
  /** People in the streets (TownState.figures): a token each, like a player's, with a plain ring; the hovered one's
   * name shows. */
  figures?: Array<{ name: string; at: TownPoint; img?: HTMLImageElement | undefined; /** Hidden from players: the GM's map only. */ faded?: boolean | undefined }> | undefined;
  litFigure?: number | undefined;
  tone?: GenreTone | undefined;
  hour?: number | undefined;
}

interface View { x0: number; x1: number; y0: number; y1: number }

/** The ground, water, streets, houses and wall, in world space on a ctx already transformed
 * there — only what falls inside `view`. */
function paintStatic(ctx: CanvasRenderingContext2D, town: PlayerTownMap, art: Decor, z: number, view: View, tone: GenreTone): void {
  const pal = townPalette(town.snowy ? 'snow' : town.terrain, tone);
  const seen = (p: TownPoint, r: number) => p.x + r > view.x0 && p.x - r < view.x1 && p.y + r > view.y0 && p.y - r < view.y1;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Ground: mottled wash, then a trodden sandy heart.
  ctx.globalAlpha = 0.3;
  for (const light of [true, false]) {
    ctx.beginPath();
    for (const b of art.blotches) if (b.light === light && seen(b, b.r)) { ctx.moveTo(b.x + b.r, b.y); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); }
    ctx.fillStyle = light ? pal.groundLight : pal.groundDark;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const heart = ctx.createRadialGradient(0, 0, 0, 0, 0, town.radius);
  heart.addColorStop(0, `${pal.sand}8c`); // ~55% alpha
  heart.addColorStop(1, `${pal.sand}00`);
  ctx.fillStyle = heart;
  ctx.fillRect(-town.radius, -town.radius, town.radius * 2, town.radius * 2);
  drawTownMarks(ctx, town, art.marks, view, tone);

  // Water: wash, then an inked shore with a fainter echo line inside it.
  for (const poly of town.water) {
    tracePath(ctx, poly, true);
    ctx.fillStyle = pal.water;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.2;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Streets: a soft sandy spill (up close), then the road surface.
  const { lines } = art;
  // One path per width, of just the on-screen segments.
  const onScreen = (half: number) => {
    ctx.beginPath();
    for (const [l, h] of lines) if (h === half) for (let k = 1; k < l.length; k++) {
      const a = l[k - 1]!, b = l[k]!, m = half + 4;
      if (Math.max(a.x, b.x) + m < view.x0 || Math.min(a.x, b.x) - m > view.x1 || Math.max(a.y, b.y) + m < view.y0 || Math.min(a.y, b.y) - m > view.y1) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
  };
  const pass = (extra: number) => { for (const half of [STREET_HALF, LANE_HALF]) { onScreen(half); ctx.lineWidth = half * 2 + extra; ctx.stroke(); } };
  ctx.strokeStyle = pal.sand;
  if (z >= SOFT_DETAIL_Z) {
    ctx.globalAlpha = 0.5;
    pass(7);
    ctx.globalAlpha = 1;
  }
  pass(0);

  // Bridges: a plank deck where a road crosses the water, railings inked either side.
  for (const { a, b, half } of art.bridges) {
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / l, uy = (b.y - a.y) / l, w = half + 1;
    ctx.beginPath();
    ctx.moveTo(a.x - ux * 2, a.y - uy * 2);
    ctx.lineTo(b.x + ux * 2, b.y + uy * 2);
    ctx.strokeStyle = townColour(BRIDGE_DECK, tone);
    ctx.lineCap = 'butt';
    ctx.lineWidth = w * 2;
    ctx.stroke();
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const side of [1, -1]) { ctx.moveTo(a.x - ux * 2 - uy * w * side, a.y - uy * 2 + ux * w * side); ctx.lineTo(b.x + ux * 2 - uy * w * side, b.y + uy * 2 + ux * w * side); }
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }

  // Buildings: a soft shadow down-right (up close), the roof, a chimney. Found places a shade brighter.
  town.buildings.forEach((b, i) => {
    // A point of interest has no roof: its marker is drawn in screen space (poiMarker.ts), or nothing while unknown.
    if (b.poi || !seen(b, Math.max(b.w, b.h))) return;
    const look = art.roofs[i]!;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.a);
    if (z >= SOFT_DETAIL_Z) {
      ctx.fillStyle = 'rgba(25, 30, 20, 0.4)';
      ctx.fillRect(-b.w / 2 + 1.2, -b.h / 2 + 1.2, b.w, b.h);
    }
    hipRoof(ctx, b.w, b.h, b.a, b.place ? brighter(look.colour, FOUND_ROOF) : look.colour, z, !!town.snowy);
    if (look.chimney && z >= ROOF_SHADING_Z) {
      const c = look.chimney;
      ctx.fillStyle = '#d7d0bf';
      ctx.fillRect(c.x - 0.6, c.y - 0.6, 1.2, 1.2);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.35;
      ctx.strokeRect(c.x - 0.6, c.y - 0.6, 1.2, 1.2);
    }
    ctx.restore();
  });

  // Wall, with a tower every few bends (and at each end on the shore) and a gatehouse wherever a
  // street goes through.
  if (town.walls?.length) {
    ctx.strokeStyle = INK;
    ctx.fillStyle = townColour(WALL_STONE, tone);
    for (const run of town.walls) {
      tracePath(ctx, run, false);
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = townColour(WALL_STONE, tone);
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.strokeStyle = INK;
      for (const [i, p] of run.entries()) {
        if (i % 3 && i !== run.length - 1) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    for (const p of wallCrossings(town.walls, [...town.gates.map(roadOut), ...town.streets])) {
      ctx.fillRect(p.x - 7, p.y - 7, 14, 14);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(p.x - 7, p.y - 7, 14, 14);
    }
  }
}

/** Largest side of the cached town picture, in pixels. */
const LAYER_PX = 4096;

/** The whole town painted once into an offscreen canvas, `scale` pixels per metre, `half` metres
 * either side of the centre — wide enough for the roads out. One town at a time.
 * ponytail: one fixed resolution; past it the live paint takes over, add a second, sharper
 * picture if zoomed-in panning on big cities is still slow. */
let layerCache: { slug: string; canvas: HTMLCanvasElement; scale: number; half: number } | null = null;
function staticLayer(town: PlayerTownMap, art: Decor, tone: GenreTone) {
  // A place found (or a building added) repaints it.
  const key = `${town.slug}:${town.terrain}:${!!town.snowy}:${tone}:${town.buildings.length}:${town.buildings.filter(b => b.place).length}:${town.rev ?? 0}`;
  if (layerCache?.slug === key) return layerCache;
  const half = townHalf(town);
  const scale = LAYER_PX / (half * 2);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = LAYER_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = townPalette(town.snowy ? 'snow' : town.terrain, tone).ground;
  ctx.fillRect(0, 0, LAYER_PX, LAYER_PX);
  ctx.setTransform(scale, 0, 0, scale, LAYER_PX / 2, LAYER_PX / 2);
  // Painted as if zoomed right out: no roof detail, so none shows while the picture's in use.
  paintStatic(ctx, town, art, 0, { x0: -half, x1: half, y0: -half, y1: half }, tone);
  layerCache = { slug: key, canvas, scale, half };
  return layerCache;
}

/** Where things landed on screen this frame (CSS pixels), for hit-testing the pointer: each token's circle, and each
 * place name's box with the building it names. */
export interface TownDrawn {
  tokens: Record<string, { x: number; y: number; r: number }>;
  labels: Array<{ building: number; x0: number; x1: number; y0: number; y1: number }>;
  /** Street and lane names as drawn — `way` is a `town.ways` index. */
  streets: Array<{ way: number; x0: number; x1: number; y0: number; y1: number }>;
  /** The missive board's icon as drawn, null when not in view. */
  board: { x0: number; x1: number; y0: number; y1: number } | null;
  /** Points of interest's markers as drawn, each with its building. */
  marks: Array<{ building: number; x0: number; x1: number; y0: number; y1: number }>;
  /** People in the streets as drawn, in TownState.figures order. */
  figures: Array<{ x: number; y: number; r: number }>;
}

/** Draws the town. */
export function drawTownMap({ ctx, width, height, dpr, cam, town, hub, grid, showGrid = true, goldRoofs = [], litWay = -1, litBoard = false, drag, tokens, figures = [], litFigure = -1, tone = 'standard', hour }: DrawTownInput): TownDrawn {
  const art = decor(town, tone);
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = townPalette(town.snowy ? 'snow' : town.terrain, tone).ground;
  ctx.fillRect(0, 0, width, height);

  // World space from here: 1 unit = 1 metre.
  const z = cam.zoom;
  ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (width / 2 - cam.x * z), dpr * (height / 2 - cam.y * z));
  const x0 = cam.x - width / 2 / z, x1 = cam.x + width / 2 / z, y0 = cam.y - height / 2 / z, y1 = cam.y + height / 2 / z;

  // Everything that never moves: one detail-free picture of the whole town while zoomed out (and
  // it's still sharp), painted live — just what's on screen, with roof detail — when zoomed in.
  const layer = staticLayer(town, art, tone);
  if (layer && z < ROOF_SHADING_Z && z * dpr <= layer.scale) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(layer.canvas, -layer.half, -layer.half, layer.half * 2, layer.half * 2);
  } else paintStatic(ctx, town, art, z, { x0, x1, y0, y1 }, tone);
  for (const i of goldRoofs) {
    const b = town.buildings[i];
    if (!b || b.poi) continue;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.a);
    ctx.fillStyle = 'rgba(230, 170, 40, 0.6)';
    ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    ctx.strokeStyle = 'rgba(150, 95, 10, 0.95)';
    ctx.lineWidth = 2 / z;
    ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    ctx.restore();
  }


  // Screen space from here: labels stay a readable size at any zoom.
  ctx.restore();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (hour !== undefined) drawTimeOfDay(ctx, width, height, hour);

  // Darkened edges, like an old print.
  const vignette = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.35, width / 2, height / 2, Math.hypot(width, height) / 2);
  vignette.addColorStop(0, 'rgba(40, 50, 35, 0)');
  vignette.addColorStop(1, 'rgba(40, 50, 35, 0.35)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);

  const compassLabel = (text: string, p: TownPoint, font: string, dy: number) => {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 4;
    ctx.strokeStyle = LABEL_HALO;
    ctx.strokeText(text, p.x, p.y + dy);
    ctx.fillStyle = INK;
    ctx.fillText(text, p.x, p.y + dy);
  };
  // A pale outline separates the lettering from roofs and dark ground without a background.
  // Buildings and roads share typography, outlines and placement; the party's building gets first pick.
  const taken: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];
  // Points of interest's markers first: their names, and street names, keep clear of them.
  const marks = drawPoiMarkers(ctx, town, cam, width, height, goldRoofs);
  taken.push(...marks);
  const labelHeight = 28, padding = 5, gap = 6;
  ctx.font = LABEL_FONT;
  const named = town.buildings.map((b, i) => ({ b, i })).filter(({ b }) => b.place).sort((x, y) => Number(y.b.place === hub) - Number(x.b.place === hub));
  const labelBoxes: TownDrawn['labels'] = [];
  const labels = [
    ...named.map(({ b, i }) => ({
      text: town.names[b.place!] ?? '',
      at: toScreen(cam, width, height, b),
      // A marker's label hangs off the marker, not the tiny spot under it.
      reach: b.poi ? 14 : Math.max(b.w, b.h) * z / 2,
      current: b.place === hub,
      building: i,
    })),
    ...town.gates.map(g => {
      const a = Math.atan2(g.y, g.x);
      return {
        text: `${g.toward[0]!.toUpperCase()}${g.toward.slice(1)} road`,
        at: toScreen(cam, width, height, { x: g.x + Math.cos(a) * 30, y: g.y + Math.sin(a) * 30 }),
        reach: 0,
        current: false,
        building: -1,
      };
    }),
  ];
  for (const { text, at, reach, current, building } of labels) {
    if (!text) continue;
    const half = ctx.measureText(text).width / 2 + padding;
    const box = (dy: number) => ({ x0: at.x - half, x1: at.x + half, y0: at.y + dy - labelHeight, y1: at.y + dy });
    const overlaps = (r: ReturnType<typeof box>) => taken.filter(t => r.x0 < t.x1 + gap && t.x0 < r.x1 + gap && r.y0 < t.y1 + gap && t.y0 < r.y1 + gap).length;
    const positions = Array.from({ length: 8 }, (_, i) => i % 2 === 0
      ? -reach - 8 - Math.floor(i / 2) * (labelHeight + gap)
      : reach + 8 + labelHeight + Math.floor(i / 2) * (labelHeight + gap));
    const dy = positions.find(d => overlaps(box(d)) === 0)
      ?? positions.reduce((best, d) => overlaps(box(d)) < overlaps(box(best)) ? d : best, positions[0]!);
    const bounds = box(dy);
    taken.push(bounds);
    if (building >= 0) labelBoxes.push({ building, ...bounds });
    // A name whose roof is lit (hovered or picked, by roof or by name) is inked gold with it.
    const lit = building >= 0 && goldRoofs.includes(building);
    // A fine leader keeps displaced labels clearly attached to their map location.
    ctx.beginPath();
    ctx.moveTo(at.x, at.y);
    ctx.lineTo(at.x, dy < 0 ? bounds.y1 : bounds.y0);
    ctx.strokeStyle = '#433b30';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = lit ? '#fff3c4' : current ? '#fff0cf' : '#f4ebd8';
    ctx.strokeText(text, at.x, bounds.y0 + labelHeight / 2);
    ctx.fillStyle = lit ? '#9a6408' : current ? '#513614' : '#241e18';
    ctx.fillText(text, at.x, bounds.y0 + labelHeight / 2);
  }
  // The missive board on its wall; street names keep clear of it.
  const board = drawBoardMarker(ctx, town, cam, width, height, litBoard);
  if (board) taken.push(board);
  // Street names after the places, so a place's label always wins the spot.
  const streetBoxes = drawStreetLabels(ctx, town, cam, width, height, taken, litWay);

  // The grid, once a hex is big enough to aim at: faint outlines over the open ground in view.
  const cellPx = TOWN_STEP_M * z;
  const view = { x0: toWorld(cam, width, height, 0, 0).x, y0: toWorld(cam, width, height, 0, 0).y, x1: toWorld(cam, width, height, width, height).x, y1: toWorld(cam, width, height, width, height).y };
  const rows = { from: Math.max(0, Math.floor((view.y0 - grid.minY) / (TOWN_HEX_M * 1.5)) - 1), to: Math.min(grid.cells.length - 1, Math.ceil((view.y1 - grid.minY) / (TOWN_HEX_M * 1.5)) + 1) };
  const cols = { from: Math.max(0, Math.floor((view.x0 - grid.minX) / TOWN_STEP_M) - 1), to: Math.min((grid.cells[0]?.length ?? 1) - 1, Math.ceil((view.x1 - grid.minX) / TOWN_STEP_M) + 1) };
  const corner = [0, 1, 2, 3, 4, 5].map(k => { const a = (Math.PI / 3) * k - Math.PI / 6; return { x: Math.cos(a) * TOWN_HEX_M * z, y: Math.sin(a) * TOWN_HEX_M * z }; });
  if (showGrid && cellPx >= GRID_MIN_PX) {
    ctx.strokeStyle = 'rgba(36, 30, 24, 0.13)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gy = rows.from; gy <= rows.to; gy++) for (let gx = cols.from; gx <= cols.to; gx++) {
      if (grid.cells[gy]![gx] !== 1) continue;
      const at = toScreen(cam, width, height, townPointOf(grid, { gx, gy }));
      ctx.moveTo(at.x + corner[0]!.x, at.y + corner[0]!.y);
      for (let k = 1; k < 6; k++) ctx.lineTo(at.x + corner[k]!.x, at.y + corner[k]!.y);
      ctx.closePath();
    }
    ctx.stroke();
  }

  const hex = (cell: TownCell, fill: string, stroke: string) => {
    const at = toScreen(cam, width, height, townPointOf(grid, cell));
    ctx.beginPath();
    ctx.moveTo(at.x + corner[0]!.x, at.y + corner[0]!.y);
    for (let k = 1; k < 6; k++) ctx.lineTo(at.x + corner[k]!.x, at.y + corner[k]!.y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  };
  for (const cell of eventAreaCells[town.slug] ?? []) hex(cell, 'rgba(150, 60, 200, 0.28)', 'rgba(110, 30, 160, 0.7)');
  if (drag && cellPx >= HOVER_MIN_PX) {
    hex(drag.from, 'rgba(40, 110, 220, 0.35)', 'rgba(25, 75, 170, 0.95)');
    if (drag.to && (drag.to.gx !== drag.from.gx || drag.to.gy !== drag.from.gy)) hex(drag.to, 'rgba(255, 255, 255, 0.5)', 'rgba(25, 75, 170, 0.95)');
  }

  // Tokens: sharing a cell, they stand in a row across it.
  // A token fills most of its hex at any zoom, never smaller than a dot you can grab.
  const r = Math.max(8, cellPx * 0.4);
  // People in the streets first, under the party: a plain ring, their face if they have one, a name on hover.
  const figureBoxes: TownDrawn['figures'] = [];
  figures.forEach((f, i) => {
    const at = toScreen(cam, width, height, f.at);
    if (!f.faded) {
      ctx.beginPath();
      ctx.arc(at.x, at.y, r + 2, 0, Math.PI * 2);
      ctx.fillStyle = FIGURE_RING;
      ctx.fill();
    }
    drawToken(ctx, at.x, at.y, (f.name[0] ?? '?').toUpperCase(), f.name, FIGURE_RING, r, i === litFigure, 1, f.img, undefined, f.faded ? { opacity: 0.45 } : undefined);
    figureBoxes.push({ x: at.x, y: at.y, r: r + 2 });
  });
  flushNameplates(ctx);
  const byCell = new Map<string, DrawTownInput['tokens']>();
  for (const t of tokens) {
    const key = `${Math.round(t.at.x)},${Math.round(t.at.y)}`;
    byCell.set(key, [...(byCell.get(key) ?? []), t]);
  }
  const drawn: Record<string, { x: number; y: number; r: number }> = {};
  for (const row of byCell.values()) row.forEach((t, i) => {
    const at = toScreen(cam, width, height, t.at);
    const x = at.x + (i - (row.length - 1) / 2) * r * 1.6;
    drawn[t.name] = { x, y: at.y, r: r + 2 };
    ctx.beginPath();
    ctx.arc(x, at.y, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = t.colour;
    ctx.fill();
    drawToken(ctx, x, at.y, (t.name[0] ?? '?').toUpperCase(), t.name, t.colour, r, false, 1, t.img);
  });

  // Drag line: from the hex it left to the pointer, the walk's feet at its midpoint — a dungeon drag's line, in blue.
  if (drag?.ft) {
    const o = toScreen(cam, width, height, townPointOf(grid, drag.from)), c = toScreen(cam, width, height, drag.at);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    ctx.lineTo(c.x, c.y);
    ctx.strokeStyle = 'rgba(25, 75, 170, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    const mx = (o.x + c.x) / 2, my = (o.y + c.y) / 2, label = `${drag.ft}ft`;
    ctx.font = 'bold 12px monospace';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(14, 12, 20, 0.75)';
    ctx.beginPath();
    ctx.roundRect(mx - tw / 2 - 5, my - 9, tw + 10, 18, 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(150, 195, 255, 1)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, mx, my);
    ctx.restore();
  }

  // Compass rose, top right.
  const cx = width - 44, cy = 44;
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy - 22); ctx.lineTo(cx + 5, cy); ctx.lineTo(cx, cy + 22); ctx.lineTo(cx - 5, cy); ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy - 22); ctx.lineTo(cx + 5, cy); ctx.lineTo(cx - 5, cy); ctx.closePath(); ctx.fill();
  compassLabel('N', { x: cx, y: cy - 24 }, COMPASS_FONT, 0);
  return { tokens: drawn, labels: labelBoxes, streets: streetBoxes, board, marks, figures: figureBoxes };
}
