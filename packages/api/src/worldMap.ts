import type { GroupColor, Hex, Landmass, LandTerrain, MapLocation, PlaceType, PoiMark, Terrain, TravelEvent, WaterHint, WorldInfo, WorldMapState } from 'shared';
// Moved to shared (the GM's town editor faces a gate with it); kept here for this file's importers.
export { compassHeading } from 'shared';
import {
  compassHeading, LAND_TERRAINS, MAX_MARCH_HOURS, continentAt, hexSpace, landTerrain, PERMANENT_GROUP_TRACKS, PLACE_TYPES, terrainHours, isSnowy, createTerrain, findRoute, hexDistance,
  hexEquals, hexKey, hexNeighbours, hexToPixel, hiddenAt, isConcealed, isWorldMapPoint, isPort, marchUsed, overtimeHours, pixelToHex, regionAt, trackTown,
  landmassOf, riversOf, routeHours, seededRandom, terrainAnchors, unrevealedAround,
} from 'shared';
import { eventStrikes, startEvent } from './travelEvents.ts';

// Server side of the world hex map (shared/src/worldMap.ts has the maths both sides use).

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** One place from world generation (worldGen.ts). The slug is decided by the caller so the place's
 * entity folder and its map entry always match. */
export interface GenPlace { slug: string; name: string; kind: 'settlement' | 'site'; type?: unknown; tier?: unknown; hint?: unknown; terrain?: unknown; water?: unknown; known?: unknown }
export interface GenRegion { slug: string; name: string; grid?: unknown; known?: unknown; places: GenPlace[] }

const asGrid = (v: unknown): { col: number; row: number } | null => {
  const g = v as { col?: unknown; row?: unknown } | null;
  return g && Number.isFinite(Number(g.col)) && Number.isFinite(Number(g.row)) ? { col: Number(g.col), row: Number(g.row) } : null;
};
const asWater = (v: unknown): WaterHint | undefined => (v === 'coast' || v === 'lake' || v === 'river' ? v : undefined);
const asTerrain = (v: unknown): LandTerrain | undefined => (LAND_TERRAINS as readonly unknown[]).includes(v) ? v as LandTerrain : undefined;
/** Unknown or missing type = seen in passing (isConcealed is false for it). */
const asType = (v: unknown): PlaceType | undefined => (PLACE_TYPES as readonly unknown[]).includes(v) ? v as PlaceType : undefined;

/** Hexes between neighbouring region hearts on the model's region grid — inside the 15–30 the
 * regions are meant to sit apart, and under REGION_RADIUS so every hex has a region. */
const REGION_SPACING = 22;
/** Furthest a region's place may lie from its heart. */
const MAX_PLACE_HEXES = 10;

// ── Continent cells ──────────────────────────────────────────────────────────

/** One cell of a continent's region grid: where a region's heart goes, and what its land is like —
 * given to the model so regions are written to fit the coast and ground the landmass already has. */
export interface ContinentCell {
  col: number;
  row: number;
  hex: Hex;
  coast: boolean;
  /** Dominant ground, and "with mountains" when a range crosses it. */
  ground: string;
  /** The cell the starting town (or a continent's arrival town) stands in. */
  start?: true;
}

/** A continent cut into square cells in hex space, spaced so about `regionCount` of them cover its
 * land. A cell counts when most of it is that continent's land; its heart is the land point nearest
 * its centre. Cell (0,0) before renumbering is centred on `origin` (the starting continent's is 0,0,
 * where the starting town stands), and is the start cell. Cols run east, rows south, from 0. */
export function continentCells(landmass: Landmass, id: string, regionCount: number, origin: Hex = { q: 0, r: 0 }): ContinentCell[] {
  const seed = landmass.seeds.find(s => s.id === id);
  if (!seed) return [];
  const o = hexSpace(origin);
  const reach = Math.max(...seed.lobes.map(l => Math.hypot(l.x - seed.x, l.y - seed.y) + Math.max(l.rx, l.ry))) + 40;
  const toHex = (x: number, y: number) => pixelToHex(x, y, 1 / Math.sqrt(3));
  // Land area by sampling every other unit — cheap, and close enough to size the cells.
  let land = 0;
  for (let y = seed.y - reach; y <= seed.y + reach; y += 2) for (let x = seed.x - reach; x <= seed.x + reach; x += 2) {
    if (landmass.sampleAt(x, y).owner === id) land += 4;
  }
  const size = Math.max(14, Math.min(26, Math.sqrt(land / Math.max(1, regionCount))));
  const span = Math.ceil((reach + Math.hypot(o.x - seed.x, o.y - seed.y)) / size);
  const cells: ContinentCell[] = [];
  for (let row = -span; row <= span; row++) for (let col = -span; col <= span; col++) {
    const cx = o.x + col * size, cy = o.y + row * size;
    const pts: Array<{ x: number; y: number; d: number }> = [];
    const mix = new Map<LandTerrain, number>();
    let snowy = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const x = cx + i * size / 5, y = cy + j * size / 5, s = landmass.sampleAt(x, y);
      if (s.owner !== id) continue;
      pts.push({ x, y, d: Math.hypot(i, j) });
      const t = landTerrain(s);
      mix.set(t, (mix.get(t) ?? 0) + 1);
      if (isSnowy(s)) snowy++;
    }
    const isStart = col === 0 && row === 0;
    if (pts.length < 13 && !isStart) continue;
    const coast = Array.from({ length: 12 }, (_, k) => (k / 12) * Math.PI * 2)
      .some(a => !landmass.sampleAt(cx + Math.cos(a) * size * 0.6, cy + Math.sin(a) * size * 0.6).owner);
    const ranked = [...mix].sort((a, b) => b[1] - a[1]);
    const dominant = ranked[0]?.[0] ?? 'plains';
    const ground = `${snowy * 2 > pts.length ? 'snowy ' : ''}${dominant !== 'mountain' && (mix.get('mountain') ?? 0) >= 4 ? `${dominant}, with mountains` : dominant}`;
    const heart = isStart ? origin : (() => { const p = pts.reduce((a, b) => (b.d < a.d ? b : a)); return toHex(p.x, p.y); })();
    cells.push({ col, row, hex: heart, coast, ground, ...(isStart ? { start: true as const } : {}) });
  }
  const minCol = Math.min(...cells.map(c => c.col)), minRow = Math.min(...cells.map(c => c.row));
  return cells.map(c => ({ ...c, col: c.col - minCol, row: c.row - minRow }));
}

