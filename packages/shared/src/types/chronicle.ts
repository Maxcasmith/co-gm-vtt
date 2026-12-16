import type { GmTreeItem } from "./gmFolders.ts";

// The Chronicle (docs/CO-GM.md "Chronicle"): the GM seat's read-only view of the campaign's records as linked pages,
// and the graph of how they connect. Built by api coGm/chronicle.ts from what's already on file; nothing is stored.

export const CHRONICLE_KINDS = ["npc", "faction", "location", "nemesis", "hero", "quest", "session"] as const;
export type ChronicleKind = (typeof CHRONICLE_KINDS)[number];

/** One page's address and name. `id`: an entity's slug, a hero's character id, a quest's id, a session's archive name. */
export interface ChronicleRef {
  kind: ChronicleKind;
  id: string;
  name: string;
}

/** A run of text with the pages it names marked, in order: plain text, or a link to another page. */
export type ChronicleText = Array<string | ChronicleRef>;

export type ChronicleBlock =
  | { type: "paragraph"; text: ChronicleText }
  | { type: "list"; items: ChronicleText[] };

export interface ChronicleSection {
  title: string;
  blocks: ChronicleBlock[];
}

/** A link between two pages, and why: "faction", "connection", "mentioned", "bound to"… */
export interface ChronicleLink {
  ref: ChronicleRef;
  why: string;
}

export interface ChroniclePage {
  ref: ChronicleRef;
  /** Short labelled facts at the top: status, faction, deaths, score… */
  facts: Array<[string, string]>;
  sections: ChronicleSection[];
  /** The pages this one points at. */
  links: ChronicleLink[];
  /** The pages that point at this one. */
  backlinks: ChronicleLink[];
  /** Where the GM edits it: a folder-tree item (people, factions, settlements, points of interest), or "quest". */
  edit?: GmTreeItem | { kind: "quest"; id: string };
}

export interface ChronicleEdge {
  from: string;
  to: string;
  why: string;
}

/** Every page, and every link between two of them. A node's key is `<kind>/<id>`, as `chronicleKey` makes it. */
export interface ChronicleIndex {
  pages: ChronicleRef[];
  edges: ChronicleEdge[];
}

export const chronicleKey = (ref: Pick<ChronicleRef, "kind" | "id">) => `${ref.kind}/${ref.id}`;
