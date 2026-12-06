import { createNoise2D } from "simplex-noise";
import { hexSpace, pixelToHex, seededRandom, type Hex, type LandTerrain } from "./worldMap.ts";
import { climateHeat, type WorldClimate } from "./climate.ts";

// The world's landmasses: 4–7 continents of varied size and a scatter of small islands on one hex
// plane, ocean between. Never stored — derived from the campaign seed alone, like terrain, so the
// server and the client draw the same coasts. The starting continent is centred on hex 0,0 (where
// the starting town stands) and is about the size the old unbounded map's regions covered.
//
// Each landmass is a seed ellipse. A point's score for a seed is roughly "hexes inside its coast":
// (1 − ellipse distance) × its short radius, plus coast noise scaled to its size. Land where the
// best score is above 0; that seed owns it. The score doubles as distance from the coast, which
// lifts the interior for the elevation heat map.

export type LandKind = "continent" | "island";

interface Ellipse {
  /** Centre in hex space (see hexSpace). */
  x: number;
  y: number;
  /** Half-axes in hex-space units (≈ hexes) and rotation. */
  rx: number;
  ry: number;
  angle: number;
}

export interface LandSeed extends Ellipse {
  /** `c0` is the starting continent; other continents `c1…`, islands `i0…`. */
  id: string;
  kind: LandKind;
  /** The main ellipse plus smaller lobes off it — peninsulas and arms, so no continent is a blob. */
  lobes: Ellipse[];
  /** Mountain-range spines, as polylines in hex space. Islands have none. */
  spines: Array<Array<{ x: number; y: number }>>;
}

export interface LandSample {
  /** The landmass this point belongs to, or null for ocean. */
  owner: string | null;
  /** 0 at the coast to 1 on the highest peaks; 0 at sea. */
  elevation: number;
  /** −1 dry to 1 wet. */
  moisture: number;
  /** Year-round warmth, 0 (polar) to 1 (equatorial lowland): latitude, cooled by height. */
  heat: number;
  /** The same warmth without the cooling of height — what a valley here would have. */
  lowHeat: number;
  /** Roughly how many hexes in from the coast; 0 at sea. */
  inland: number;
}

/** A continent's (or island's) name and hook, written at campaign generation — the shape itself is
 * never stored. Keyed by LandSeed id. */
export interface ContinentInfo {
  id: string;
  name: string;
  /** One or two sentences: what's there, what happened to it — enough for a voyage card and the DM. */
  hook: string;
  /** News from this land as it reaches the party, oldest first — added over time (not generated yet). */
  updates?: ContinentUpdate[] | undefined;
}

/** One piece of news from a continent: when it reached the party (worldTimeSecs) and what it says. */
export interface ContinentUpdate {
  at: number;
  text: string;
}

/** Present on a map built with continents (campaigns from 2026-11-01). Absent = the old unbounded map. */
export interface WorldInfo {
  /** The world's own name, from the world seed — the World view's title. */
  name?: string | undefined;
  continents: ContinentInfo[];
  /** Named island chains ("the Thousand Isles") and seas, same shape (named after the continents —
   * waterNames.ts). A chain's id is its IslandChain id, a sea's its SeaAnchor id; both from the seed. */
  islands?: ContinentInfo[] | undefined;
  seas?: ContinentInfo[] | undefined;
}

export interface Landmass {
  seeds: LandSeed[];
  /** Sample any hex-space point — the world overview samples between hexes. */
  sampleAt(x: number, y: number): LandSample;
  sample(h: Hex): LandSample;
  terrainAt(h: Hex): LandTerrain | "water";
  /** Centre hex of a landmass. */
  centreHex(id: string): Hex;
}

/** The starting continent's half-axes — the old map's 5-column region grid at 22 hexes a region. */
const START_RX = 60, START_RY = 44;
/** Open water kept between any two landmasses' outer radii (hexes). */
const CONTINENT_GAP = 20, ISLAND_GAP = 4;
/** Coast wobble, in hexes, for the largest landmass. Smaller ones get proportionally less. */
const MAX_COAST_AMP = 12;
/** How far domain warp bends a continent's coast, in hexes. */
const WARP_AMP = 22;
/** Half-width of a mountain range's core, in hexes. */
const SPINE_WIDTH = 6;