/** The `n` cells a continent's regions get: the start cell, then the nearest others — one each. */
export const pickCells = (cells: ContinentCell[], n: number): ContinentCell[] => {
  const start = cells.find(c => c.start) ?? cells[0];
  if (!start) return [];
  const rest = cells.filter(c => c !== start).sort((a, b) => Math.hypot(a.col - start.col, a.row - start.row) - Math.hypot(b.col - start.col, b.row - start.row));
  return [start, ...rest].slice(0, Math.max(1, n));
};

/** The cells as the region prompts list them. */
export const cellsText = (cells: ContinentCell[]): string =>
  cells.map(c => `{ "col": ${c.col}, "row": ${c.row} } — ${c.coast ? 'coast' : 'inland'}, ${c.ground}`).join('\n');

/** Holds each region to a real, unshared cell: `grids[0]` is the start region (always the start
 * cell); every other keeps its asked-for cell if it's listed and free, else takes the nearest free
 * one; null once the cells run out (that region is dropped). */
export function assignCells(grids: unknown[], cells: ContinentCell[]): Array<{ col: number; row: number } | null> {
  const free = cells.filter(c => !c.start);
  const start = cells.find(c => c.start);
  return grids.map((g, i) => {
    if (i === 0) return start ? { col: start.col, row: start.row } : null;
    if (!free.length) return null;
    const w = asGrid(g) ?? { col: 0, row: 0 };
    const best = free.reduce((a, c) => (Math.hypot(c.col - w.col, c.row - w.row) < Math.hypot(a.col - w.col, a.row - w.row) ? c : a));
    free.splice(free.indexOf(best), 1);
    return { col: best.col, row: best.row };
  });
}

/** How buildWorldMap lays a continent out: its landmass id, its cells (from continentCells), and the
 * world's continents (stored on the map). Absent = the old unbounded layout. */
export interface ContinentLayout { id: string; cells: ContinentCell[]; world: WorldInfo }

/** The hex `dist` hexes from `from` along a compass bearing (0° = east, counter-clockwise). */
function hexAlong(from: Hex, degrees: number, dist: number): Hex {
  const angle = (degrees * Math.PI) / 180;
  const origin = hexToPixel(from, 1);
  return pixelToHex(origin.x + Math.cos(angle) * dist * Math.sqrt(3), origin.y - Math.sin(angle) * dist * Math.sqrt(3), 1);
}

/**
 * The initial map.json for a newly generated campaign (worldGen.ts pass 1). Model output is taken
 * as a suggestion: regions sit on the model's grid, the starting region's heart at 0,0; each place
 * lies along its compass-and-leagues hint from its region's heart (a seeded spot when the hint
 * doesn't parse); no two places share a hex; the party starts on the starting settlement with it
 * and its neighbours lit. With `gate` (a hexNeighbours index) the starting settlement's only road
 * leaves through that side — its town map was laid out with that one gate (see startMap).
 * With `layout` (campaigns with continents) region hearts are the continent's cells, every place
 * stands on that continent's land, coast places and ports on its shore — and at least one port is
 * guaranteed — capitals and cities get airports, and roads never cross the sea.
 */
/** How far (hexes) a river place may move from its hint to stand beside a river. */
const RIVER_REACH = 12;

