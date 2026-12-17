// The GM's folder tree (docs/CO-GM.md, Folders): one explorer over the game's scenes, NPCs, factions, settlements,
// points of interest and encounters. Folders are labels only — gm-folders.json says which folder each item shows in;
// nothing moves on disk. GM-only: players never get it.
import { isWorldMapPoint, type WorldMapState } from "../worldMap.ts";
import type { GmWorldListing } from "./gmWorld.ts";

/** What play writes, not the GM: listed and filed like the rest, but never made, renamed or deleted from the tree. Heroes
 * aren't listed: they're always on the Chronicle's graph. */
export const GM_RECORD_KINDS = ["nemesis", "quest", "session"] as const;
export type GmRecordKind = (typeof GM_RECORD_KINDS)[number];
export const GM_TREE_KINDS = ["scene", "npc", "faction", "settlement", "poi", "encounter", ...GM_RECORD_KINDS] as const;
export type GmTreeKind = (typeof GM_TREE_KINDS)[number];
export const isRecordKind = (kind: GmTreeKind): kind is GmRecordKind => (GM_RECORD_KINDS as readonly string[]).includes(kind);

/** One thing in the tree. `key` is `<kind>/<id>`: what gm-folders.json files it under. */
export interface GmTreeItem { key: string; kind: GmTreeKind; id: string; name: string }

/** gm-folders.json. `folders`: every folder's path, "Act 1/Ashford" style (empty ones too). `placed`: each item's
 * folder by key ('' the top, put there by the GM). `defaults`: where an item not in `placed` shows, by kind — the
 * folders made with the file (GM_TREE_DEFAULTS), followed as they're renamed; none (deleted), at the top. Unset on a
 * file from before them, or missing a kind added since: made on the next read. */
export interface GmFolders { folders: string[]; placed: Record<string, string>; defaults?: Partial<Record<GmTreeKind, string>> }

/** The folders every game starts with, one per kind: where its items show until the GM files them. */
export const GM_TREE_DEFAULTS: Record<GmTreeKind, string> = {
  scene: "Scenes", npc: "NPCs", faction: "Factions", settlement: "Settlements", poi: "Points of Interest", encounter: "Encounters",
  nemesis: "Nemeses", quest: "Quests", session: "Sessions",
};

/** What `GET /gm/tree` sends: the folders, every item in the game with the folder it's in ('' the top), and each kind's
 * own folder (GmFolders `defaults`). */
export interface GmTree { folders: string[]; items: (GmTreeItem & { folder: string })[]; defaults?: GmFolders["defaults"] }

/** One change to the tree (`POST /gm/tree`). `rename` moves a folder too: its subfolders and items go with it. `rmdir`
 * hands what's inside up to the parent. `move` files an item under a folder ('' the top). */
export type GmFolderOp =
  | { op: "mkdir"; path: string }
  | { op: "rename"; from: string; to: string }
  | { op: "rmdir"; path: string }
  | { op: "move"; key: string; to: string };

/** Most characters in one folder's name, deepest nesting, most folders. */
export const GM_FOLDER_LIMITS = { name: 80, depth: 10, folders: 500 } as const;

/** A place that belongs to a settlement's town map, not the world map: pinned inside one, or (not pinned yet) written
 * as inside one, or inside such a place. */
export function inSettlement(map: Pick<WorldMapState, "locations"> | null, places: Pick<GmWorldListing, "slug" | "in">[], slug: string, seen = new Set<string>()): boolean {
  if (seen.has(slug)) return false;
  seen.add(slug);
  const pinned = map?.locations[slug];
  if (pinned) return pinned.kind !== "region" && !isWorldMapPoint(map!, slug);
  const parent = places.find(p => p.slug === slug)?.in;
  if (!parent) return false;
  return map?.locations[parent]?.kind === "settlement" || inSettlement(map, places, parent, seen);
}

/** The game's points of interest: places that aren't settlements and aren't inside one. */
export function pointsOfInterest<P extends Pick<GmWorldListing, "slug" | "in">>(map: Pick<WorldMapState, "locations"> | null, places: P[], settlements: { slug: string }[]): P[] {
  return places.filter(p => !settlements.some(s => s.slug === p.slug) && !inSettlement(map, places, p.slug));
}
