// Town maps: a settlement laid out like a tube map, then built out. Each hub (a place players can be
// at) is a stop, pushed into rings by importance — the seat of power and the temple in the middle,
// docks on the water, barracks and stables at the edge — denser in the centre. Hubs are spread
// apart, then joined by their relative neighbourhood graph (two stops are linked unless a third
// is nearer to both), which never has crossing lines. Those lines become the main streets; lanes
// branch off them and buildings pack along both, far more than there are places, so places added
// in play move into empty buildings instead of reshaping the town. Pure and seeded — the caller
// saves the result whole (see townMapFor) so it never changes under the players.
import type { GroupColor, PoiMark, PlayerTownMap, TownBuilding, TownGate, TownMap, TownPoint, TownTier, WaterHint, WorldMapState } from 'shared';
import { TOWN_LANE_HALF as LANE_HALF, TOWN_STREET_HALF as STREET_HALF, hexKey, hexNeighbours, hexToPixel, isVisibleLocation, pointInPolygon, seededRandom, segmentDistance, type Hex } from 'shared';
import { nameTown, numberBuilding } from './townAddresses.ts';
import { compassHeading, terrainFor } from './worldMap.ts';

export interface TownInput {
  slug: string;
  name: string;
  tier: TownTier;
  seed: string;
  water?: WaterHint | undefined;
  /** `poi`: a point of interest (pointOfInterest.ts) — a small spot by its stop instead of a building. */
  hubs: Array<{ slug: string; kind?: string | undefined; poi?: PoiMark | undefined }>;
  /** Where roads leave town: a compass heading and its angle (radians, 0 = east, +y south). */
  gates: Array<{ toward: string; angle: number }>;
  /** River size on each edge of the town's world hex, in hexNeighbours order (0 none, else 1–3). */
  rivers?: number[] | undefined;
}

const RADIUS: Record<TownTier, number> = { town: 170, city: 260, capital: 360 };
const LANES: Record<TownTier, number> = { town: 30, city: 60, capital: 100 };
const CORE = /manor|keep|castle|palace|hall|guild|temple|cathedral|church|chapel|shrine|square|market|plaza|court|council|seat|exchange|bank/i;
const EDGE = /barrack|stable|farm|mill|dock|wharf|harbou?r|pier|warehouse|tannery|grave|cemetery|crypt|gate|camp|yard|kennel|slaughter|fort|garrison/i;
const WATERSIDE = /dock|wharf|harbou?r|pier|port|quay|fish|ferry|boat/i;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** A point of interest's spot, metres square — under one grid hex, so it's a door of its own (shared/townGrid.ts). */
export const POI_SIZE = 2.4;

type Rect = { x: number; y: number; w: number; h: number; a: number };
const dist = (a: TownPoint, b: TownPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const len = (p: TownPoint) => Math.hypot(p.x, p.y);
const polar = (r: number, a: number): TownPoint => ({ x: r * Math.cos(a), y: r * Math.sin(a) });
const r1 = (n: number) => Math.round(n * 10) / 10;
const rounded = (p: TownPoint): TownPoint => ({ x: r1(p.x), y: r1(p.y) });

// ── Geometry ─────────────────────────────────────────────────────────────────

function corners(r: Rect): TownPoint[] {
  const c = Math.cos(r.a), s = Math.sin(r.a), hw = r.w / 2, hh = r.h / 2;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => ({ x: r.x + u! * c - v! * s, y: r.y + u! * s + v! * c }));
}

/** Separating-axis test for two rotated rectangles. */
function rectsOverlap(a: Rect, b: Rect): boolean {
  const ca = corners(a), cb = corners(b);
  for (const ang of [a.a, a.a + Math.PI / 2, b.a, b.a + Math.PI / 2]) {
    const ax = Math.cos(ang), ay = Math.sin(ang);
    const pa = ca.map(p => p.x * ax + p.y * ay), pb = cb.map(p => p.x * ax + p.y * ay);
    if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
  }
  return true;
}

/** A street segment as a rectangle `half` wide either side. */
const segmentRect = (p: TownPoint, q: TownPoint, half: number): Rect =>
  ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, w: dist(p, q) + half, h: half * 2, a: Math.atan2(q.y - p.y, q.x - p.x) });

