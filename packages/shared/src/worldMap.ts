import { createNoise2D, type NoiseFunction2D } from "simplex-noise";
import { PERMANENT_GROUP_TRACKS, type GroupColor } from "./types/partyGroups.ts";
import type { Quest } from "./types/world.ts";
import type { NotePayload } from "./types/events.ts";
import { isSnowy, landTerrain, latitudeHeat, type LandSample, type Landmass, type WorldInfo } from "./landmass.ts";
import { riversOf } from "./rivers.ts";
import { climateHeat, type WorldClimate } from "./climate.ts";
import type { Voyage } from "./voyage.ts";
import type { PoiMark } from "./townMap.ts";

// The campaign world map: a hex grid, one hex = 1 league (3 miles). With `world` set (campaigns from
// 2026-11-01) the land is shared/landmass.ts — continents and islands with ocean between; without it
// (older campaigns) it's the old unbounded country. Terrain is never
// stored — it's derived from the campaign seed plus a few anchors (placed locations' forced terrain
// and water hints) and the stored road hexes, so the server (routing, travel time, DM context) and
// the client (rendering) compute exactly the same map. Pointy-top hexes, axial coordinates.

export interface Hex { q: number; r: number }

export const LAND_TERRAINS = ["plains", "hills", "forest", "bog", "mountain", "desert"] as const;
export type LandTerrain = (typeof LAND_TERRAINS)[number];
/** Beach is derived like road, never chosen: a sea-coast hex of low, gentle land (see createTerrain). */
export type Terrain = LandTerrain | "beach" | "road" | "water";
/** What the GM can paint on a hex: any ground, or water. Roads are drawn as roads. */
export type PaintTerrain = Exclude<Terrain, "road">;

/** Hours to enter a hex of this terrain. Fixed rules, whole hours only. Water can't be entered. */
export const TRAVEL_HOURS: Record<Exclude<Terrain, "water">, number> = {
  road: 1,
  plains: 2,
  hills: 2,
  beach: 2,
  forest: 4,
  bog: 4,
  desert: 3,
  mountain: 8,
};

/** Snow is difficult terrain, and difficult terrain doesn't stack: it doubles a hex's hours, up to
 * this (forest's) — snowy road 2, snowy plains 4, snowy forest still 4, snowy mountain still 8. */
export const SNOW_HOURS = 4;

export const terrainHours = (terrain: Exclude<Terrain, "water">, snowy: boolean): number => {
  const h = TRAVEL_HOURS[terrain];
  return snowy ? Math.max(h, Math.min(h * 2, SNOW_HOURS)) : h;
};

/** A map's terrain lookup (createTerrain): whether a hex lies under snow, the river between two
 * neighbouring hexes (0 none, else 1–3 — rivers.ts), and whether a step between them can be taken. */
export interface TerrainAt {
  (h: Hex): Terrain;
  snowy(h: Hex): boolean;
  river(a: Hex, b: Hex): number;
  /** False across a river, unless it's bridged: a road on one side and a road or a place on the other. */
  crosses(a: Hex, b: Hex): boolean;
  /** The ground under a road hex — what it would be with no road (the map draws the road over it); any other hex, itself. */
  under(h: Hex): Terrain;
}

export type LocationKind = "region" | "settlement" | "site";

/** A day's march (2024 PHB "Forced March"): the first SAFE_MARCH_HOURS of travel or searching
 * before a Long Rest are free; each hour after risks Exhaustion; MAX_MARCH_HOURS is the hard cap. */
export const SAFE_MARCH_HOURS = 8;
export const MAX_MARCH_HOURS = 14;

/** Of `added` hours on top of `used`, how many fall past the safe march (from the 9th hour on). */
export const overtimeHours = (used: number, added: number): number =>
  Math.max(0, used + added - SAFE_MARCH_HOURS) - Math.max(0, used - SAFE_MARCH_HOURS);

/** What a place is. Passing places are seen from a neighbouring hex; search places only turn up
 * when the party searches their own hex (or hears of them). */
