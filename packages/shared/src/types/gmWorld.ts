import type { ItemDesign } from "./magicItems.ts";
// A co-GM game's world editors (docs/CO-GM.md, chunk 3): the GM writes the same entity files the Planning VDM writes
// (api worldGenCore.ts), through forms whose fields are the profile's lines. Anything a form has no field for is kept
// as it was (`extra`, `dmNotes`), so opening a VDM-made entity and saving it loses nothing.

export const GM_WORLD_KINDS = ["npc", "faction", "location"] as const;
export type GmWorldKind = (typeof GM_WORLD_KINDS)[number];

/** An NPC's profile lines. `foundAt` and `faction` are as written: a place's slug, a faction's name. */
export interface GmNpcForm {
  name: string; role: string; race: string; gender: string; occupation: string; foundAt: string;
  personality: string; motivation: string; secret: string; faction: string; crossFactionTie: string;
  /** Profile lines the form has no field for (added in play: a missive, another place), kept verbatim. */
  extra: string;
  /** Their picture: a face from the face sets (npcPortrait.ts) or one the GM uploaded (gm/uploads). Kept in the entity's
   * meta.json, not the profile. Unset on save keeps it; "" drops an upload for a face again. */
  portrait?: string | undefined;
}
/** A faction's profile: its region and seat are location slugs. */
export interface GmFactionForm {
  name: string; description: string; region: string; seat: string; goals: string; methods: string; extra: string;
  /** Its colour on the world map's Factions layer, `#rrggbb`; unset, one picked from its slug. Kept in the entity's
   * meta.json, not the profile: never a line the models read. */
  colour?: string | undefined;
}
/** A place: `in` is its parent's slug, `people` NPC slugs. `dmNotes` keeps the DM Notes lines the form has no field for. */
export interface GmPlaceForm { name: string; description: string; kind: string; in: string; people: string[]; dmNotes: string }

export type GmWorldForm = GmNpcForm | GmFactionForm | GmPlaceForm;
export interface GmFormOf { npc: GmNpcForm; faction: GmFactionForm; location: GmPlaceForm }

/** Each kind's text fields, in the editor's order (a place's `people` is a list beside them). */
export const GM_WORLD_FIELDS: { [K in GmWorldKind]: readonly (keyof GmFormOf[K] & string)[] } = {
  npc: ["name", "role", "race", "gender", "occupation", "foundAt", "personality", "motivation", "secret", "faction", "crossFactionTie", "extra"],
  faction: ["name", "description", "region", "seat", "goals", "methods", "extra"],
  location: ["name", "description", "kind", "in", "dmNotes"],
};
/** An empty form of this kind. */
export function blankWorldForm<K extends GmWorldKind>(kind: K): GmFormOf[K] {
  const form: Record<string, unknown> = Object.fromEntries(GM_WORLD_FIELDS[kind].map(k => [k, ""]));
  if (kind === "location") form.people = [];
  return form as unknown as GmFormOf[K];
}

/** One entity as the editor holds it: its form, and its free notes (the entity's notes part). */
export interface GmWorldEntity<K extends GmWorldKind = GmWorldKind> { kind: K; slug: string; form: GmFormOf[K]; notes: string }
export interface GmWorldListing {
  kind: GmWorldKind; slug: string; name: string;
  /** A place's `in`: the slug of the place it sits inside, when it has one. */
  in?: string;
  /** A person's role, faction and face (their portrait URL), for the NPCs tab's grid. */
  role?: string;
  faction?: string;
  portrait?: string;
  /** A person's Found at: the place they're placed in (a settlement's building, in its town editor). */
  foundAt?: string;
  /** A faction's chosen colour (GmFactionForm.colour). */
  colour?: string;
}

/** world.md's sections, in order (the world passes write them). */
export const LORE_SECTIONS = ["Overview", "Current State", "Hooks", "History", "Trade Routes", "Countdown"] as const;
export type LoreSection = (typeof LORE_SECTIONS)[number];

/** What a player may see in their codex: an entity (`npc/<slug>`) or a lore section (`lore/<section>`) the GM revealed
 * to them. Only a profile's public lines are ever sent — never a secret, motivation or DM notes. */
export type CodexKey = `${GmWorldKind}/${string}` | `lore/${LoreSection}`;
export interface CodexEntry { key: CodexKey; kind: GmWorldKind | "lore"; name: string; lines: { label: string; text: string }[]; portrait?: string }
/** codex.json: each key's players (character names) who know it. */
export type CodexReveals = Partial<Record<CodexKey, string[]>>;

/** The world editors' AI helpers: a whole entry from the GM's idea, the empty fields of the open one, a faction's people. */
/** `places`: a few places inside a saved place (the world map's settlements in a region, sites near a town). */
/** whole: one from an idea; fill: the open one's empty fields; field: one field of it again; factionNpcs: a faction's people;
 * people: a group from an idea; rival: a faction against the open one; places: places inside a place. */
export const GM_WORLD_AI_PARTS = ["whole", "fill", "field", "factionNpcs", "people", "rival", "places"] as const;
export type GmWorldAiPart = (typeof GM_WORLD_AI_PARTS)[number];

// ── The GM's magic items (chunk 3b): designs built from parts like the players' (types/magicItems.ts), kept in the
// game's library with no price and no point cap, and handed out with gm:give.
export interface GmMagicItem { id: string; design: ItemDesign }
export interface GmMagicItemEntry { id: string; name: string; points: number }