/** Whether segments pq and rs properly cross (touching at an end doesn't count). */
export function segmentsCross(p: TownPoint, q: TownPoint, r: TownPoint, s: TownPoint): boolean {
  const o = (a: TownPoint, b: TownPoint, c: TownPoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = o(r, s, p), d2 = o(r, s, q), d3 = o(p, q, r), d4 = o(p, q, s);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Rectangles bucketed on a coarse grid, so packing hundreds of buildings stays cheap. */
class Obstacles {
  private cells = new Map<string, Rect[]>();
  private keys(r: Rect): string[] {
    const reach = (r.w + r.h) / 2, out: string[] = [];
    for (let gx = Math.floor((r.x - reach) / 32); gx <= Math.floor((r.x + reach) / 32); gx++)
      for (let gy = Math.floor((r.y - reach) / 32); gy <= Math.floor((r.y + reach) / 32); gy++) out.push(`${gx},${gy}`);
    return out;
  }
  add(r: Rect): void { for (const k of this.keys(r)) (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(r); }
  hits(r: Rect): boolean { return this.keys(r).some(k => this.cells.get(k)?.some(o => rectsOverlap(o, r))); }
}

// ── Water ────────────────────────────────────────────────────────────────────

function waterPolygons(water: WaterHint | undefined, radius: number, towards: number, rand: () => number): TownPoint[][] {
  // The river is the real one from the world map (riverPolygons), not this hint.
  if (!water || water === 'river') return [];
  const ph1 = rand() * 6.3, ph2 = rand() * 6.3;
  const wobble = (u: number) => Math.sin(u / radius * 3 + ph1) * radius * 0.05 + Math.sin(u / radius * 7 + ph2) * radius * 0.025;
  const c = Math.cos(towards), s = Math.sin(towards);
  const local = (u: number, v: number): TownPoint => ({ x: c * v - s * u, y: s * v + c * u });
  if (water === 'coast') {
    const shore = radius * 0.55, far = radius * 3;
    const line = Array.from({ length: 41 }, (_, i) => { const u = -far + (2 * far * i) / 40; return local(u, shore + wobble(u)); });
    return [[...line, local(far, far), local(-far, far)].map(rounded)];
  }
  const centre = local(0, radius * 0.9), lakeR = radius * 0.35;
  return [Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2;
    return rounded({ x: centre.x + Math.cos(a) * lakeR * (1 + wobble(a * radius) / radius), y: centre.y + Math.sin(a) * lakeR * (1 + wobble(a * radius) / radius) });
  })];
}

/** A river's width in metres, by its world-map size. */
const RIVER_WIDTH = [0, 10, 24, 40];
// Edge i of a hex faces neighbour i (hexNeighbours order), which lies at -60°·i (+y south); the
// corner between edges i and i+1 is at -60°·i - 30°.
const cornerAngle = (i: number) => -(i * 60 + 30) * Math.PI / 180;

/** The gate facing the final approach hex, with the first road as a legacy fallback. */
export function townEntrance(town: Pick<TownMap, 'slug' | 'gates'>, map: Pick<WorldMapState, 'locations' | 'marches'>, track: GroupColor): TownPoint | null {
  const here = map.locations[town.slug]?.hex;
  const march = map.marches?.[track];
  let gate = town.gates[0];
  const last = march?.walked.at(-1);
  if (here && march && last && hexKey(last) === hexKey(here)) {
    const previous = march.walked.at(-2) ?? march.from;
    const angle = heading(here, previous).angle;
    const difference = (p: TownPoint) => {
      const delta = Math.atan2(p.y, p.x) - angle;
      return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
    };
    gate = town.gates.reduce<typeof gate>((best, candidate) =>
      !best || difference(candidate) < difference(best) ? candidate : best, gate);
  }
  return gate ? { x: gate.x, y: gate.y } : null;
}

/** The world-map river along the town hex's edges, drawn the same way round the town: each edge a
 * line 0.8 of the radius out on its side, touching edges joined at their shared corner, and each
 * open end running straight on out off the map — as it does in the world, between the two hexes
 * beyond that corner. Wobbled, then thickened into a band per its size. Also the angle of its middle,
 * where the docks go. */
function riverPolygons(rivers: number[] | undefined, radius: number, seed: string): { polys: TownPoint[][]; towards: number | null } {
  const on = (i: number) => (rivers?.[((i % 6) + 6) % 6] ?? 0) > 0;
  if (!rivers || ![0, 1, 2, 3, 4, 5].some(on)) return { polys: [], towards: null };
  // ponytail: a river on all six edges would ring the town — drawn open at its smallest edge instead.
  const skip = [0, 1, 2, 3, 4, 5].every(on) ? rivers.indexOf(Math.min(...rivers)) : -1;
  const wet = (i: number) => on(i) && ((i % 6) + 6) % 6 !== skip;
  const rand = seededRandom(`${seed}:river`), ph1 = rand() * 6.3, ph2 = rand() * 6.3;
  const corner = (i: number) => polar(radius * 0.8 / Math.cos(Math.PI / 6), cornerAngle(i));
  const far = radius * 3 + 450;
  const polys: TownPoint[][] = [];
  let towards: number | null = null;
  // Each run of touching river edges, from the edge that starts one.
  for (let i = 0; i < 6; i++) {
    if (!wet(i) || wet(i - 1)) continue;
    const edges: number[] = [];
    for (let j = i; wet(j) && edges.length < 6; j++) edges.push(j);
    const start = corner(i - 1), end = corner(edges.at(-1)!);
    const line = [polar(far, cornerAngle(i - 1)), start, ...edges.map(corner), polar(far, cornerAngle(edges.at(-1)!))];
    const size = Math.max(...edges.map(e => rivers[e % 6]!));
    if (towards === null) towards = Math.atan2((start.y + end.y) / 2, (start.x + end.x) / 2);
    // Every few metres along it, pushed sideways by the same wobble the coast has.
    const pts: Array<TownPoint & { n: TownPoint }> = [];
    let u = 0;
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1]!, b = line[k]!, l = dist(a, b), n = { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
      for (let t = 0; t < l; t += 8, u += 8) {
        const w = Math.sin(u / radius * 3 + ph1) * radius * 0.04 + Math.sin(u / radius * 7 + ph2) * radius * 0.02;
        pts.push({ x: a.x + (b.x - a.x) * t / l + n.x * w, y: a.y + (b.y - a.y) * t / l + n.y * w, n });
      }
    }
    pts.push({ ...line.at(-1)!, n: pts.at(-1)!.n });
    const half = RIVER_WIDTH[size]! / 2;
    polys.push([...pts.map(p => ({ x: p.x + p.n.x * half, y: p.y + p.n.y * half })), ...pts.reverse().map(p => ({ x: p.x - p.n.x * half, y: p.y - p.n.y * half }))].map(rounded));
  }
  return { polys, towards };
}