export function buildWorldMap(seed: string, regions: GenRegion[], startSlug: string, worldTimeSecs: number, gate?: number, layout?: ContinentLayout): WorldMapState {
  const rand = seededRandom(`${seed}:placement`);
  const locations: Record<string, MapLocation> = {};
  const taken = new Set<string>();
  const land = layout ? landmassOf(seed) : undefined;
  const onContinent = (h: Hex) => !land || land.sample(h).owner === layout!.id;
  const onShore = (h: Hex) => onContinent(h) && hexNeighbours(h).some(n => !land!.sample(n).owner);
  const rivers = land ? riversOf(land) : undefined;
  const onRiver = (h: Hex) => onContinent(h) && hexNeighbours(h).some(n => rivers!.between(h, n));

  // Nearest free hex to `want` that passes `ok` (spiralling out ring by ring), so no two places
  // share a hex. ponytail: gives up after 60 rings and takes `want` — a continent always has land
  // and shore that close to any of its cells.
  const claim = (want: Hex, ok: (h: Hex) => boolean = onContinent, rings = 60): Hex | null => {
    const seen = new Set([hexKey(want)]);
    let frontier = [want];
    for (let ring = 0; frontier.length && ring < rings; ring++) {
      const free = frontier.find(h => !taken.has(hexKey(h)) && ok(h));
      if (free) { taken.add(hexKey(free)); return free; }
      const next: Hex[] = [];
      for (const h of frontier.flatMap(hexNeighbours)) {
        if (!seen.has(hexKey(h))) { seen.add(hexKey(h)); next.push(h); }
      }
      frontier = next;
    }
    return rings < 60 ? null : want;
  };
  /** A river place takes the nearest riverside hex within RIVER_REACH of its hint; with none that close, the hint. */
  const claimFor = (want: Hex, shore: boolean, water: WaterHint | undefined): Hex =>
    shore ? claim(want, onShore)! : (water === 'river' && rivers ? claim(want, onRiver, RIVER_REACH) : null) ?? claim(want)!;

  // Grid cells to hex hearts, the starting region's cell at the origin. No grid: a ring round it.
  const startRegion = regions.find(r => r.places.some(p => p.slug === startSlug));
  const startCell = asGrid(startRegion?.grid) ?? { col: 0, row: 0 };
  // With a layout each region takes a cell: its own if free, else the nearest free one.
  // The start cell is the starting region's; a continent with none (one built in play) uses it too.
  const freeCells = layout ? layout.cells.filter(c => !c.start || !startRegion) : [];
  const cellHeart = (want: { col: number; row: number } | null): Hex | null => {
    if (!freeCells.length) return null;
    const w = want ?? { col: Math.floor(rand() * 8), row: Math.floor(rand() * 8) };
    const best = freeCells.reduce((a, c) => (Math.hypot(c.col - w.col, c.row - w.row) < Math.hypot(a.col - w.col, a.row - w.row) ? c : a));
    freeCells.splice(freeCells.indexOf(best), 1);
    return best.hex;
  };
  const heartOf = (region: GenRegion, i: number): Hex => {
    const cell = asGrid(region.grid);
    if (region === startRegion) return layout?.cells.find(c => c.start)?.hex ?? { q: 0, r: 0 };
    if (layout) {
      const heart = cellHeart(cell);
      if (heart) return heart;
    }
    if (!cell) {
      const angle = (i / Math.max(1, regions.length)) * 360;
      return hexAlong({ q: 0, r: 0 }, angle, REGION_SPACING);
    }
    // Columns run east, rows south; a little seeded jitter so the grid doesn't show.
    const east = (cell.col - startCell.col) * REGION_SPACING + Math.round((rand() - 0.5) * 6);
    const south = (cell.row - startCell.row) * REGION_SPACING + Math.round((rand() - 0.5) * 6);
    return pixelToHex(east * Math.sqrt(3), south * Math.sqrt(3), 1);
  };

  regions.forEach((region, i) => {
    const heart = heartOf(region, i);
    // Regions are areas, not pins — they don't claim a hex, so the capital can sit at the heart.
    locations[region.slug] = { name: region.name, hex: heart, kind: 'region', known: region.known !== false, revealed: false, aliases: [] };
    for (const p of region.places) {
      if (locations[p.slug]) continue;
      const hint = typeof p.hint === 'string' ? p.hint : '';
      const { degrees, hexes } = parseHint(hint);
      const want = /\bheart\b/i.test(hint)
        ? heart
        : hexAlong(heart, degrees ?? rand() * 360, Math.min(MAX_PLACE_HEXES, Math.max(2, hexes ?? 3 + Math.floor(rand() * 7))));
      const type = asType(p.type), water = asWater(p.water);
      const shore = !!layout && p.kind === 'settlement' && (type === 'port' || water === 'coast');
      locations[p.slug] = {
        name: p.name,
        hex: claimFor(want, shore, water),
        kind: p.kind,
        type,
        parent: region.slug,
        known: p.known === true,
        water,
        terrain: asTerrain(p.terrain),
        revealed: false,
        aliases: [],
        ...(layout && p.kind === 'settlement' && (p.tier === 'capital' || p.tier === 'city') ? { airport: true as const } : {}),
      };
    }
  });

  // Every continent has somewhere to sail from: no port given, the settlement nearest the shore
  // (never the starting town) becomes one, moved onto the shore.
  if (layout && !Object.values(locations).some(isPort)) {
    const nearShore = (from: Hex) => { const h = claim(from, onShore)!; taken.delete(hexKey(h)); return h; };
    const candidates = Object.entries(locations).filter(([slug, l]) => l.kind === 'settlement' && slug !== startSlug)
      .map(([slug, l]) => ({ slug, l, shore: nearShore(l.hex) }))
      .sort((a, b) => hexDistance(a.l.hex, a.shore) - hexDistance(b.l.hex, b.shore));
    const pick = candidates[0];
    if (pick) {
      taken.delete(hexKey(pick.l.hex));
      taken.add(hexKey(pick.shore));
      locations[pick.slug] = { ...pick.l, hex: pick.shore, type: 'port', water: 'coast' };
    }
  }

  const startHex = locations[startSlug]?.hex ?? { q: 0, r: 0 };
  // Nothing may stand next to a gated start: a road can only touch it through its gate hex.
  const gateRoad = gate === undefined ? undefined : { at: startHex, via: hexNeighbours(startHex)[gate]! };
  if (gateRoad) {
    const ring = hexNeighbours(startHex).map(hexKey);
    for (const k of ring) taken.add(k);
    for (const l of Object.values(locations)) if (l.kind !== 'region' && ring.includes(hexKey(l.hex))) l.hex = claim(l.hex, isPort(l) ? onShore : onContinent)!;
  }
  const map: WorldMapState = {
    seed, locations, groupHexes: { [PERMANENT_GROUP_TRACKS[0]!]: startHex }, roads: buildRoads(seed, locations, gateRoad, land),
    ...(layout ? { world: layout.world } : {}),
  };

  for (const l of Object.values(locations)) {
    if (l.known || (!isConcealed(l) && hexDistance(l.hex, startHex) <= 1)) l.revealed = true;
    if (l.kind !== 'region' && hexDistance(l.hex, startHex) === 0) l.visitedAt = worldTimeSecs;
  }
  setTown(map, PERMANENT_GROUP_TRACKS[0]!, settlementOf(map, startSlug));
  return map;
}

/** Places inside a settlement or site (an inn in a town) — on its hex, so they never reshape the
 * terrain. Lit, and already visited, when the parent has been visited. Existing slugs untouched.
 * Mutates `map`. `poi`: a point of interest's marker (pointOfInterest.ts). `concealed`: lit only by a RUMOR or
 * walking near it, whatever its parent. */
export function addPlacesInside(map: WorldMapState, parentSlug: string, places: Array<{ slug: string; name: string; poi?: PoiMark | null | undefined; concealed?: boolean }>): void {
  const parent = map.locations[parentSlug];
  if (!parent) return;
  for (const p of places) {
    if (map.locations[p.slug]) continue;
    const lit = parent.visitedAt !== undefined && !p.concealed;
    map.locations[p.slug] = {
      name: p.name, hex: parent.hex, kind: 'site', parent: parentSlug, known: false,
      revealed: lit, aliases: [],
      ...(lit ? { visitedAt: parent.visitedAt! } : {}),
      ...(p.poi ? { poi: p.poi } : {}),
      ...(p.concealed ? { concealed: true } : {}),
    };
  }
}

/** Pass 1's map: just the starting region and town, the party inside it. Its one road hex, beside
 * the town on the `gate` side (a hexNeighbours index), gives the town map exactly one gate; the
 * full map (rebuildWorldMap) keeps the road on that side. Nobody sees this map — the town is sealed. */
export function startMap(seed: string, region: { slug: string; name: string }, town: { slug: string; name: string; terrain?: unknown }, gate: number, worldTimeSecs: number, world?: WorldInfo): WorldMapState {
  const here = { q: 0, r: 0 };
  const map: WorldMapState = {
    seed,
    locations: {
      [region.slug]: { name: region.name, hex: here, kind: 'region', known: true, revealed: true, aliases: [] },
      [town.slug]: { name: town.name, hex: here, kind: 'settlement', parent: region.slug, known: true, terrain: asTerrain(town.terrain), revealed: true, visitedAt: worldTimeSecs, aliases: [] },
    },
    groupHexes: { [PERMANENT_GROUP_TRACKS[0]!]: here },
    roads: [hexKey(hexNeighbours(here)[gate]!)],
    ...(world ? { world } : {}),
  };
  setTown(map, PERMANENT_GROUP_TRACKS[0]!, town.slug);
  return map;
}