export const PASSING_PLACES = ["city", "town", "village", "hamlet", "camp", "fort", "castle", "tower", "temple", "ruin", "inn", "farm", "mill", "bridge", "monument", "port"] as const;
export const SEARCH_PLACES = ["cave", "dungeon", "lair", "hideout", "treasure", "grave", "shrine", "spring", "grove", "mine"] as const;
export type PlaceType = (typeof PASSING_PLACES)[number] | (typeof SEARCH_PLACES)[number];
export const PLACE_TYPES: readonly PlaceType[] = [...PASSING_PLACES, ...SEARCH_PLACES];

/** Only found by searching its hex (or, `concealed`, by being told where it is). A place with no type is seen in passing. */
export const isConcealed = (l: { type?: PlaceType | undefined; concealed?: boolean | undefined }): boolean =>
  !!l.concealed || (SEARCH_PLACES as readonly string[]).includes(l.type ?? "");
/** coast: on the sea shore. lake: a lake carved beside it. river: beside a river (continent maps — rivers.ts). */
export type WaterHint = "coast" | "lake" | "river";

export interface MapLocation {
  name: string;
  hex: Hex;
  kind: LocationKind;
  /** Unset = seen in passing (see isConcealed). */
  type?: PlaceType | undefined;
  /** Never seen in passing whatever its type — a missive's address, lit only by a RUMOR (someone told them). */
  concealed?: boolean | undefined;
  /** A point of interest (docs/GLOSSARY.md): a small thing to explore, drawn as this marker — on the town map a street
   * spot instead of a house, on the world map an icon instead of a dot. Kept here, not in the place's .md, which
   * session end rewrites whole. */
  poi?: PoiMark | undefined;
  /** Containing location's slug (a site's settlement, a settlement's region). */
  parent?: string;
  /** Famous enough that everyone has heard of it — always visible. */
  known: boolean;
  water?: WaterHint | undefined;
  /** Forces this hex's terrain (a mountain hold sits on a mountain). */
  terrain?: LandTerrain | undefined;
  /** Put on the map during play (an event's site, a rumor, a scene). Never shapes terrain — as an
   * anchor it would dry its neighbours and veto nearby lakes, redrawing country the players have
   * already seen. It's always placed on land, so leaving it out changes nothing under it. */
  addedInPlay?: true | undefined;
  /** Lit on the player map — seen from an adjacent hex or heard of. Never un-lit. */
  revealed: boolean;
  /** worldTimeSecs of the party's first arrival. */
  visitedAt?: number;
  /** Other names this place has been called — see resolveLocationSlug (api storage). */
  aliases: string[];
  /** An establishment rolled in play (api establishments/): the town place it was found from. */
  near?: string | undefined;
  /** Its name is a stand-in ("Bakery off Market Square") until the DM names it with PLACE_NAME. */
  unnamed?: true | undefined;
  /** A co-GM scene (a GM map id) for this place (docs/CO-GM.md, chunk 4c): a group arriving is offered it. */
  scene?: string | undefined;
  /** A capital or city with an airship port — public flights to other continents (voyage.ts). */
  airport?: true | undefined;
}

/** The committed, actually walked path and any route left after an interruption. */
export interface MapMarch {
  from: Hex;
  walked: Hex[];
  remaining: Hex[];
  startedAt: number;
}
export const MARCH_STEP_MS = 650;