export function createLandmass(seed: string): Landmass {
  const rand = seededRandom(`${seed}:landmass`);
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
  // Lobes sit on the main ellipse's rim, each a third to two thirds its size. Islands get none.
  const withLobes = (id: string, kind: LandKind, e: Ellipse): LandSeed => {
    const lobes: Ellipse[] = [e];
    for (let n = kind === "continent" ? 1 + Math.floor(rand() * 3) : 0; n > 0; n--) {
      const t = rand() * Math.PI * 2, rx = e.rx * between(0.3, 0.65);
      lobes.push({ x: e.x + Math.cos(t) * e.rx * 0.75, y: e.y + Math.sin(t) * e.ry * 0.75, rx, ry: rx * between(0.4, 0.8), angle: t + between(-0.6, 0.6) });
    }
    // Ranges: a wandering line from somewhere inland, a few segments long, one more per ~25 hexes of size.
    const spines: LandSeed["spines"] = [];
    for (let n = kind === "continent" ? 1 + Math.floor(e.rx / 25 + rand()) : 0; n > 0; n--) {
      const a0 = rand() * Math.PI * 2, d0 = Math.sqrt(rand()) * 0.55;
      let x = e.x + Math.cos(a0) * e.rx * d0, y = e.y + Math.sin(a0) * e.ry * d0, dir = rand() * Math.PI * 2;
      const line = [{ x, y }];
      for (let k = 3 + Math.floor(rand() * 3); k > 0; k--) {
        dir += between(-0.6, 0.6);
        x += Math.cos(dir) * e.rx * 0.22; y += Math.sin(dir) * e.rx * 0.22;
        line.push({ x, y });
      }
      spines.push(line);
    }
    return { id, kind, ...e, lobes, spines };
  };
  const seeds: LandSeed[] = [withLobes("c0", "continent", { x: 0, y: 0, rx: START_RX * 0.85, ry: START_RY * 0.85, angle: between(-0.3, 0.3) })];
  // Outer radius from the seed's centre, lobes included.
  const outer = (s: LandSeed) => Math.max(...s.lobes.map(l => Math.hypot(l.x - s.x, l.y - s.y) + Math.max(l.rx, l.ry)));
  // Warp and coast noise push a coast up to this far past its ellipses — counted so the gap is real water.
  const spill = (s: LandSeed) => s.kind === "continent" ? WARP_AMP + MAX_COAST_AMP : 4;
  const clear = (c: LandSeed, gap: number) => seeds.every(s => Math.hypot(s.x - c.x, s.y - c.y) > outer(s) + outer(c) + spill(s) + spill(c) + gap);

  // Continents ring outward from the start, each placed where it leaves the gap to all before it.
  const continentCount = 4 + Math.floor(rand() * 4);
  for (let i = 1, tries = 0; i < continentCount && tries < 500; tries++) {
    const rx = between(22, 60), ry = rx * between(0.45, 0.85);
    const angle = rand() * Math.PI * 2;
    const dist = START_RX + rx + CONTINENT_GAP + rand() * 90 + tries * 0.5;
    const c = withLobes(`c${i}`, "continent", { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist, rx, ry, angle: rand() * Math.PI });
    if (clear(c, CONTINENT_GAP)) { seeds.push(c); i++; }
  }

  // Islands anywhere within the continents' spread — some off a coast, some far out.
  const spread = Math.max(...seeds.map(s => Math.hypot(s.x, s.y) + outer(s))) + 30;
  const islandCount = 25 + Math.floor(rand() * 21);
  for (let i = 0, tries = 0; i < islandCount && tries < 2000; tries++) {
    const rx = between(2.5, 9), ry = rx * between(0.5, 1);
    const angle = rand() * Math.PI * 2, dist = Math.sqrt(rand()) * spread;
    const c = withLobes(`i${i}`, "island", { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist, rx, ry, angle: rand() * Math.PI });
    if (clear(c, ISLAND_GAP)) { seeds.push(c); i++; }
  }

  // The equator: a line of latitude placed off its own seed (so the shapes above never move), with the
  // starting continent in the temperate band, north or south — the tropics and the poles are voyages.
  // Latitude runs about −0.8 to 0.8 across the world's spread, shifted by the start's.
  const eq = seededRandom(`${seed}:equator`);
  const lat0 = (0.25 + eq() * 0.25) * (eq() < 0.5 ? -1 : 1);
  const latitude = (y: number) => y / (spread * 1.25) + lat0;
  const warmth = createNoise2D(seededRandom(`${seed}:warmth`));

  const coast = createNoise2D(seededRandom(`${seed}:coast`));
  const warpX = createNoise2D(seededRandom(`${seed}:warpx`));
  const warpY = createNoise2D(seededRandom(`${seed}:warpy`));
  const ridges = createNoise2D(seededRandom(`${seed}:ridges`));
  const wet = createNoise2D(seededRandom(`${seed}:moisture`));
  // Offset off the origin: simplex is exactly 0 at 0,0, which put a ridge under every starting town.
  const fbm = (n: typeof coast, x: number, y: number, f: number) => {
    x = x * f + 37.1; y = y * f + 91.7;
    return n(x, y) * 0.6 + n(x * 2.1, y * 2.1) * 0.28 + n(x * 4.7, y * 4.7) * 0.12;
  };

  const amp = (s: LandSeed) => Math.min(MAX_COAST_AMP, Math.min(s.rx, s.ry) * 0.45);
  const warpAmp = (s: LandSeed) => s.kind === "continent" ? WARP_AMP : 3;
  const reachOf = new Map(seeds.map(s => [s, outer(s) + amp(s) * 1.5 + warpAmp(s) + 2]));
  const segDist = (px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const vx = b.x - a.x, vy = b.y - a.y, t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(px - a.x - t * vx, py - a.y - t * vy);
  };
  const spineDist = (s: LandSeed, x: number, y: number) =>
    Math.min(Infinity, ...s.spines.flatMap(l => l.slice(1).map((b, i) => segDist(x, y, l[i]!, b))));
  const ellipseScore = (e: Ellipse, x: number, y: number) => {
    const dx = x - e.x, dy = y - e.y, c = Math.cos(e.angle), sn = Math.sin(e.angle);
    const u = (dx * c + dy * sn) / e.rx, v = (-dx * sn + dy * c) / e.ry;
    return (1 - Math.hypot(u, v)) * Math.min(e.rx, e.ry);
  };
  const score = (s: LandSeed, x: number, y: number, noise: number) =>
    Math.max(...s.lobes.map(l => ellipseScore(l, x, y))) + amp(s) * noise;

  const sampleAt = (x: number, y: number): LandSample => {
    // Domain warp bends the ellipses into peninsulas and bays before the coast noise roughens them.
    const dx = fbm(warpX, x, y, 1 / 110), dy = fbm(warpY, x, y, 1 / 110);
    const noise = fbm(coast, x, y, 1 / 28);
    let best: LandSeed | null = null, bestScore = 0;
    for (const s of seeds) {
      const reach = reachOf.get(s)!;
      if (Math.abs(x - s.x) > reach || Math.abs(y - s.y) > reach) continue;
      const sc = score(s, x + dx * warpAmp(s), y + dy * warpAmp(s), noise);
      if (sc > bestScore) { bestScore = sc; best = s; }
    }
    const moisture = fbm(wet, x, y, 1 / 40);
    const heatAt = (elevation: number) =>
      Math.max(0, Math.min(1, 1 - 1.15 * Math.abs(latitude(y)) - 0.6 * Math.max(0, elevation - 0.3) + 0.13 * fbm(warmth, x, y, 1 / 35)));
    if (!best) return { owner: null, elevation: 0, moisture, heat: heatAt(0), lowHeat: heatAt(0), inland: 0 };
    // Interior rises away from the coast. Mountains run along the spines, ragged by ridge noise,
    // with foothills either side; rolling noise makes hill country between. Ranges fade at the coast.
    const inland = Math.min(1, bestScore / (Math.min(best.rx, best.ry) * 0.55));
    const d = spineDist(best, x + dx * 6, y + dy * 6) * (1 + 0.35 * fbm(ridges, x, y, 1 / 14));
    const core = Math.max(0, 1 - d / SPINE_WIDTH) ** 1.5, foothills = Math.max(0, 1 - d / (SPINE_WIDTH * 3));
    const ridge = 1 - Math.abs(fbm(ridges, x, y, 1 / 20));
    const rolling = fbm(ridges, y, x, 1 / 18) * 0.5 + 0.5;
    const relief = (0.7 * core * (0.35 + 0.65 * ridge) + 0.3 * foothills) * Math.min(1, inland * 3);
    const elevation = Math.max(0, Math.min(1, 0.15 * inland + 0.3 * rolling * inland + relief));
    return { owner: best.id, elevation, moisture, heat: heatAt(elevation), lowHeat: heatAt(0), inland: Math.max(0, bestScore) };
  };

  const sample = (h: Hex) => { const p = hexSpace(h); return sampleAt(p.x, p.y); };
  return {
    seeds,
    sampleAt,
    sample,
    terrainAt: h => { const s = sample(h); return s.owner ? landTerrain(s) : "water"; },
    // hexSpace is hexToPixel at size 1/√3, so this inverts it.
    centreHex: id => { const s = seeds.find(x => x.id === id); return s ? pixelToHex(s.x, s.y, 1 / Math.sqrt(3)) : { q: 0, r: 0 }; },
  };
}