// ── Layout ───────────────────────────────────────────────────────────────────

/** Ring by importance: 0 the heart of town, 1 anywhere, 2 the outskirts. */
const ringOf = (kind = '') => (CORE.test(kind) ? 0 : EDGE.test(kind) ? 2 : 1);

/** Relative neighbourhood graph over `pts`: i–j linked unless some k is nearer to both. Planar, and
 * always contains the minimum spanning tree, so everything is connected. ponytail: O(n³), fine for
 * the ~20 stops a town has. */
function neighbourhoodGraph(pts: TownPoint[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const d = dist(pts[i]!, pts[j]!);
    if (!pts.some((k, n) => n !== i && n !== j && Math.max(dist(k, pts[i]!), dist(k, pts[j]!)) < d)) out.push([i, j]);
  }
  return out;
}

/** A street between two stops: straight-ish, with a gentle wander that dies away at both ends. */
function wander(p: TownPoint, q: TownPoint, rand: () => number): TownPoint[] {
  const d = dist(p, q), n = Math.max(2, Math.round(d / 14)), amp = Math.min(4, d * 0.04) * (rand() * 2 - 1), ph = rand() * 3;
  const nx = -(q.y - p.y) / d, ny = (q.x - p.x) / d;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, off = amp * Math.sin(Math.PI * t) * Math.cos(ph + t * 4);
    return rounded({ x: p.x + (q.x - p.x) * t + nx * off, y: p.y + (q.y - p.y) * t + ny * off });
  });
}

/** A co-GM game's town before the GM draws it (docs/CO-GM.md, chunk 4b): the gates where the roads come in, on the
 * rim of a town of its tier, and nothing else. */
export function blankTown(input: Omit<TownInput, 'hubs' | 'water' | 'rivers'>): TownMap {
  const R = RADIUS[input.tier];
  const gates: TownGate[] = input.gates.map(g => ({ ...rounded(polar(R * 0.97, g.angle)), toward: g.toward }));
  return { slug: input.slug, name: input.name, tier: input.tier, seed: input.seed, radius: R, hubs: [], streets: [], lanes: [], buildings: [], water: [], gates };
}