/** One campaign's `map.json`. */
export interface WorldMapState {
  /** The co-GM's world controls (docs/CO-GM.md, chunk 4a). `painted`: hexes the GM painted, by hexKey — they beat
   * whatever the land would put there (a road still runs over them). `blank`: no land but what's painted; the rest is
   * sea. `climate`: the temperature range the land's warmth is read through. All unset on a full-AI map. */
  painted?: Record<string, PaintTerrain> | undefined;
  blank?: true | undefined;
  climate?: WorldClimate | undefined;
  marches?: Partial<Record<GroupColor, MapMarch>> | undefined;
  seed: string;
  locations: Record<string, MapLocation>;
  /** Each party group's hex, by track. A track with no entry yet stands wherever its creator was
   * (see partyGroups.ts — a new track starts wherever its creator is). */
  groupHexes: Partial<Record<GroupColor, Hex>>;
  /** Road hexes, as hexKey strings. */
  roads: string[];
  /** Hours each track has travelled or searched since the last Long Rest. Missing = 0. */
  marchHours?: Partial<Record<GroupColor, number>> | undefined;
  /** Each track's travel event the DM is playing out — cleared on the next trip or once its hook
   * becomes a quest. Server-only: never sent to players. */
  events?: Partial<Record<GroupColor, TravelEvent>> | undefined;
  /** Hours each track has travelled or searched since its last event (the cooldown). Missing = no event yet. */
  hoursSinceEvent?: Partial<Record<GroupColor, number>> | undefined;
  /** Anchors (site slugs, `nemesis:<id>`) past events have used, so none is met twice. */
  usedAnchors?: string[] | undefined;
  /** The settlement each track is inside (its town map shows, hex travel is refused). Unset = out
   * in the world — standing on a town's hex after a LEAVE is outside its walls. */
  towns?: Partial<Record<GroupColor, string>> | undefined;
  /** Continents' names and hooks. Set = the land is the seed's landmass (see landmass.ts). */
  world?: WorldInfo | undefined;
  /** The whole party at sea or in the air, bound for another continent (voyage.ts). */
  voyage?: (Voyage & { event?: VoyageEvent | undefined }) | undefined;
  /** People a world event has standing outside a town place right now (figures:add, until its figures:remove) — drawn
   * as NPC tokens by the place (api eventFigures.ts). Server-only: players get them as tokens in TownState. */
  figures?: Array<{ event: string; place: string; npcs: string[] }> | undefined;
  /** The co-GM's faction territories: hexKey to the faction entity's slug. Server-only: the GM's layer, never the
   * players'. */
  factions?: Record<string, string> | undefined;
  /** The co-GM's latest unpinned places, as they were, for `repin` (Ctrl+Z): the record, and the places that sat inside
   * it. Newest last, a few kept. Server-only. */
  unpinned?: Array<{ slug: string; location: MapLocation; children: string[] }> | undefined;
}

/** Something on a voyage's day: the server picks the kind, who and why; the DM plays it. Server-only. */
export interface VoyageEvent { kind: TravelEventKind; actor: string; motive: string; day: number }

export type TravelEventKind = "hostile" | "peaceful";
/** How the party met a hostile event: spotted by a Passive Perception, by the best Perception or
 * Survival roll, or not at all. */
export type TravelEventOutcome = "passive" | "rolled" | "ambush";
export interface TravelEventSign { sense: "sight" | "sound" | "tracks"; skill: "Perception" | "Survival"; spottedBy?: string }

/** A travel encounter: the server picks the structure and the why; the DM fills in the blanks. */
export interface TravelEvent {
  kind: TravelEventKind;
  hex: Hex;
  atSecs: number;
  /** What it's tied to: a wilderness site's slug, or `nemesis:<id>`. */
  anchor: string;
  anchorName: string;
  /** True when the site was placed on the map for this event. */
  anchorCreated: boolean;
  /** Who's met, as a type the DM names ("goblinoids", "a lone traveller"). */
  actor: string;
  /** Why they're here (the category — the DM writes the specifics). */
  motive: string;
  stealthDc: number;
  signs: TravelEventSign[];
  /** Hostile events only. */
  outcome?: TravelEventOutcome | undefined;
  /** A fight has broken out over it — the DM stops setting it up and plays the aftermath and hook. */
  fought?: boolean | undefined;
}

/** Everything terrain depends on besides the seed and roads. Sent to clients for every location,
 * hidden ones included (no name or kind), so their map matches the server's. */
export interface TerrainAnchor { hex: Hex; terrain?: LandTerrain | undefined; water?: WaterHint | undefined }

/** `landmass` (landmassOf(seed), for a map with `world`): ocean and the heat map's terrain instead of
 * the old unbounded noise. */
export interface TerrainInput extends Pick<WorldMapState, "painted" | "blank" | "climate"> { seed: string; anchors: TerrainAnchor[]; roads: string[]; landmass?: Landmass | undefined }

// ── Hex maths ────────────────────────────────────────────────────────────────

export const hexKey = (h: Hex): string => `${h.q},${h.r}`;
export const parseHexKey = (k: string): Hex => { const [q, r] = k.split(",").map(Number); return { q: q!, r: r! }; };
export const hexEquals = (a: Hex, b: Hex): boolean => a.q === b.q && a.r === b.r;