/** Pass 1.5: the whole world's map, replacing pass 1's. Everything the party has touched while
 * sealed in comes across — the starting town's places and visits, every group's town, rumoured
 * places (same offset from the town, on the nearest free hex), march and event state. */
export function rebuildWorldMap(old: WorldMapState, regions: GenRegion[], startSlug: string, gate: number, worldTimeSecs: number, layout?: ContinentLayout): WorldMapState {
  const fresh = buildWorldMap(old.seed, regions, startSlug, worldTimeSecs, gate, layout);
  const oldStart = old.locations[startSlug]?.hex ?? { q: 0, r: 0 };
  const newStart = fresh.locations[startSlug]?.hex ?? { q: 0, r: 0 };
  const moved = (h: Hex): Hex => ({ q: h.q - oldStart.q + newStart.q, r: h.r - oldStart.r + newStart.r });
  const taken = new Set(Object.values(fresh.locations).filter(l => l.kind !== 'region').map(l => hexKey(l.hex)));
  const terrainAt = terrainFor(fresh);
  const freeNear = (want: Hex): Hex => {
    const seen = new Set<string>();
    for (let frontier = [want]; frontier.length; frontier = [...new Map(frontier.flatMap(hexNeighbours).map(h => [hexKey(h), h])).values()].filter(h => !seen.has(hexKey(h)))) {
      for (const h of frontier) seen.add(hexKey(h));
      const free = frontier.find(h => !taken.has(hexKey(h)) && terrainAt(h) !== 'water');
      if (free) { taken.add(hexKey(free)); return free; }
    }
    return want;
  };
  for (const [slug, l] of Object.entries(old.locations)) {
    if (slug === startSlug) {
      fresh.locations[slug] = { ...fresh.locations[slug]!, revealed: true, ...(l.visitedAt !== undefined ? { visitedAt: l.visitedAt } : {}) };
    } else if (!fresh.locations[slug] && l.kind !== 'region') {
      fresh.locations[slug] = { ...l, hex: settlementOf(old, slug) === startSlug ? newStart : freeNear(moved(l.hex)) };
    }
  }
  const groupHexes = Object.fromEntries(Object.entries(old.groupHexes).map(([track, h]) => [track, moved(h!)]));
  return { ...old, locations: fresh.locations, roads: fresh.roads, groupHexes, ...(fresh.world ? { world: { ...old.world, ...fresh.world } } : {}) };
}

/** Settlements joined by a minimum spanning tree (shortest links first, by hex distance), each link
 * the cheapest route over bare terrain — so every town is reachable by road, however many there
 * are. Settlement hexes themselves stay their own terrain. Only run at generation — see the Laterbase.
 * A `gate` settlement is reached only through its `via` hex, which is always a road. */
/** Extra cost of a bridge when planning roads — about a day's detour is worth saving one. */
const BRIDGE_HOURS = 8;

function buildRoads(seed: string, locations: Record<string, MapLocation>, gate?: { at: Hex; via: Hex }, landmass?: Landmass): string[] {
  const land = createTerrain({ seed, anchors: terrainAnchors({ seed, locations, groupHexes: {}, roads: [] }), roads: [], landmass });
  // A gated settlement's other neighbours count as water, so every route in or out uses the gate.
  const walled = new Set(gate ? hexNeighbours(gate.at).filter(h => !hexEquals(h, gate.via)).map(hexKey) : []);
  const terrainAt = Object.assign((h: Hex): Terrain => walled.has(hexKey(h)) ? 'water' : land(h), { snowy: land.snowy, river: land.river, crosses: land.crosses, under: land.under });
  const anchorHexes = new Set(Object.values(locations).map(l => hexKey(l.hex)));
  const settlements = [...new Map(Object.values(locations).filter(l => l.kind === 'settlement').map(l => [hexKey(l.hex), l.hex])).values()];
  const roads = new Set<string>(gate ? [hexKey(gate.via)] : []);
  if (!settlements.length) return [...roads];
  // Prim's: grow the tree from the first settlement, always adding the nearest one not yet in it.
  // ponytail: O(n²) — fine for a few hundred settlements.
  const best = settlements.map(h => ({ dist: hexDistance(h, settlements[0]!), from: settlements[0]! }));
  const inTree = settlements.map((_, i) => i === 0);
  for (let added = 1; added < settlements.length; added++) {
    let next = -1;
    for (let i = 0; i < settlements.length; i++) if (!inTree[i] && (next === -1 || best[i]!.dist < best[next]!.dist)) next = i;
    inTree[next] = true;
    const to = settlements[next]!;
    // A road may cross a river (its hexes either side make the bridge), at a cost so it does so rarely.
    for (const h of findRoute(terrainAt, best[next]!.from, to, 20000, BRIDGE_HOURS)?.hexes ?? []) {
      if (!anchorHexes.has(hexKey(h))) roads.add(hexKey(h));
    }
    for (let i = 0; i < settlements.length; i++) {
      const d = hexDistance(settlements[i]!, to);
      if (!inTree[i] && d < best[i]!.dist) best[i] = { dist: d, from: to };
    }
  }
  return [...roads];
}

// ── Travel ───────────────────────────────────────────────────────────────────

/** The landmass a map's terrain sits on — none for an old unbounded map (no `world`). */
export const landmassFor = (map: Pick<WorldMapState, 'seed' | 'world'>) => map.world ? landmassOf(map.seed) : undefined;

export const terrainFor = (map: WorldMapState) => createTerrain({ seed: map.seed, anchors: terrainAnchors(map), roads: map.roads, landmass: landmassFor(map), painted: map.painted, blank: map.blank, climate: map.climate });

/** Where a track's group stands. A track with no entry yet (added mid-split before anyone
 * travelled) is still where the party started out. */
export function trackHex(map: WorldMapState, track: GroupColor): Hex {
  return map.groupHexes[track] ?? map.groupHexes[PERMANENT_GROUP_TRACKS[0]!] ?? { q: 0, r: 0 };
}

/** The place a group is "at" when standing on this hex: the outermost non-region location there
 * (the town, not the inn inside it), or null in open country. */
export function placeAt(map: WorldMapState, hex: Hex): string | null {
  const here = Object.entries(map.locations).filter(([, l]) => l.kind !== 'region' && hexEquals(l.hex, hex));
  const outer = here.find(([, l]) => !here.some(([slug]) => slug === l.parent));
  return outer?.[0] ?? null;
}