export function layoutTown(input: TownInput): TownMap {
  const rand = seededRandom(input.seed);
  const R = RADIUS[input.tier];
  const river = riverPolygons(input.rivers, R, input.seed);
  const randomDir = rand() * Math.PI * 2;
  // The docks go on the sea or lake when there is one, else on the river.
  const waterDir = (input.water === 'coast' || input.water === 'lake') ? randomDir : river.towards ?? randomDir;
  const water = [...waterPolygons(input.water, R, waterDir, rand), ...river.polys];
  const wet = (p: TownPoint) => water.some(w => pointInPolygon(p, w));
  const dry = (p: TownPoint) => { let q = p; for (let i = 0; i < 40 && wet(q); i++) q = { x: q.x * 0.92, y: q.y * 0.92 }; return q; };

  // 1. Stops, in rings: most important first, the gap between rings widening outward.
  const hubR = R * 0.62;
  const order = input.hubs.map(h => ({ ...h, ring: ringOf(h.kind), tie: rand() })).sort((a, b) => a.ring - b.ring || a.tie - b.tie);
  const waterside = (kind = '') => water.length > 0 && WATERSIDE.test(kind);
  // How far out from the centre the land runs at an angle.
  const shore = (a: number) => { let r = 0; while (r < R && !wet(polar(r + 4, a))) r += 4; return r; };
  let docks = 0;
  const pinned = order.map(h => waterside(h.kind));
  const stops = order.map((h, i) => {
    if (pinned[i]) { const a = waterDir + (docks % 2 ? 1 : -1) * Math.ceil(docks++ / 2) * 0.3; return polar(shore(a) - 14, a); }
    if (i === 0 && h.ring === 0) return { x: 0, y: 0 };
    const t = order.length > 1 ? i / (order.length - 1) : 0;
    const r = hubR * (0.15 + 0.85 * t) * (0.9 + rand() * 0.2);
    return dry(polar(r, i * GOLDEN + rand() * 0.5));
  });

  // 2. Move stops until the lines between them make sense: push apart any two closer than their
  //    spacing (wider further out), keep them on land and in town.
  for (let iter = 0; iter < 120; iter++) {
    for (let i = 0; i < stops.length; i++) for (let j = i + 1; j < stops.length; j++) {
      const a = stops[i]!, b = stops[j]!, d = dist(a, b) || 0.01;
      const want = 36 + 0.2 * (len(a) + len(b)) / 2;
      if (d >= want) continue;
      // Docks stay on the quay; whoever they're crowding moves the whole way instead.
      if (pinned[i] && pinned[j]) continue;
      const push = (want - d) / (pinned[i] || pinned[j] ? 1 : 2), ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
      if (!pinned[i]) stops[i] = { x: a.x - ux * push, y: a.y - uy * push };
      if (!pinned[j]) stops[j] = { x: b.x + ux * push, y: b.y + uy * push };
    }
    for (let i = 0; i < stops.length; i++) {
      if (pinned[i]) continue;
      const p = stops[i]!, l = len(p);
      stops[i] = dry(l > R * 0.75 ? { x: p.x * R * 0.75 / l, y: p.y * R * 0.75 / l } : p);
    }
  }

  // 3. Gates on the rim where roads leave, then the lines: stops and gates joined by the
  //    neighbourhood graph — no gate-to-gate streets running round the outside.
  const gatePts: TownGate[] = input.gates
    .map(g => ({ ...rounded(polar(R * 0.97, g.angle)), toward: g.toward }))
    .filter(g => !wet(g));
  if (!gatePts.length) gatePts.push({ ...rounded(polar(R * 0.97, waterDir + Math.PI)), toward: 'the road' });
  const nodes: TownPoint[] = [...stops, ...gatePts];
  const isGate = (i: number) => i >= stops.length;
  const edges = neighbourhoodGraph(nodes).filter(([i, j]) => !(isGate(i) && isGate(j)));
  for (let g = stops.length; g < nodes.length; g++) {
    if (edges.some(e => e.includes(g)) || !stops.length) continue;
    const near = stops.map((s, i) => [dist(s, nodes[g]!), i] as const).sort((a, b) => a[0] - b[0])[0]![1];
    edges.push([near, g]);
  }
  const streets = edges.map(([i, j]) => wander(nodes[i]!, nodes[j]!, rand));

  // 4. Lanes branch off any street (lanes off lanes too), shorter and more of them towards the
  //    centre, never crossing another street or running into the water.
  const lanes: TownPoint[][] = [];
  const allLines = () => [...streets, ...lanes];
  // Clear of every other line by a building's depth, so no lane runs hard alongside a street.
  const crowds = (p: TownPoint, own: TownPoint[]) => allLines().some(line => line !== own && line.some((a, k) => k > 0 && segmentDistance(p, line[k - 1]!, a) < 14));
  const crossesAny = (p: TownPoint, q: TownPoint) => allLines().some(line => line.some((a, k) => k > 0 && segmentsCross(p, q, line[k - 1]!, a)));
  for (let tries = 0; tries < LANES[input.tier] * 8 && lanes.length < LANES[input.tier]; tries++) {
    const pool = allLines();
    const line = pool[Math.floor(rand() * pool.length)]!;
    const k = 1 + Math.floor(rand() * (line.length - 1));
    const a = line[k - 1]!, b = line[k]!, t = 0.2 + rand() * 0.6;
    const start = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (len(start) > R * 0.85 || rand() > 1.2 - len(start) / R) continue;
    const ang = Math.atan2(b.y - a.y, b.x - a.x) + (rand() < 0.5 ? 1 : -1) * (Math.PI / 2 + (rand() - 0.5) * 0.5);
    const long = 30 + rand() * 45;
    const mid = rounded({ x: start.x + Math.cos(ang) * long * 0.5, y: start.y + Math.sin(ang) * long * 0.5 });
    const bend = ang + (rand() - 0.5) * 0.7;
    const end = rounded({ x: mid.x + Math.cos(bend) * long * 0.5, y: mid.y + Math.sin(bend) * long * 0.5 });
    // Starts just off its own street (rounded first, so what's checked is what's stored).
    const nudge = rounded({ x: start.x + Math.cos(ang) * 0.5, y: start.y + Math.sin(ang) * 0.5 });
    const halfway = { x: (nudge.x + mid.x) / 2, y: (nudge.y + mid.y) / 2 };
    if (len(end) > R * 0.92 || wet(mid) || wet(end) || crossesAny(nudge, mid) || crossesAny(mid, end) || [halfway, mid, end].some(p => crowds(p, line))) continue;
    lanes.push([nudge, mid, end]);
  }

  // 5. Buildings. Streets and lanes are obstacles; every building must be dry, in town and clear.
  const obstacles = new Obstacles();
  for (const line of streets) line.forEach((p, k) => k && obstacles.add(segmentRect(line[k - 1]!, p, STREET_HALF)));
  for (const line of lanes) line.forEach((p, k) => k && obstacles.add(segmentRect(line[k - 1]!, p, LANE_HALF)));
  for (const g of gatePts) obstacles.add({ x: g.x, y: g.y, w: 16, h: 16, a: 0 });
  const buildings: TownBuilding[] = [];
  const tryPlace = (r: Rect, place?: string, poi?: PoiMark): TownBuilding | null => {
    if (len(r) > R * 0.95 || corners(r).some(wet) || obstacles.hits(r)) return null;
    obstacles.add(r);
    const b: TownBuilding = { x: r1(r.x), y: r1(r.y), w: r1(r.w), h: r1(r.h), a: Math.round(r.a * 1000) / 1000, ...(place ? { place } : {}), ...(poi ? { poi } : {}) };
    buildings.push(b);
    return b;
  };

  // Each stop's own building first, in the widest gap between the streets meeting there, facing in.
  order.forEach((h, i) => {
    const at = stops[i]!;
    const out = streets.filter(l => dist(l[0]!, at) < 1 || dist(l.at(-1)!, at) < 1)
      .map(l => { const n = dist(l[0]!, at) < 1 ? l[1]! : l.at(-2)!; return Math.atan2(n.y - at.y, n.x - at.x); })
      .sort((a, b) => a - b);
    let face = rand() * Math.PI * 2;
    if (out.length) {
      let gap = -1;
      out.forEach((a, k) => { const next = out[(k + 1) % out.length]! + (k === out.length - 1 ? Math.PI * 2 : 0); if (next - a > gap) { gap = next - a; face = a + gap / 2; } });
    }
    // A point of interest stands at the street's edge, right on the corner.
    const [w, d] = h.poi ? [POI_SIZE, POI_SIZE] : h.ring === 0 ? [24, 18] : h.ring === 2 ? [18, 13] : [14, 11];
    for (const scale of [1, 0.75]) for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, Math.PI]) for (const extra of [0, 4, 9, 15]) {
      if (h.poi && scale !== 1) continue;
      const r = { ...polar(STREET_HALF + (d * scale) / 2 + (h.poi ? 0.5 : 2) + extra, face + turn), w: w * scale, h: d * scale, a: face + turn + Math.PI / 2 };
      if (tryPlace({ ...r, x: at.x + r.x, y: at.y + r.y }, h.slug, h.poi)) return;
    }
  });

  // Then pack both sides of every street and lane: tight rows in the centre, gappy at the edge,
  // a second row behind the first near the middle.
  for (const [lines, half] of [[streets, STREET_HALF], [lanes, LANE_HALF]] as const) for (const line of lines) {
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1]!, b = line[k]!, seg = dist(a, b), ang = Math.atan2(b.y - a.y, b.x - a.x);
      const tx = (b.x - a.x) / seg, ty = (b.y - a.y) / seg;
      for (const side of [1, -1]) for (let t = rand() * 2; t < seg;) {
        const out = len({ x: a.x + tx * t, y: a.y + ty * t }) / R;
        const w = 6 + rand() * (4 + out * 6), d = 6 + rand() * 5;
        const along = { x: a.x + tx * (t + w / 2), y: a.y + ty * (t + w / 2) };
        for (const row of out < 0.5 ? [0, 1] : [0]) {
          const off = half + 1 + d / 2 + row * (d + 1.2);
          if (rand() < 1.3 - out) tryPlace({ x: along.x - ty * side * off, y: along.y + tx * side * off, w, h: d, a: ang });
        }
        t += w + 0.3 + rand() * 1.2 + out * out * 8;
      }
    }
  }

  // A stop whose own spot was taken moves into the nearest empty building.
  const town: TownMap = {
    slug: input.slug, name: input.name, tier: input.tier, seed: input.seed, radius: R,
    hubs: order.map((h, i) => ({ slug: h.slug, ...rounded(stops[i]!) })),
    streets, lanes, buildings, water, gates: gatePts,
  };
  for (const h of town.hubs) if (!buildings.some(b => b.place === h.slug)) claimBuilding(town, h.slug, h, undefined, input.hubs.find(x => x.slug === h.slug)?.poi);

  // 6. Walls round a city, hugging the built-up core: the furthest building out in each direction,
  //    smoothed, stopping at the shore. Roads run on out through it to the gates.
  if (input.tier !== 'town') {
    // Nothing stands astride the wall: it breaks off either side of a named place in its way (the
    // docks on the shore), and empty buildings on its line are cleared away.
    const crosses = (b: TownBuilding, p: TownPoint, q: TownPoint) => { const c = corners(b); return c.some((x, i) => segmentsCross(x, c[(i + 1) % 4]!, p, q)); };
    const places = buildings.filter(b => b.place);
    const walls = town.walls = wallAround(buildings, R, wet).flatMap(run => {
      const out: TownPoint[][] = [[run[0]!]];
      for (let k = 1; k < run.length; k++) {
        if (places.some(b => crosses(b, run[k - 1]!, run[k]!))) out.push([run[k]!]); else out.at(-1)!.push(run[k]!);
      }
      return out.filter(r => r.length > 1);
    });
    town.buildings = buildings.filter(b => b.place || !walls.some(run => run.some((p, k) => k > 0 && crosses(b, run[k - 1]!, p))));
  }
  // 7. Street names and house numbers, last — on the buildings that survived the walls.
  nameTown(town);
  return town;
}