const DIRECTIONS: Hex[] = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];
export const hexNeighbours = (h: Hex): Hex[] => DIRECTIONS.map(d => ({ q: h.q + d.q, r: h.r + d.r }));

export function hexDistance(a: Hex, b: Hex): number {
  const dq = a.q - b.q, dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** Centre of a hex in pixels, for a hex of the given size (centre to corner). */
export function hexToPixel(h: Hex, size: number): { x: number; y: number } {
  return { x: size * Math.sqrt(3) * (h.q + h.r / 2), y: size * 1.5 * h.r };
}

export function pixelToHex(x: number, y: number, size: number): Hex {
  const q = (Math.sqrt(3) / 3 * x - y / 3) / size;
  const r = (2 / 3 * y) / size;
  // Cube rounding: round all three, then fix the one with the largest rounding error.
  const s = -q - r;
  let rq = Math.round(q), rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return { q: rq + 0, r: rr + 0 };
}

// ── Seeded randomness ────────────────────────────────────────────────────────

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** mulberry32 — a deterministic [0,1) generator from a string seed. */
export function seededRandom(seed: string): () => number {
  let a = hashString(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle into a new array, driven by `roll` (seededRandom for determinism, Math.random otherwise). */
export const shuffle = <T>(xs: readonly T[], roll: () => number): T[] => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(roll() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };

// ── Terrain ──────────────────────────────────────────────────────────────────

// Noise runs in "hex space" (hex centres at unit size) so features aren't skewed by axial coords.
export const hexSpace = (h: Hex) => ({ x: h.q + h.r / 2, y: h.r * (Math.sqrt(3) / 2) });

interface Blob { x: number; y: number; radius: number }

const CHUNK = 24;          // hex-space units per background-water chunk
const MAX_BG_RADIUS = 9;   // < CHUNK, so a point only needs its own and the 8 surrounding chunks
const WOBBLE = 0.25;       // how far a blob's shore strays from a circle, as a fraction of its radius

/** Returns a terrain lookup for one map. Build once per map state and reuse — it holds the noise
 * functions and caches background water per chunk. */
export function createTerrain({ seed, anchors, roads, landmass, painted = {}, blank, climate }: TerrainInput): TerrainAt {
  const elevation = createNoise2D(seededRandom(`${seed}:elevation`));
  const moisture = createNoise2D(seededRandom(`${seed}:moisture`));
  const shore = createNoise2D(seededRandom(`${seed}:shore`));
  const anchorAt = new Map(anchors.map(a => [hexKey(a.hex), a]));
  // A place with no water hint keeps its neighbours dry too — otherwise a neighbouring town's coast
  // can swallow everything round it and leave it an unreachable island.
  const dry = new Set(anchors.filter(a => !a.water).flatMap(a => hexNeighbours(a.hex).map(hexKey)));
  const roadSet = new Set(roads);
  const anchorPoints = anchors.map(a => hexSpace(a.hex));

  // A coast/lake location gets a body of water beside it, facing whichever way leaves the most room
  // from every dry location (seeded tie-break), shrunk if even that would reach one — so one town's
  // sea never swallows the country round its neighbour.
  const dryPoints = anchors.filter(a => !a.water).map(a => hexSpace(a.hex));
  // With a landmass the sea is real, so a coast place stands on its shore (placement puts it there) —
  // only lakes are carved.
  // A river place needs no carving: placement put it beside a river (none on maps without continents).
  const required: Blob[] = anchors.filter(a => a.water && a.water !== "river" && !(landmass && a.water === "coast")).map(a => {
    const rand = seededRandom(`${seed}:water:${hexKey(a.hex)}`);
    let radius = a.water === "coast" ? 7 + rand() * 5 : 2 + rand();
    const p = hexSpace(a.hex);
    const centreAt = (angle: number, rad: number) => ({ x: p.x + Math.cos(angle) * rad * 0.9, y: p.y + Math.sin(angle) * rad * 0.9 });
    const clearance = (c: { x: number; y: number }, rad: number) =>
      Math.min(Infinity, ...dryPoints.map(d => Math.hypot(d.x - c.x, d.y - c.y) - rad * (1 + WOBBLE)));
    const offset = rand() * Math.PI * 2;
    const angles = Array.from({ length: 12 }, (_, i) => offset + (i / 12) * Math.PI * 2);
    const angle = angles.reduce((best, t) => clearance(centreAt(t, radius), radius) > clearance(centreAt(best, radius), radius) ? t : best);
    while (radius > 1.5 && clearance(centreAt(angle, radius), radius) < 2) radius -= 0.5;
    return { ...centreAt(angle, radius), radius };
  });

  // Background lakes and seas, one chance per chunk, so the world never runs out. A blob that
  // would reach any location is dropped rather than drowning it.
  const rivers = landmass ? riversOf(landmass) : undefined;
  // A lake touching a river could join two river systems (or a river and the sea) and cut the land in
  // two — rivers are crossed only at bridges — so a background lake never touches one.
  const touchesRiver = (b: Blob) => {
    if (!rivers) return false;
    const c = pixelToHex(b.x, b.y, 1 / Math.sqrt(3)), reach = Math.ceil(b.radius * (1 + WOBBLE)) + 1;
    for (let dq = -reach; dq <= reach; dq++) for (let dr = -reach; dr <= reach; dr++) {
      const h = { q: c.q + dq, r: c.r + dr }, p = hexSpace(h);
      if (hexDistance(h, c) <= reach && inBlob(b, p.x, p.y) && hexNeighbours(h).some(n => rivers.between(h, n))) return true;
    }
    return false;
  };
  const chunkCache = new Map<string, Blob | null>();
  const chunkBlob = (cx: number, cy: number): Blob | null => {
    const key = `${cx},${cy}`;
    if (chunkCache.has(key)) return chunkCache.get(key)!;
    const rand = seededRandom(`${seed}:chunk:${key}`);
    let blob: Blob | null = null;
    if (rand() < 0.3) {
      const radius = 3 + rand() * (MAX_BG_RADIUS - 3);
      const b = { x: (cx + rand()) * CHUNK, y: (cy + rand()) * CHUNK, radius };
      const reach = radius * (1 + WOBBLE) + 2;
      if (!anchorPoints.some(p => Math.hypot(p.x - b.x, p.y - b.y) < reach) && !touchesRiver(b)) blob = b;
    }
    chunkCache.set(key, blob);
    return blob;
  };

  const inBlob = (b: Blob, x: number, y: number) =>
    Math.hypot(x - b.x, y - b.y) < b.radius * (1 + WOBBLE * shore(x * 0.25, y * 0.25));

  const fbm = (n: NoiseFunction2D, x: number, y: number) => n(x * 0.05, y * 0.05) * 0.7 + n(x * 0.15, y * 0.15) * 0.3;

  // Land under a hex: the landmass's heat map, or the old noise. A place or road the landmass puts at
  // sea (it never should) stays plains rather than water.
  // Memoised: routing asks for the same hexes over and over, and a landmass sample is the slow part.
  const landmassMemo = new Map<string, { terrain: LandTerrain | "water"; s: LandSample }>();
  const groundAt = (h: Hex) => {
    const k = hexKey(h);
    let g = landmassMemo.get(k);
    if (g === undefined) { const s = landmass!.sample(h); g = { terrain: s.owner ? landTerrain(s) : "water", s }; landmassMemo.set(k, g); }
    return g;
  };
  const landmassAt = (h: Hex) => groundAt(h).terrain;
  const land = (h: Hex, x: number, y: number): LandTerrain => {
    if (!landmass) return landAt(fbm(elevation, x, y), fbm(moisture, x, y));
    const t = landmassAt(h);
    return t === "water" ? "plains" : t;
  };

  // Where low, gentle land (plains, forest) meets the sea it's beach; hills and mountains there are
  // cliffs and bog is salt marsh, so they stay what they are. Sea only — lake shores aren't beaches.
  // A slow noise leaves about a third of the low coast as grassy or wooded shore, in long stretches,
  // so the coastline isn't one unbroken ring of sand.
  const sand = createNoise2D(seededRandom(`${seed}:sand`));
  const beachOr = (h: Hex, t: LandTerrain): Terrain => {
    if (!landmass || (t !== "plains" && t !== "forest")) return t;
    const { x, y } = hexSpace(h);
    if (sand(x / 18 + 11.3, y / 18 + 4.7) < -0.3) return t;
    return hexNeighbours(h).some(n => landmassAt(n) === "water") ? "beach" : t;
  };

  const terrainAt = (h: Hex, roaded = true): Terrain => {
    const anchor = anchorAt.get(hexKey(h));
    const { x, y } = hexSpace(h);
    const paint = painted[hexKey(h)];
    // A road runs through a place too: a town or ruin on one costs the road's hours, not its terrain's.
    if (roaded && roadSet.has(hexKey(h))) return "road";
    if (anchor) return anchor.terrain ?? (paint && paint !== "water" ? paint : blank ? "plains" : land(h, x, y));
    if (paint) return paint;
    if (blank) return "water";
    if (landmass && landmassAt(h) === "water") return "water";
    if (dry.has(hexKey(h))) return beachOr(h, land(h, x, y));
    if (required.some(b => inBlob(b, x, y))) return "water";
    const cx = Math.floor(x / CHUNK), cy = Math.floor(y / CHUNK);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const b = chunkBlob(cx + dx, cy + dy);
      if (b && inBlob(b, x, y)) return "water";
    }
    return beachOr(h, land(h, x, y));
  };
  // Old maps without a landmass have no climate, so no snow. A place pinned to lower ground than the
  // land under it (a town on a mountain hex) sits in a valley, out of the cold of the heights.
  const hasPaint = Object.keys(painted).length > 0;
  const snowy = (h: Hex) => {
    if (terrainAt(h) === "water") return false;
    if (blank) return hasPaint && isSnowy({ owner: "painted", heat: climateHeat(latitudeHeat(painted, h), climate) });
    if (!landmass) return false;
    const { s } = groundAt(h), forced = anchorAt.get(hexKey(h))?.terrain;
    return isSnowy({ owner: s.owner, heat: climateHeat(forced && forced !== "mountain" ? s.lowHeat : s.heat, climate) });
  };
  const river = (a: Hex, b: Hex) => !rivers || terrainAt(a) === "water" || terrainAt(b) === "water" ? 0 : rivers.between(a, b);
  const isRoad = (h: Hex) => roadSet.has(hexKey(h));
  const roadOrPlace = (h: Hex) => isRoad(h) || anchorAt.has(hexKey(h));
  const crosses = (a: Hex, b: Hex) => !river(a, b) || (isRoad(a) && roadOrPlace(b)) || (isRoad(b) && roadOrPlace(a));
  const under = (h: Hex) => terrainAt(h, false);
  return Object.assign((h: Hex) => terrainAt(h), { snowy, river, crosses, under });
}

function landAt(e: number, m: number): LandTerrain {
  if (e > 0.55) return "mountain";
  if (e > 0.3) return "hills";
  if (m > 0.35) return "forest";
  if (m < -0.45 && e < -0.2) return "bog";
  return "plains";
}

/** One anchor per placed hex. Regions are areas, not places, so they don't shape terrain, and nor
 * do places added in play (see addedInPlay); places sharing a hex (an inn inside its town) merge,
 * so the town's water hint isn't cancelled out. */
export function terrainAnchors(state: WorldMapState): TerrainAnchor[] {
  const byHex = new Map<string, TerrainAnchor>();
  for (const l of Object.values(state.locations)) {
    if (l.kind === "region" || l.addedInPlay) continue;
    const a = byHex.get(hexKey(l.hex)) ?? { hex: l.hex };
    // Maps saved when snow was a terrain (2026-11-01) can carry one — it's dropped, the climate snows on its own.
    const terrain = (LAND_TERRAINS as readonly string[]).includes(l.terrain ?? "") ? l.terrain : undefined;
    byHex.set(hexKey(l.hex), { hex: l.hex, terrain: a.terrain ?? terrain, water: a.water ?? l.water });
  }
  return [...byHex.values()];
}

// ── Routing ──────────────────────────────────────────────────────────────────

export interface Route { hexes: Hex[]; hours: number }

/** Cheapest route by travel hours, excluding the start hex, entering each hex costs its terrain's
 * terrainHours. Rivers are crossed only at bridges — unless `bridgeHours` is set (planning roads at
 * generation), when any crossing is allowed at that extra cost, so roads cross as rarely as they can.
 * Null when the target is water or nothing reaches it within the search budget. */
export function findRoute(terrainAt: TerrainAt, from: Hex, to: Hex, maxExpanded = 20000, bridgeHours?: number): Route | null {
  if (terrainAt(to) === "water") return null;
  if (hexEquals(from, to)) return { hexes: [], hours: 0 };
  const cost = new Map<string, number>([[hexKey(from), 0]]);
  const prev = new Map<string, Hex>();
  // Heuristic: a road hex (1h) is the cheapest possible step, so distance never overestimates.
  const heap = new MinHeap<Hex>();
  heap.push(from, hexDistance(from, to));
  let expanded = 0;
  while (heap.size && expanded++ < maxExpanded) {
    const cur = heap.pop()!;
    const curKey = hexKey(cur);
    if (hexEquals(cur, to)) {
      const hexes: Hex[] = [];
      for (let h: Hex | undefined = cur; h && !hexEquals(h, from); h = prev.get(hexKey(h))) hexes.unshift(h);
      return { hexes, hours: cost.get(curKey)! };
    }
    for (const n of hexNeighbours(cur)) {
      const t = terrainAt(n);
      if (t === "water") continue;
      const bridge = terrainAt.crosses(cur, n) ? 0 : bridgeHours;
      if (bridge === undefined) continue;
      const c = cost.get(curKey)! + terrainHours(t, terrainAt.snowy(n)) + bridge;
      const nKey = hexKey(n);
      if (c < (cost.get(nKey) ?? Infinity)) {
        cost.set(nKey, c);
        prev.set(nKey, cur);
        heap.push(n, c + hexDistance(n, to));
      }
    }
  }
  return null;
}

/** Total hours for a given hex-by-hex route, or null if it isn't a connected land path from `from`. */
export function routeHours(terrainAt: TerrainAt, from: Hex, hexes: Hex[]): number | null {
  let hours = 0, cur = from;
  for (const h of hexes) {
    const t = terrainAt(h);
    if (hexDistance(cur, h) !== 1 || t === "water" || !terrainAt.crosses(cur, h)) return null;
    hours += terrainHours(t, terrainAt.snowy(h));
    cur = h;
  }
  return hours;
}

export class MinHeap<T> {
  private items: Array<{ v: T; p: number }> = [];
  get size() { return this.items.length; }
  push(v: T, p: number) {
    const a = this.items;
    a.push({ v, p });
    for (let i = a.length - 1; i > 0;) {
      const up = (i - 1) >> 1;
      if (a[up]!.p <= a[i]!.p) break;
      [a[up], a[i]] = [a[i]!, a[up]!];
      i = up;
    }
  }
  pop(): T | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l]!.p < a[m]!.p) m = l;
        if (r < a.length && a[r]!.p < a[m]!.p) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top?.v;
  }
}

