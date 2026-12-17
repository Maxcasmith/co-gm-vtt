// The GM's town editor (docs/CO-GM.md, chunk 4b): one batch of changes to a town's town-maps/<slug>.json, applied
// whole or refused whole (api coGm/townEdit.ts). Points are town-map metres from the town's centre, +y south.
import type { PoiMark, TownPoint } from "../townMap.ts";

/** A building's footprint: centre, size (metres) and angle (radians) — TownBuilding's own shape. */
export interface TownBox { x: number; y: number; w: number; h: number; a: number }

/** The town's drawn lines: main streets, side lanes, wall runs and water (a closed polygon). */
export const TOWN_LINES = ["street", "lane", "wall", "water"] as const;
export type TownLine = (typeof TOWN_LINES)[number];

export type TownOp =
  /** A new building, or building `at` moved, resized or turned. */
  | { op: "building"; box: TownBox; at?: number | undefined }
  | { op: "unbuild"; at: number }
  | { op: "line"; kind: TownLine; points: TownPoint[] }
  | { op: "unline"; kind: TownLine; at: number }
  /** A new gate, or gate `at` moved. `toward`: where its road leads ("north", "the coast road"). */
  | { op: "gate"; x: number; y: number; toward: string; at?: number | undefined }
  | { op: "ungate"; at: number }
  /** A point of interest — a well, a bell on a post — a small spot in the street. Players see it once it's a place. */
  | { op: "poi"; mark: PoiMark; x: number; y: number }
  /** One of the GM's places put in building `at` (pinned inside the town if it isn't yet), or taken out (null). */
  | { op: "assign"; at: number; place: string | null }
  /** Try `n` of building `at`'s rolled premise (gm/town/:slug/premise), accepted: made a place and put in it. */
  | { op: "premise"; at: number; n: number }
  /** Building `at` made a home of its own: a place named by its address ("3 Mill Street"), put in it. Its people are
   * placed there with gm:town:resident. */
  | { op: "house"; at: number }
  /** An NPC's token stood in the street, or moved there (off every other map: api coGm/npcTokens.ts). */
  | { op: "npc"; npc: string; x: number; y: number }
  | { op: "npc:hide"; npc: string; hidden: boolean }
  | { op: "unnpc"; npc: string }
  /** Everything drawn gone but the gates. */
  | { op: "clear" };

/** A settlement the GM has (docs/CO-GM.md, Settlements): a place with a town map, or one pinned as a settlement on the
 * world map. Off the map until the GM pins it there. */
export interface GmSettlement {
  slug: string; name: string; pinned: boolean;
  /** The party knows of it from the start: pinned, players see it on the world map. */
  visible: boolean;
}