function wallAround(buildings: TownBuilding[], R: number, wet: (p: TownPoint) => boolean): TownPoint[][] {
  const BINS = 48, step = (Math.PI * 2) / BINS;
  let reach = Array<number>(BINS).fill(R * 0.35);
  for (const b of buildings) {
    const i = Math.floor(((Math.atan2(b.y, b.x) + Math.PI * 2) % (Math.PI * 2)) / step) % BINS;
    // ponytail: only named places and buildings well inside the town set the line — the rest of
    // the outskirts stay outside.
    if (b.place || len(b) < R * 0.7) reach[i] = Math.max(reach[i]!, len(b) + (b.w + b.h) / 2 + 6);
  }
  for (let pass = 0; pass < 3; pass++) reach = reach.map((r, i) => Math.max(r, (reach[(i + BINS - 1) % BINS]! + reach[(i + 1) % BINS]!) / 2));
  const at = (i: number) => polar(reach[i]!, (i + 0.5) * step);
  const ashore = (i: number) => { const a = (i + 0.5) * step; let d = reach[i]!; while (d > 10 && wet(polar(d, a))) d -= 4; return polar(d, a); };
  const dry = reach.map((_, i) => !wet(at(i)));
  if (dry.every(Boolean)) return [[...reach.map((_, i) => at(i)), at(0)].map(rounded)];
  // Runs of dry points, each ending on the shore (the next point in, pulled back out of the water).
  const first = dry.findIndex(d => !d);
  const runs: TownPoint[][] = [];
  let run: TownPoint[] = [];
  for (let n = 1; n <= BINS; n++) {
    const i = (first + n) % BINS;
    if (dry[i]) { if (!run.length) run.push(ashore((i + BINS - 1) % BINS)); run.push(at(i)); continue; }
    if (run.length) { run.push(ashore(i)); runs.push(run.map(rounded)); run = []; }
  }
  return runs;
}