// ── Regions and visibility ───────────────────────────────────────────────────

/** Max hexes from a region's centre it can claim — beyond every region is uncharted wilds. */
export const REGION_RADIUS = 20;

/** Clipped Voronoi: the nearest region centre within REGION_RADIUS, or null. */
export function regionAt(state: WorldMapState, h: Hex): string | null {
  let best: string | null = null, bestD = REGION_RADIUS + 1;
  for (const [slug, l] of Object.entries(state.locations)) {
    if (l.kind !== "region") continue;
    const d = hexDistance(l.hex, h);
    if (d < bestD) { best = slug; bestD = d; }
  }
  return best;
}

/** A world-map destination, excluding regions and interiors of settlements. */
export function isWorldMapPoint(state: Pick<WorldMapState, "locations">, slug: string): boolean {
  const location = state.locations[slug];
  if (!location || location.kind === "region") return false;
  if (location.kind === "settlement") return true;
  const seen = new Set<string>([slug]);
  for (let parent = location.parent; parent; parent = state.locations[parent]?.parent) {
    if (seen.has(parent)) return false;
    seen.add(parent);
    if (state.locations[parent]?.kind === "settlement") return false;
  }
  return true;
}

/** Slugs of not-yet-revealed locations on or next to a hex — what the party lights by standing
 * there. Concealed places (caves, treasure…) never light this way — only by searching. */