/** Below this year-round warmth the ground lies under snow — whatever the terrain: snowy plains,
 * snowy forest, snowy mountains. Snow isn't a terrain, it's a flag on one (TerrainAt.snowy). */
export const SNOW_HEAT = 0.22;
export const isSnowy = (s: Pick<LandSample, "owner" | "heat">): boolean => !!s.owner && s.heat < SNOW_HEAT;
/** Desert: this warm, this far from the sea (only big landmasses reach it), and not wet. */
export const DESERT_HEAT = 0.62, DESERT_INLAND = 10;

/** Land terrain from the heat map: high ground first, then desert, then wet or dry low ground. Snow lies on top (isSnowy). */
export function landTerrain({ elevation, moisture, heat, inland }: Pick<LandSample, "elevation" | "moisture" | "heat" | "inland">): LandTerrain {
  if (elevation > 0.62) return "mountain";
  if (heat > DESERT_HEAT && inland > DESERT_INLAND && moisture < 0.3 && elevation <= 0.44) return "desert";
  if (elevation > 0.44) return "hills";
  if (moisture > 0.12) return "forest";
  if (moisture < -0.32 && elevation < 0.25) return "bog";
  return "plains";
}

const cache = new Map<string, Landmass>();
/** One landmass per seed, built once — terrain lookups for the same campaign share it. */
export function landmassOf(seed: string): Landmass {
  let land = cache.get(seed);
  if (!land) { land = createLandmass(seed); cache.set(seed, land); }
  return land;
}