/**
 * Gives `slug` a building near `near`: the nearest empty one, or — once the town is full — a new
 * one on the nearest free spot. Every other building stays put. Mutates `town`; returns the building.
 * `way` (a `town.ways` index) keeps it to that street while it has an empty building. `poi` (a point of interest,
 * pointOfInterest.ts) never takes a building: it gets a small spot of its own at a street's edge (claimSpot).
 */
export function claimBuilding(town: TownMap, slug: string, near: TownPoint, way?: number, poi?: PoiMark): TownBuilding {
  const had = town.buildings.find(b => b.place === slug);
  if (had) return had;
  if (poi) return claimSpot(town, slug, near, poi);
  const empties = town.buildings.filter(b => !b.place);
  const onWay = way === undefined ? [] : empties.filter(b => b.way === way);
  const empty = (onWay.length ? onWay : empties).sort((a, b) => dist(a, near) - dist(b, near))[0];
  if (empty) { empty.place = slug; return empty; }
  const obstacles = new Obstacles();
  for (const b of town.buildings) obstacles.add(b);
  for (const line of [...town.streets, ...town.lanes]) line.forEach((p, k) => k && obstacles.add(segmentRect(line[k - 1]!, p, STREET_HALF)));
  const wet = (p: TownPoint) => town.water.some(w => pointInPolygon(p, w));
  for (let ring = 12; ring < town.radius * 2; ring += 6) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const r: Rect = { x: near.x + Math.cos(a) * ring, y: near.y + Math.sin(a) * ring, w: 12, h: 10, a: a + Math.PI / 2 };
    if (corners(r).some(wet) || obstacles.hits(r)) continue;
    const b: TownBuilding = { x: r1(r.x), y: r1(r.y), w: 12, h: 10, a: Math.round(r.a * 1000) / 1000, place: slug };
    numberBuilding(town, b);
    town.buildings.push(b);
    return b;
  }
  // ponytail: unreachable in practice (the search runs past the town's edge); stack on the spot.
  const b: TownBuilding = { x: r1(near.x), y: r1(near.y), w: 12, h: 10, a: 0, place: slug };
  numberBuilding(town, b);
  town.buildings.push(b);
  return b;
}