export function unrevealedAround(state: WorldMapState, h: Hex): string[] {
  return Object.entries(state.locations)
    .filter(([, l]) => !l.revealed && !isConcealed(l) && hexDistance(l.hex, h) <= 1)
    .map(([slug]) => slug);
}

/** Slugs of concealed, not-yet-revealed locations on a hex — what searching it turns up. A `concealed` place (a missive address) has to be heard of instead. */
export function hiddenAt(state: WorldMapState, h: Hex): string[] {
  return Object.entries(state.locations)
    .filter(([, l]) => !l.revealed && !l.concealed && isConcealed(l) && hexEquals(l.hex, h))
    .map(([slug]) => slug);
}

export const marchUsed = (state: { marchHours?: WorldMapState["marchHours"] }, track: GroupColor): number => state.marchHours?.[track] ?? 0;

/** The settlement a track is inside, or undefined. A track that hasn't moved yet (no hex of its
 * own) is wherever the first track is — same fallback as the api's trackHex. */
export const trackTown = (state: { groupHexes: WorldMapState["groupHexes"]; towns?: WorldMapState["towns"] }, track: GroupColor): string | undefined =>
  state.towns?.[state.groupHexes[track] ? track : PERMANENT_GROUP_TRACKS[0]!];

export const isVisibleLocation = (l: MapLocation): boolean => l.revealed || l.known;