/** The settlement a place is (or is inside, any parent up the chain), or null. */
export function settlementOf(map: WorldMapState, slug: string | null): string | null {
  for (let s = slug; s; s = map.locations[s]?.parent ?? null) if (map.locations[s]?.kind === 'settlement') return s;
  return null;
}

/** Puts a track inside a settlement (its town map shows), or out in the world with null. Mutates `map`. */
function setTown(map: WorldMapState, track: GroupColor, settlement: string | null): void {
  map.groupHexes[track] = trackHex(map, track); // pin the hex so trackTown stops falling back
  const towns = { ...map.towns };
  if (settlement) towns[track] = settlement; else delete towns[track];
  map.towns = towns;
}

/** LEAVE: the group walks out of its town and stands just outside, on the town's hex, free to
 * travel. False when it wasn't in one. Mutates `map`. */
export function leaveTown(map: WorldMapState, track: GroupColor): boolean {
  if (!trackTown(map, track)) return false;
  setTown(map, track, null);
  return true;
}

export interface TravelResult {
  hours: number;
  from: Hex;
  to: Hex;
  /** Hexes actually walked (the route up to where the group stopped). */
  walked: Hex[];
  /** The rest of the route when the group stopped early (a discovery or an event) — empty on arrival. */
  remaining: Hex[];
  /** What they walked over, in words ("forest", "snowy hills"), each once. */
  grounds: string[];
  /** Where the group ended up, if it's a place. */
  arrivedAt: string | null;
  /** Locations lit along the way. */
  revealed: string[];
  /** Hours of this trip past the safe march — each one risks Exhaustion. */
  overtime: number;
  /** The travel event that stopped the group, and the site placed for it (if any). */
  event?: StartedEvent | undefined;
}

export interface StartedEvent { event: TravelEvent; created: string | null }

/** What a trip or search rolls travel events with. Omitted: no events (DM-driven moves, tests). */
export interface EventRoll {
  rand: () => number;
  /** Dev Tools "Force event": the next hex entered or searched always has one. */
  force: boolean;
  /** Active nemeses free to act this session. */
  nemeses: { id: string; name: string }[];
}

/** Why a trip or search can't happen, or null if it can. */
export function marchRefusal(map: WorldMapState, track: GroupColor, hours: number): string | null {
  return marchUsed(map, track) + hours > MAX_MARCH_HOURS ? 'Too exhausted to go on — the group needs a long rest' : null;
}

function spendMarch(map: WorldMapState, track: GroupColor, hours: number): number {
  const used = marchUsed(map, track);
  map.marchHours = { ...map.marchHours, [track]: used + hours };
  return overtimeHours(used, hours);
}

/** Rolls for a travel event on a hex that took `hours`; on a strike it becomes the track's active
 * event, otherwise the hours count toward the cooldown. Mutates `map`. */
function rollEvent(map: WorldMapState, track: GroupColor, hex: Hex, hours: number, nowSecs: number, roll: EventRoll | undefined): StartedEvent | undefined {
  if (!roll) return undefined;
  const terrainAt = terrainFor(map);
  const terrain = terrainAt(hex);
  const since = map.hoursSinceEvent?.[track];
  if (terrain !== 'water' && eventStrikes(since, hours, terrain, roll.rand, roll.force)) {
    return startEvent(map, track, { hex, terrain, snowy: terrainAt.snowy(hex), nowSecs, terrainAt, nemeses: roll.nemeses, rand: roll.rand });
  }
  if (since !== undefined) map.hoursSinceEvent = { ...map.hoursSinceEvent, [track]: since + hours };
  return undefined;
}

/**
 * Moves `track` along `hexes` (validated: adjacent steps from the group's hex, no water, within the
 * march cap), lighting every passing place beside each hex walked. The group stops on the first
 * hex short of the destination that lights something new, or on any hex a travel event strikes —
 * the rest comes back as `remaining`. Setting out leaves the last event behind. Only walked hours
 * count. Mutates `map`. Null when the route isn't travellable.
 */
export function travel(map: WorldMapState, track: GroupColor, hexes: Hex[], arrivalSecs: (hours: number) => number, events?: EventRoll): TravelResult | null {
  if (!hexes.length) return null;
  const terrainAt = terrainFor(map);
  const from = trackHex(map, track);
  const total = routeHours(terrainAt, from, hexes);
  if (total === null || marchRefusal(map, track, total)) return null;
  if (map.events?.[track]) map.events = { ...map.events, [track]: undefined };
  const revealed: string[] = [];
  let stop = hexes.length - 1;
  let event: StartedEvent | undefined;
  let elapsed = 0;
  for (const [i, h] of hexes.entries()) {
    const lit = unrevealedAround(map, h);
    const discovered = lit.some(slug => !map.locations[slug]!.known && isWorldMapPoint(map, slug));
    for (const slug of lit) { map.locations[slug]!.revealed = true; revealed.push(slug); }
    const hexHours = terrainHours(terrainAt(h) as Exclude<Terrain, 'water'>, terrainAt.snowy(h)); // routeHours rejected water
    elapsed += hexHours;
    event = rollEvent(map, track, h, hexHours, arrivalSecs(elapsed), events);
    if (event || (discovered && i < hexes.length - 1)) { stop = i; break; }
  }
  const walked = hexes.slice(0, stop + 1);
  const hours = routeHours(terrainAt, from, walked)!; // a prefix of a valid route is valid
  const to = walked.at(-1)!;
  map.groupHexes[track] = to;
  const overtime = spendMarch(map, track, hours);
  const arrivedAt = placeAt(map, to);
  const secs = arrivalSecs(hours);
  for (const l of Object.values(map.locations)) {
    if (l.kind !== 'region' && hexEquals(l.hex, to)) l.visitedAt ??= secs;
  }
  // Arriving at a town walks in through its gates; anywhere else is out in the world.
  setTown(map, track, settlementOf(map, arrivedAt));
  return { hours, from, to, walked, remaining: hexes.slice(stop + 1), grounds: [...new Set(walked.map(h => groundName(terrainAt(h), terrainAt.snowy(h))))], arrivedAt, revealed, overtime, event };
}

export interface SearchResult { hours: number; terrain: Terrain; snowy: boolean; found: string[]; overtime: number; event?: StartedEvent | undefined }

/** Searches the group's own hex: costs what crossing it would, reveals the concealed places on it,
 * and rolls for a travel event like entering the hex would. Mutates `map`. Null when the group is
 * too tired (see marchRefusal). */