/** A point of interest's spot: the clear point at a street's edge nearest `near`, a corner where ways meet first (within
 * JUNCTION_REACH of one, else JUNCTION_PULL metres further counts the same). Clear of buildings, other spots, streets,
 * gates, walls and water. Mutates `town`; returns the new entry. */
const JUNCTION_REACH = 10, JUNCTION_PULL = 30, SPOT_STEP = 3;
function claimSpot(town: TownMap, slug: string, near: TownPoint, poi: PoiMark): TownBuilding {
  const obstacles = new Obstacles();
  for (const b of town.buildings) obstacles.add(b);
  for (const [lines, half] of [[town.streets, STREET_HALF], [town.lanes, LANE_HALF]] as const) for (const line of lines) line.forEach((p, k) => k && obstacles.add(segmentRect(line[k - 1]!, p, half)));
  for (const g of town.gates) obstacles.add({ x: g.x, y: g.y, w: 16, h: 16, a: 0 });
  const wet = (p: TownPoint) => town.water.some(w => pointInPolygon(p, w));
  const wallSegs = (town.walls ?? []).flatMap(run => run.slice(1).map((p, k) => [run[k]!, p] as const));
  const onWall = (r: Rect) => { const c = corners(r); return c.some((p, i) => wallSegs.some(([s, t]) => segmentsCross(p, c[(i + 1) % 4]!, s, t))); };
  const junctions = [...town.hubs, ...town.streets.flatMap(l => [l[0]!, l.at(-1)!]), ...town.lanes.map(l => l[0]!)];
  const candidates: Array<{ r: Rect; score: number }> = [];
  for (const [lines, half] of [[town.streets, STREET_HALF], [town.lanes, LANE_HALF]] as const) for (const line of lines) {
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1]!, b = line[k]!, seg = dist(a, b), tx = (b.x - a.x) / seg, ty = (b.y - a.y) / seg, off = half + POI_SIZE / 2 + 0.5;
      for (let t = 0; t <= seg; t += SPOT_STEP) for (const side of [1, -1]) {
        const p = { x: a.x + tx * t - ty * side * off, y: a.y + ty * t + tx * side * off };
        const corner = junctions.some(j => dist(j, p) <= JUNCTION_REACH);
        candidates.push({ r: { ...p, w: POI_SIZE, h: POI_SIZE, a: Math.atan2(ty, tx) }, score: dist(p, near) + (corner ? 0 : JUNCTION_PULL) });
      }
    }
  }
  candidates.sort((x, y) => x.score - y.score);
  const found = candidates.find(({ r }) => len(r) < town.radius * 0.95 && !corners(r).some(wet) && !obstacles.hits(r) && !onWall(r))?.r;
  // ponytail: no clear street edge anywhere (never in practice) — stand it where asked.
  const r = found ?? { x: near.x, y: near.y, w: POI_SIZE, h: POI_SIZE, a: 0 };
  const spot: TownBuilding = { x: r1(r.x), y: r1(r.y), w: POI_SIZE, h: POI_SIZE, a: Math.round(r.a * 1000) / 1000, place: slug, poi };
  numberBuilding(town, spot);
  town.buildings.push(spot);
  return spot;
}