/** A port: a coastal settlement ships sail from. */
export const isPort = (l: Pick<MapLocation, "kind" | "type" | "water">): boolean => l.kind === "settlement" && (l.type === "port" || l.water === "coast");

/** What a player's browser gets: terrain inputs for the whole map, but only the locations they can
 * see — hidden places never leave the server, only their anonymous terrain anchor does. */
export interface PlayerWorldMap {
  marches?: WorldMapState["marches"] | undefined;
  seed: string;
  anchors: TerrainAnchor[];
  roads: string[];
  locations: Record<string, MapLocation>;
  groupHexes: WorldMapState["groupHexes"];
  marchHours: NonNullable<WorldMapState["marchHours"]>;
  towns: NonNullable<WorldMapState["towns"]>;
  world?: WorldInfo | undefined;
  voyage?: Voyage | undefined;
  painted?: WorldMapState["painted"];
  blank?: WorldMapState["blank"];
  climate?: WorldMapState["climate"];
}

export function playerWorldMap(state: WorldMapState): PlayerWorldMap {
  return {
    marches: state.marches,
    seed: state.seed,
    anchors: terrainAnchors(state),
    roads: state.roads,
    locations: Object.fromEntries(Object.entries(state.locations).filter(([, l]) => isVisibleLocation(l))),
    groupHexes: state.groupHexes,
    marchHours: state.marchHours ?? {},
    towns: state.towns ?? {},
    ...(state.world ? { world: state.world } : {}),
    ...(state.painted ? { painted: state.painted } : {}),
    ...(state.blank ? { blank: state.blank } : {}),
    ...(state.climate ? { climate: state.climate } : {}),
    // The day's event stays server-side — the DM reveals it in play.
    ...(state.voyage ? { voyage: (({ event: _event, ...v }) => v)(state.voyage) } : {}),
  };
}

export interface PlaceRef { slug: string; name: string }

/** A place's (or region's) panel on the world map — only what players may know. */
export interface LocationDetail extends PlaceRef {
  kind: LocationKind;
  visited: boolean;
  description: string;
  /** What's happened here so far (the location's Session Notes). */
  sessionNotes: string;
  parent?: PlaceRef;
  region?: PlaceRef;
  children: Array<PlaceRef & { visited: boolean }>;
  npcs: Array<PlaceRef & { role?: string }>;
  quests: Array<Pick<Quest, "id" | "name" | "status" | "description">>;
  notes: NotePayload[];
}

/** A route a player has drawn but not yet committed, shown to their whole group. Empty `hexes` clears it. */
export interface RoutePreview { player: string; track: GroupColor; hexes: Hex[]; hours: number }
