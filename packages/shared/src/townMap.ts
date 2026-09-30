// A settlement's town map: a reference picture, not a grid. Laid out once from the settlement's
// places (hubs) and saved whole (`town-maps/<slug>.json`), so it never changes under the players.
// Units are metres-ish, origin at the town centre, +y south.

/** Half-widths of a main street and a lane, in metres — the layout keeps buildings clear of them
 * and the map inks them at exactly this width. */
export const TOWN_STREET_HALF = 4;
export const TOWN_LANE_HALF = 2.5;

export type TownTier = "capital" | "city" | "town";

export interface TownPoint { x: number; y: number }

/** A rotated rectangle — centre, size, angle in radians. `place` = the hub (location slug) in it. */
export interface TownBuilding { x: number; y: number; w: number; h: number; a: number; place?: string }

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
  /** Water polygons (sea or lake), closed. */
  water: TownPoint[][];
  /** Town wall, as runs of polyline — one closed loop (first point repeated last), or several runs
   * ending at the shore where the town meets the water. Cities and capitals only. */
  walls?: TownPoint[][];
  gates: TownGate[];
}

/** What a player's browser gets: no seed, no hub junctions, and a building's `place` only when
 * that place is lit — hidden places never leave the server. */
export interface PlayerTownMap extends Omit<TownMap, "seed" | "hubs"> {
  names: Record<string, string>;
}

/** A group's town, as its players see it: null when out in the world (or the town isn't laid out
 * yet). `hub` = the place they're at, if it's one of the town's. */
export interface TownState { town: PlayerTownMap | null; hub: string | null }