/** A place named after another of the town's ("the cot behind the Mill") goes beside that one's building, not beside
 * wherever the group happens to be standing. The longest name found wins; undefined when it names none. */
export function namedNeighbour(town: TownMap, names: Record<string, string>, slug: string): TownBuilding | undefined {
  const key = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '')} `;
  const own = key(names[slug] ?? '');
  return Object.keys(names)
    .filter(o => o !== slug && key(names[o]!).trim() && own.includes(key(names[o]!)))
    .sort((a, b) => names[b]!.length - names[a]!.length)
    .map(o => town.buildings.find(b => b.place === o))
    .find(b => b !== undefined);
}

// ── From the world map ───────────────────────────────────────────────────────

/** A settlement's places — every direct child on the world map. Each one gets a building. */
export const townHubs = (map: WorldMapState, settlement: string): string[] =>
  Object.entries(map.locations).filter(([, l]) => l.parent === settlement && l.kind !== 'region').map(([slug]) => slug);

/** The hub a location belongs to: itself, or whichever of the town's places it's inside (a room in
 * an inn → the inn). Null for the town itself or anywhere outside it. */
export function hubOf(map: WorldMapState, settlement: string, location: string | null): string | null {
  for (let s = location; s; s = map.locations[s]?.parent ?? null) if (map.locations[s]?.parent === settlement) return s;
  return null;
}

const heading = (from: Hex, to: Hex) => {
  const a = hexToPixel(from, 1), b = hexToPixel(to, 1);
  return { toward: compassHeading(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
};

/** The world-map river on each edge of a settlement's hex (TownInput.rivers). */
export function townRivers(map: WorldMapState, settlement: string): number[] {
  const here = map.locations[settlement]!.hex, terrainAt = terrainFor(map);
  return hexNeighbours(here).map(n => terrainAt.river(here, n));
}

/** A gate for every road leaving the town's hex, or one toward the nearest other settlement when
 * no road reaches it. */
export function townGates(map: WorldMapState, settlement: string): TownInput['gates'] {
  const here = map.locations[settlement]!.hex;
  const roads = new Set(map.roads);
  const gates = hexNeighbours(here).filter(n => roads.has(hexKey(n))).map(n => heading(here, n));
  if (gates.length) return gates;
  const other = Object.entries(map.locations)
    .filter(([slug, l]) => slug !== settlement && l.kind === 'settlement' && hexKey(l.hex) !== hexKey(here))
    .sort(([, a], [, b]) => Math.hypot(a.hex.q - here.q, a.hex.r - here.r) - Math.hypot(b.hex.q - here.q, b.hex.r - here.r))[0];
  return other ? [heading(here, other[1].hex)] : [];
}

/** `**Field:** value` from an entity file (world gen writes Tier on settlements, Kind on places). */
export const entityField = (md: string | null, field: string): string | undefined =>
  md?.match(new RegExp(`\\*\\*${field}:\\*\\*\\s*([^|\\n]+)`))?.[1]?.trim() || undefined;

export function townTier(map: WorldMapState, settlement: string, md: string | null): TownTier {
  const tier = entityField(md, 'Tier')?.toLowerCase();
  return tier === 'capital' || tier === 'city' ? tier : map.locations[settlement]?.type === 'city' ? 'city' : 'town';
}

/** What players may see of a town: lit places named, everything else just a building. */
export function playerTownMap(town: TownMap, map: WorldMapState, board: string | null = null): PlayerTownMap {
  const { seed: _seed, hubs: _hubs, npcs: _npcs, ...rest } = town;
  const lit = (slug?: string) => !!slug && !!map.locations[slug] && isVisibleLocation(map.locations[slug]!);
  const hex = map.locations[town.slug]?.hex;
  // A settlement's hex is a terrain anchor, so always land — the fallback only satisfies the type.
  const terrainAt = terrainFor(map);
  const at = hex ? terrainAt.under(hex) : 'plains'; // a town on a road still looks like the land it's on
  return {
    ...rest,
    terrain: at === 'water' || at === 'road' || at === 'beach' ? 'plains' : at,
    ...(hex && terrainAt.snowy(hex) ? { snowy: true } : {}),
    ...(board && lit(board) && town.buildings.some(b => b.place === board) ? { board } : {}),
    buildings: town.buildings.map(({ place, ...b }) => (lit(place) ? { ...b, place: place! } : b)),
    names: Object.fromEntries(town.buildings.filter(b => lit(b.place)).map(b => [b.place!, map.locations[b.place!]!.name])),
  };
}
