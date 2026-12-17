// A settlement's town map: a reference picture, not a grid. Laid out once from the settlement's
// places (hubs) and saved whole (`town-maps/<slug>.json`), so it never changes under the players.
// Units are metres-ish, origin at the town centre, +y south.
import type { LandTerrain } from "./worldMap.ts";

/** Half-widths of a main street and a lane, in metres — the layout keeps buildings clear of them
 * and the map inks them at exactly this width. */
export const TOWN_STREET_HALF = 4;
export const TOWN_LANE_HALF = 2.5;

export type TownTier = "capital" | "city" | "town";

export interface TownPoint { x: number; y: number }

export function pointInPolygon(p: TownPoint, poly: TownPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from `p` to the segment ab. */
const COMPASS = ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"];

/** Eight-way compass heading of a screen-space offset (north is up, so dy grows southward). */
export function compassHeading(dx: number, dy: number): string {
  return COMPASS[(Math.round(Math.atan2(-dy, dx) / (Math.PI / 4)) + 8) % 8]!;
}

export function segmentDistance(p: TownPoint, a: TownPoint, b: TownPoint): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** A point of interest's marker icon (docs/GLOSSARY.md "Point of interest"): a small thing to explore, not a building. */
export const POI_MARKS = ["well", "bell", "shrine", "other"] as const;
export type PoiMark = (typeof POI_MARKS)[number];

/** A rotated rectangle — centre, size, angle in radians. `place` = the hub (location slug) in it.
 * `way` = the index in `TownMap.ways` of the street or lane it stands on, `no` its house number there.
 * `poi` = a point of interest (a well, a bell on a post): a small spot on the street drawn as a marker, never a roof. */
export interface TownBuilding { x: number; y: number; w: number; h: number; a: number; place?: string; way?: number; no?: number; poi?: PoiMark }

/** A named way: a main street (street polylines chained straight on through their junctions) or a lane.
 * House numbers count along `path` from its first point, the end nearer the town centre. */
export interface TownWay { name: string; major: boolean; path: TownPoint[] }

/** Where a world-map road leaves town, `toward` a compass heading ("north-east"). */
export interface TownGate { x: number; y: number; toward: string }

/** One campaign's `town-maps/<slug>.json`. */
export interface TownMap {
  slug: string;
  name: string;
  tier: TownTier;
  seed: string;
  /** Rough extent from the centre — what the camera frames. */
  radius: number;
  /** Each hub's street junction — the tube-map stop the layout was built from. */
  hubs: Array<{ slug: string } & TownPoint>;
  /** Main streets, hub to hub and hub to gate — the tube lines, as polylines. */
  streets: TownPoint[][];
  /** Side lanes branching off the streets. */
  lanes: TownPoint[][];
  buildings: TownBuilding[];
  /** Every street and lane by name — set at layout, and once on load for towns saved before streets had names
   * (townAddresses.ts). Never renamed after. */
  ways?: TownWay[];
  /** Water polygons (sea, lake or river), closed. */
  water: TownPoint[][];
  /** Town wall, as runs of polyline — one closed loop (first point repeated last), or several runs
   * ending at the shore where the town meets the water. Cities and capitals only. */
  walls?: TownPoint[][];
  gates: TownGate[];
  /** Bumped each time the GM redraws the town (co-GM, api coGm/townEdit.ts) — what's cached from its shapes (its grid,
   * its drawn layers) is worked out again when it changes. */
  rev?: number;
  /** Where each character's token stands on the town's grid (townGrid.ts), by character name. */
  positions?: Record<string, { gx: number; gy: number }>;
  /** People the GM stood in the streets (co-GM, api coGm/npcTokens.ts), where in metres. Players get the ones not hidden
   * as TownState.figures, never this list. */
  npcs?: TownNpc[];
}

export interface TownNpc extends TownPoint { slug: string; hidden?: boolean }

/** What a player's browser gets: no seed, no hub junctions, and a building's `place` only when
 * that place is lit — hidden places never leave the server. An unlit point of interest keeps its entry (so building
 * indices match the server's grid) but the map draws nothing for a `poi` entry with no `place`. */
export interface PlayerTownMap extends Omit<TownMap, "seed" | "hubs" | "npcs"> {
  names: Record<string, string>;
  /** The land of the town's own world-map hex — sets the map's palette, and whether trees grow. */
  terrain: LandTerrain;
  /** That hex lies under snow — the snow palette. */
  snowy?: boolean | undefined;
  /** The place whose wall carries the missive board — only when the party can see that place. */
  board?: string | undefined;
}

/** A group's town, as its players see it: null when out in the world (or the town isn't laid out
 * yet). `hub` = the place they're at, if it's one of the town's. */
export interface TownState {
  town: PlayerTownMap | null;
  hub: string | null;
  /** People standing about in the streets right now (a world event's figures, the GM's NPC tokens): a token each, drawn like a player's.
   * `name` is theirs once the party has met them, "Someone" before; `portrait` their face, when they have one. */
  figures?: Array<{ name: string; portrait?: string | undefined; gx: number; gy: number }> | undefined;
}