export function searchHex(map: WorldMapState, track: GroupColor, nowSecs = 0, events?: EventRoll): SearchResult | null {
  const hex = trackHex(map, track);
  const terrainAt = terrainFor(map);
  const terrain = terrainAt(hex), snowy = terrainAt.snowy(hex);
  if (terrain === 'water') return null;
  const hours = terrainHours(terrain, snowy);
  if (marchRefusal(map, track, hours)) return null;
  const found = hiddenAt(map, hex);
  for (const slug of found) map.locations[slug]!.revealed = true;
  const event = rollEvent(map, track, hex, hours, nowSecs + hours * 3600, events);
  return { hours, terrain, snowy, found, overtime: spendMarch(map, track, hours), event };
}

/** Each overtime hour, every member separately has a 50% chance of a level of Exhaustion
 * (house rule on the 2024 Forced March). Returns levels gained per name, gainers only. */
export function forcedMarchExhaustion(names: string[], overtime: number, rand: () => number = Math.random): Record<string, number> {
  const gained: Record<string, number> = {};
  for (const name of names) {
    let n = 0;
    for (let h = 0; h < overtime; h++) if (rand() < 0.5) n++;
    if (n) gained[name] = n;
  }
  return gained;
}


/** Rough compass heading from one hex to another (north is up the map, negative r). */
export function compassBearing(from: Hex, to: Hex): string {
  const a = hexToPixel(from, 1), b = hexToPixel(to, 1);
  return compassHeading(b.x - a.x, b.y - a.y);
}

const GROUND: Record<Terrain, string> = { road: 'the road', beach: 'beach', plains: 'open plains', hills: 'hills', forest: 'forest', bog: 'bog', mountain: 'mountains', desert: 'desert', water: 'water' };
const groundName = (t: Terrain, snowy: boolean) => snowy ? `snow-bound ${t === 'road' ? 'road' : GROUND[t]}` : GROUND[t];
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const names = (map: WorldMapState, slugs: string[]) => slugs.map(s => map.locations[s]!.name).join(', ');

/** The Virtual DM's line for a trip — deterministic, no LLM. */
export function travelMessage(map: WorldMapState, t: TravelResult): string {
  const trip = `The party travelled ${plural(t.walked.length, 'league')} ${compassBearing(t.from, t.to)} by ${t.grounds.join(', ')} (${plural(t.hours, 'hour')})`;
  // A travel event: the DM narrates what they've run into, straight after this line.
  if (t.event) return `${trip}, when something on the way brings them up short.${t.remaining.length ? ' The rest of the route is still marked.' : ''}`;
  if (t.remaining.length) return `${trip} and discovered ${names(map, t.revealed)}. They stop to take it in — the rest of the route is still marked.`;
  const where = t.arrivedAt ? `arriving at ${map.locations[t.arrivedAt]!.name}` : 'stopping in open country';
  const seen = t.revealed.filter(s => s !== t.arrivedAt);
  return `${trip}, ${where}.${seen.length ? ` From here they can see ${names(map, seen)}.` : ''}`;
}

/** What an empty search turns up. Deliberately its own function: the place to hang a procedural or
 * LLM-written find later. */
export const emptySearchText = (): string => 'finds nothing of note';

/** The Virtual DM's line for a search — deterministic, no LLM. */
export function searchMessage(map: WorldMapState, r: SearchResult): string {
  const search = `The party spends ${plural(r.hours, 'hour')} searching ${r.terrain === 'road' && !r.snowy ? '' : 'the '}${groundName(r.terrain, r.snowy)}`;
  if (r.event) return `${search}${r.found.length ? ` and finds ${names(map, r.found)}` : ''}, when something brings them up short.`;
  return `${search} and ${r.found.length ? `finds ${names(map, r.found)}` : emptySearchText()}.`;
}

/** Appended to a travel/search line: who the forced march wore down. */
export function exhaustionMessage(gained: Record<string, number>, levels: Record<string, number>): string {
  return Object.entries(gained)
    .map(([name, n]) => levels[name]! >= 6 ? ` ${name} collapses and dies of exhaustion.` : ` ${name} gains ${plural(n, 'level')} of Exhaustion (now ${levels[name]}).`)
    .join('');
}

// ── DM tags: RUMOR / TRAVEL / SCENE_BUILD placement ──────────────────────────

const BEARINGS: Record<string, number> = {
  east: 0, 'north-east': 45, north: 90, 'north-west': 135, west: 180, 'south-west': 225, south: 270, 'south-east': 315,
};
const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5 };
/** Hexes per unit. A day's travel is 8 hexes (24 miles); an hour roughly half a hex on foot. */
const UNIT_HEXES: Record<string, number> = { league: 1, mile: 1 / 3, day: 8, hour: 0.5 };

/** "two days north-east", "12 miles south of here" → a heading (degrees, 0 = east) and a distance
 * in hexes. Either can be missing. */
export function parseHint(hint: string | undefined): { degrees?: number; hexes?: number } {
  const text = (hint ?? '').toLowerCase().replace(/(north|south)\s*-?\s*(east|west)/g, '$1-$2');
  const dir = Object.keys(BEARINGS).sort((a, b) => b.length - a.length).find(d => new RegExp(`\\b${d}\\b`).test(text));
  const m = text.match(/(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|half)\s*(?:a\s+)?(league|mile|day|hour)s?/);
  const count = m ? (NUMBER_WORDS[m[1]!] ?? Number(m[1])) : undefined;
  return {
    ...(dir ? { degrees: BEARINGS[dir]! } : {}),
    ...(m && count ? { hexes: Math.max(1, Math.round(count * UNIT_HEXES[m[2]!]!)) } : {}),
  };
}

/** Where a place heard of from `from` should go: along the hint if it gives one, else 3–6 hexes
 * out in a seeded direction; never on water or on another place. */
export function hintedHex(map: WorldMapState, from: Hex, hint: string | undefined, key: string): Hex {
  const rand = seededRandom(`${map.seed}:rumor:${key}`);
  const { degrees, hexes } = parseHint(hint);
  const want = hexAlong(from, degrees ?? rand() * 360, hexes ?? 3 + Math.floor(rand() * 4));
  const terrainAt = terrainFor(map);
  const taken = new Set(Object.values(map.locations).filter(l => l.kind !== 'region').map(l => hexKey(l.hex)));
  const seen = new Set([hexKey(want)]);
  for (let frontier = [want]; frontier.length;) {
    const ok = frontier.find(h => !taken.has(hexKey(h)) && terrainAt(h) !== 'water');
    if (ok) return ok;
    const next: Hex[] = [];
    for (const h of frontier.flatMap(hexNeighbours)) if (!seen.has(hexKey(h))) { seen.add(hexKey(h)); next.push(h); }
    frontier = next;
  }
  return want;
}