/** Islands closer than this (centre to centre, hexes) are one chain. */
const CHAIN_REACH = 65;
/** A lone island is named only this big (long half-axis, hexes; islands run 2.5–9) — smaller ones go unnamed. */
const BIG_ISLAND = 7;
/** A sea needs at least this much open water (hexes) on the line between its two shores. */
const SEA_MIN_WATER = 12;

/** A group of islands named together. `id` is its first island's LandSeed id; x, y the islands' middle. */
export interface IslandChain { id: string; islands: string[]; x: number; y: number }
/** A sea: the open water between two continents. x, y is the middle of that water, in hex space. */
export interface SeaAnchor { id: string; between: [string, string]; x: number; y: number }

/** The landmass's islands grouped into chains — near islands together. A lone island is a chain of
 * one only if it's big (BIG_ISLAND); a small lone one belongs to no chain and goes unnamed. */
export function islandChains(land: Landmass): IslandChain[] {
  const isles = land.seeds.filter(s => s.kind === "island");
  const root = new Map(isles.map(s => [s.id, s.id]));
  const find = (id: string): string => { const r = root.get(id)!; return r === id ? id : find(r); };
  for (const [i, a] of isles.entries()) for (const b of isles.slice(i + 1))
    if (Math.hypot(a.x - b.x, a.y - b.y) < CHAIN_REACH) root.set(find(b.id), find(a.id));
  const chains = new Map<string, LandSeed[]>();
  for (const s of isles) chains.set(find(s.id), [...(chains.get(find(s.id)) ?? []), s]);
  return [...chains.values()].filter(g => g.length > 1 || Math.max(g[0]!.rx, g[0]!.ry) >= BIG_ISLAND).map(group => {
    const x = group.reduce((t, s) => t + s.x, 0) / group.length, y = group.reduce((t, s) => t + s.y, 0) / group.length;
    // A long chain's middle can fall on a continent's coast — label its biggest island instead.
    const big = group.reduce((m, s) => (s.rx * s.ry > m.rx * m.ry ? s : m));
    const onContinent = land.seeds.find(s => s.id === land.sampleAt(x, y).owner)?.kind === "continent";
    return { id: group[0]!.id, islands: group.map(s => s.id), ...(onContinent ? { x: big.x, y: big.y } : { x, y }) };
  });
}

