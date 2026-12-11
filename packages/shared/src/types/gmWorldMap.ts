// The GM's world map editor (docs/CO-GM.md, chunk 4a): one batch of changes to the game's map.json, applied whole or
// refused whole (api coGm/worldMapEdit.ts).
import type { WorldClimate } from "../climate.ts";
import type { Hex, LocationKind, PaintTerrain } from "../worldMap.ts";

export type WorldOp =
  | { op: "paint"; hexes: Hex[]; terrain: PaintTerrain }
  /** Back to what the land puts there (sea, on a blank map). */
  | { op: "erase"; hexes: Hex[] }
  | { op: "road"; hexes: Hex[]; on: boolean }
  /** Puts one of the GM's places (a location entity) on a hex, or moves or re-files it. `parent`: the place it's in
   * (a site's settlement, a settlement's region), itself on the map. `revealed`: lit on the players' map. */
  | { op: "pin"; slug: string; hex: Hex; kind: LocationKind; parent?: string | undefined; revealed?: boolean | undefined }
  | { op: "unpin"; slug: string }
  /** Puts back a place unpinned lately, as it was (Ctrl+Z): its record and what sat inside it, kept server-side. */
  | { op: "repin"; slug: string }
  /** Pins each place on the nearest free land around `near` (a place on the map), inside it. */
  | { op: "pinNear"; slugs: string[]; near: string; kind: LocationKind }
  | { op: "climate"; climate: WorldClimate }
  /** Paints a faction's territory (a faction entity's slug) over hexes, or lifts any faction off them (null). */
  | { op: "faction"; hexes: Hex[]; faction: string | null }
  /** Seeded land under the painting, from a fresh seed — no model call. */
  | { op: "seed" }
  /** A blank map again: sea everywhere, no paint and no roads. Places stay where they are. */
  | { op: "clear" };

/** Coldest and warmest a world's range may be set to, °C. */
export const CLIMATE_BOUNDS: [number, number] = [-60, 60];

/** Where the GM moves a party group (`gm:party:move`): onto any land hex (out of any town), to one of the map's places
 * (into its town if it's in one), or out of the town it's in, onto the town's hex. */
export type GmPartyTo = { hex: import("../worldMap.ts").Hex } | { place: string } | { out: true };