/** RUMOR: light a known place, or put a newly heard-of one on the map. Returns true if it's new
 * (the caller writes its entity file). Mutates `map`. */
export function rumor(map: WorldMapState, slug: string, name: string, hint: string | undefined, from: Hex): boolean {
  const existing = map.locations[slug];
  if (existing) { existing.revealed = true; return false; }
  map.locations[slug] = { name, hex: hintedHex(map, from, hint, slug), kind: 'site', known: false, revealed: true, addedInPlay: true, aliases: [] };
  return true;
}

/** RUMOR for a new place in the town the group is in (pointOfInterest.ts rumoredInTown): one of its places, lit but not
 * visited, with its marker when it's a point of interest. Returns false if the slug's taken or there's no such town.
 * Mutates `map`. */
export function rumorInTown(map: WorldMapState, town: string, slug: string, name: string, poi?: PoiMark | null): boolean {
  if (map.locations[slug] || !map.locations[town]) return false;
  map.locations[slug] = { name, hex: map.locations[town]!.hex, kind: 'site', parent: town, known: false, revealed: true, addedInPlay: true, aliases: [], ...(poi ? { poi } : {}) };
  return true;
}

/** TRAVEL: the narration moved a group to a place already on the map. No clock change — the DM's
 * own CLOCK tag covers time. Returns false for a place not on the map. Mutates `map`. */
export function travelTo(map: WorldMapState, track: GroupColor, slug: string, nowSecs: number): boolean {
  const place = map.locations[slug];
  if (!place || place.kind === 'region') return false;
  map.groupHexes[track] = place.hex;
  setTown(map, track, settlementOf(map, slug));
  for (const s of unrevealedAround(map, place.hex)) map.locations[s]!.revealed = true;
  place.revealed = true;
  place.visitedAt ??= nowSecs;
  return true;
}

/** SCENE_BUILD for a place the map doesn't have yet: it's where the group is standing — inside
 * the town it's in, or whatever non-town place already occupies that hex. Mutates `map`. */
export function placeAtGroup(map: WorldMapState, track: GroupColor, slug: string, name: string, nowSecs: number): boolean {
  if (map.locations[slug]) return false;
  const hex = trackHex(map, track);
  // In town: one of its places. Just outside its walls (after a LEAVE): not part of it.
  const at = placeAt(map, hex);
  const parent = trackTown(map, track) ?? (at && map.locations[at]?.kind !== 'settlement' ? at : null);
  map.locations[slug] = {
    name, hex, kind: 'site', known: false, revealed: true, visitedAt: nowSecs, addedInPlay: true, aliases: [],
    ...(parent ? { parent } : {}),
  };
  return true;
}

// ── Player-facing place details ──────────────────────────────────────────────

const stripFrontmatter = (md: string) => md.replace(/^---\n[\s\S]*?\n---\n?/, '');