/** The seas: one between each continent and its two nearest, placed in the middle of the longest
 * open water on the line between their centres. Pairs with too little water between, or a sea
 * crowding one already placed, are skipped. */
export function seaAnchors(land: Landmass): SeaAnchor[] {
  const cs = land.seeds.filter(s => s.kind === "continent");
  const pairs = new Set<string>();
  for (const a of cs) {
    const near = cs.filter(b => b !== a).sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
    for (const b of near.slice(0, 2)) pairs.add([a.id, b.id].sort().join("|"));
  }
  const seas: SeaAnchor[] = [];
  for (const pair of [...pairs].sort()) {
    const [a, b] = pair.split("|").map(id => cs.find(s => s.id === id)!) as [LandSeed, LandSeed];
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
    let best = { from: 0, len: 0 }, from = -1;
    for (let k = 0; k <= steps; k++) {
      const wet = !land.sampleAt(a.x + (b.x - a.x) * k / steps, a.y + (b.y - a.y) * k / steps).owner;
      if (wet && from < 0) from = k;
      if ((!wet || k === steps) && from >= 0) { const len = k - from; if (len > best.len) best = { from, len }; from = -1; }
    }
    if (best.len < SEA_MIN_WATER) continue;
    const t = (best.from + best.len / 2) / steps;
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
    if (seas.some(s => Math.hypot(s.x - x, s.y - y) < 40)) continue;
    seas.push({ id: `s${seas.length}`, between: [a.id, b.id], x, y });
  }
  return seas;
}

/** The landmass a hex is on, for a map with continents — null at sea or on an old unbounded map. */
export const continentAt = (map: { seed: string; world?: WorldInfo | undefined }, hex: Hex): string | null =>
  map.world ? landmassOf(map.seed).sample(hex).owner : null;

/** A blank (GM-painted) map's warmth by latitude: 0 on its northernmost painted row, 1 on its southernmost. */
export function latitudeHeat(painted: Record<string, unknown>, hex: Hex): number {
  const rows = Object.keys(painted).map(k => Number(k.split(",")[1]));
  const north = Math.min(...rows), south = Math.max(...rows);
  return south === north ? 0.5 : Math.max(0, Math.min(1, (hex.r - north) / (south - north)));
}

type HeatMap = { seed: string; world?: WorldInfo | undefined; blank?: true | undefined; painted?: Record<string, unknown> | undefined; climate?: WorldClimate | undefined };
/** The land's warmth at a hex (skyAt's `heat`), through the world's temperature range — the landmass's heat map, or a
 * blank map's latitude. Undefined on a map with neither (an old unbounded one, or nothing painted), or with no hex. */
export function heatAt(map: HeatMap | null | undefined, hex: Hex | null | undefined): number | undefined {
  if (!map || !hex) return undefined;
  const raw = map.blank ? (map.painted && Object.keys(map.painted).length ? latitudeHeat(map.painted, hex) : undefined)
    : map.world ? landmassOf(map.seed).sample(hex).heat : undefined;
  return raw === undefined ? undefined : climateHeat(raw, map.climate);
}