/** A markdown file's `## Heading` section body, trimmed ('' if absent). */
export function mdSection(md: string, heading: string): string {
  const parts = stripFrontmatter(md).split(/^## /m);
  const hit = parts.find(p => p.split('\n')[0]!.trim().toLowerCase() === heading.toLowerCase());
  return hit ? hit.slice(hit.indexOf('\n') + 1).trim() : '';
}

/**
 * The parts of a location file players may read: its opening description, minus the DM-only
 * "Elsewhere here:" paragraph (what's behind closed doors — prompts.ts buildWorldGenPrompt) and the
 * per-character "Party standing" list. DM Notes, Current State and Scene Notes are never included.
 */
export function playerDescription(md: string): string {
  const intro = stripFrontmatter(md).split(/^## /m)[0]!.trimStart().replace(/^# .*\n?/, '');
  return intro
    .split(/\n\s*\n/)
    .filter(p => !/^\s*Elsewhere here:/i.test(p))
    .map(p => p.replace(/^Party standing:\n(?:- .*(?:\n|$))*/m, '').trim())
    .filter(Boolean)
    .join('\n\n');
}

/** Every entity slug a file links to — `[[slug]]` or `[[Type:Name]]`. */
export function linkedSlugs(md: string): Set<string> {
  return new Set([...md.matchAll(/\[\[(?:[A-Za-z]+:)?([^\]:|]+)\]\]/g)].map(m => slugify(m[1]!)));
}

/** Whether the party has met this NPC: something was observed of them in play (NPC_BUILD bullets
 * under ## Observed, or session-end notes). World-gen NPCs start with an empty ## Observed.
 * ponytail: heuristic — an NPC only ever mentioned by others can read as met. */
export function npcMet(md: string): boolean {
  return /^- /m.test(mdSection(md, 'Observed')) || mdSection(md, 'Session Notes') !== '';
}

export const npcRole = (md: string): string | undefined => md.match(/\*\*Role:\*\*\s*([^|\n]+)/)?.[1]?.trim() || undefined;
export const npcLocationField = (md: string): string | undefined => md.match(/^location:\s*(.+)$/m)?.[1]?.trim();

// ── DM context ───────────────────────────────────────────────────────────────

/** Where a group stands on the world map, for the DM prompt: the ground, the region, and the
 * places the party knows nearby with rough bearings — so narration fits the map players see. */
/** Places the DM may name from here: everything in this hex's region plus anything within
 * `radius` leagues — so the list tracks where the group is, not how big the world has grown. */
export function nearbyPlaceSlugs(map: WorldMapState, hex: Hex, radius = 8): string[] {
  const region = regionAt(map, hex);
  return Object.entries(map.locations)
    .filter(([slug, l]) => slug === region || (l.kind !== 'region' && (hexDistance(l.hex, hex) <= radius || (!!region && regionAt(map, l.hex) === region))))
    .map(([slug]) => slug);
}

/** A place inside a settlement (any ancestor is one) — not the settlement itself. */
export function insideSettlement(map: WorldMapState, slug: string): boolean {
  for (let p = map.locations[slug]?.parent; p; p = map.locations[p]?.parent) if (map.locations[p]?.kind === 'settlement') return true;
  return false;
}

export function mapContext(map: WorldMapState, track: GroupColor): string {
  const hex = trackHex(map, track);
  const terrainAt = terrainFor(map);
  const at = placeAt(map, hex);
  // A place on a road: the land it stands on, and the road.
  const onRoad = !!at && terrainAt(hex) === 'road' && terrainAt.under(hex) !== 'water';
  const terrain = `${terrainAt.snowy(hex) ? 'snowy ' : ''}${onRoad ? `${terrainAt.under(hex)}, on a road` : terrainAt(hex)}`;
  const riverSides = hexNeighbours(hex).filter(n => terrainAt.river(hex, n));
  const river = riverSides.length
    ? ` A river runs along the ${riverSides.map(n => compassBearing(hex, n)).join(', ')} side${riverSides.length === 1 ? '' : 's'}${riverSides.some(n => terrainAt.crosses(hex, n)) ? ' (bridged where the road crosses)' : ' — no bridge here'}.`
    : '';
  const region = regionAt(map, hex);
  const nearby = Object.entries(map.locations)
    .filter(([slug, l]) => l.kind !== 'region' && slug !== at && (l.revealed || l.known) && hexDistance(l.hex, hex) > 0 && hexDistance(l.hex, hex) <= 8)
    .sort(([, a], [, b]) => hexDistance(a.hex, hex) - hexDistance(b.hex, hex))
    .slice(0, 8)
    .map(([, l]) => `${l.name} (${hexDistance(l.hex, hex)} league${hexDistance(l.hex, hex) === 1 ? '' : 's'} ${compassBearing(hex, l.hex)})`);
  const town = trackTown(map, track);
  const where = town ? `inside ${map.locations[town]?.name ?? at} (emit [[LEAVE:${map.locations[town]?.name}]] if they walk out into open country)`
    : at && map.locations[at]?.kind === 'settlement' ? `just outside ${map.locations[at]!.name} — narrate only what's seen from the road: its walls/skyline, a bearing ("to the north lies the city of X, the region's capital"), what it's known for. Do NOT name or describe anything inside (streets, inns, shops, districts, buildings) — the party hasn't entered` : at ? map.locations[at]!.name : 'open country';
  const continent = map.world?.continents.find(c => c.id === continentAt(map, hex));
  return [
    `At: ${where}. Ground: ${terrain}. Region: ${region ? map.locations[region]!.name : 'uncharted wilds'}.${river}`,
    ...(continent ? [`Continent: ${continent.name} — ${continent.hook} Other continents lie across the sea, reached by ship from a port or by airship from a capital or city.`] : []),
    nearby.length ? `Known places nearby: ${nearby.join(', ')}.` : 'No known places within a day\'s travel.',
  ].join('\n');
}

/** The DM's brief for a group's active travel event: the structure the server fixed, the blanks it
 * leaves for the DM, and how to play each outcome. Hidden from players — the DM reveals it in play. */
export function eventBrief(map: WorldMapState, track: GroupColor): string | null {
  const e = map.events?.[track];
  if (!e) return null;
  const site = e.anchor.startsWith('nemesis:') ? undefined : map.locations[e.anchor];
  const here = trackHex(map, track);
  const tie = site
    ? `${site.name}${site.type ? ` (a ${site.type})` : ''}, ${hexDistance(here, site.hex) ? `${plural(hexDistance(here, site.hex), 'league')} ${compassBearing(here, site.hex)}` : 'right here'} — ${site.revealed ? 'known to the party' : 'the party hasn\'t found it'}`
    : `the party's Nemesis, ${e.anchorName} — these are their agents or their handiwork`;
  const spotted = e.signs.filter(s => s.spottedBy).map(s => `${s.spottedBy} (${s.skill}) — ${s.sense === 'tracks' ? 'tracks' : `something by ${s.sense}`}`);
  const play = e.fought
    ? 'A fight has already broken out over this — don\'t start another. Carry on from where it stands.'
    : e.kind === 'peaceful'
    ? 'A peaceful meeting: they approach openly. Play the scene; no combat unless the party starts it.'
    : e.outcome === 'ambush'
      ? 'AMBUSH — nobody saw it coming. Narrate the attack springing on the party and emit [[COMBAT_INIT:...]] naming the attackers. The party is Surprised.'
      : `The party spotted the signs before anything happened. Narrate ONLY these clues, each credited to who noticed it: ${spotted.join('; ')}. Nothing has attacked yet — do NOT emit [[COMBAT_INIT]] now. Let the players choose (approach, avoid, parley); combat only if it breaks out.`;
  return [
    `Kind: ${e.kind}. Who: ${e.actor}. Why: ${e.motive}.`,
    `Tied to: ${tie}.`,
    play,
    'You fill the blanks: who exactly they are, names, the specifics of their motive. Through the encounter (fight or talk), give the party the exposition behind it and a hook that leads to what it\'s tied to. Don\'t name a hidden place outright unless the encounter would reveal it.',
    'When the party\'s own words show they\'ve taken the hook up, emit [[QUEST_ADD:new-quest-id|Quest Name|what they\'ve taken on]] — the quest is tied to this place automatically. Never add it just because they heard the hook.',
  ].join('\n');
}

/** The DM's picture while under way, replacing the map position: aboard, bound where, what's
 * happening today (DM eyes only). */
export function voyageContext(map: WorldMapState): string | null {
  const v = map.voyage;
  if (!v) return null;
  const dest = map.world?.continents.find(c => c.id === v.to);
  const lines = [
    `Aboard ${v.mode === 'ship' ? 'a passenger ship' : 'a public airship'} from ${map.locations[v.from]?.name ?? 'port'} to ${dest?.name ?? 'another continent'}${dest?.hook ? ` (${dest.hook})` : ''} — day ${v.day} of ${v.days}. ${v.mode === 'ship' ? 'Open sea' : 'Open sky'} all round: no places, no land until arrival. The crew sails it; the party are passengers.`,
  ];
  if (v.landing) lines.push('The far shore is in sight; they\'re waiting to make landfall.');
  if (v.event) {
    const e = v.event;
    lines.push(`EVENT TODAY — DM EYES ONLY (play this now): Kind: ${e.kind}. Who: ${e.actor}. Why: ${e.motive}. ${e.kind === 'hostile'
      ? 'Build it up — signs first, then the threat. Play it as a narrated scene with checks and saves; there is no battle map aboard, so do NOT emit [[COMBAT_INIT]].'
      : 'A peaceful meeting or trouble the party can help with. Play the scene; it may leave a hook for when they land.'} When it's resolved, tell them the voyage can carry on (the Continue voyage button).`);
  }
  return lines.join('\n');
}
