import type { CreatureSize, CreatureType, EnemyAction, EnemyRole, EnemyStatBlock, Temperament } from "./combat.ts";
import type { DungeonClimax, DungeonPhase, DungeonStory, DungeonQuestline, FactCondition, RecordedFact } from "./threads.ts";
import type { EffectSpec, HookSpec } from "./spells.ts";
import type { AbilityKey } from "./character.ts";
import type { Condition } from "./conditions.ts";
import type { HazardCell } from "./dungeonHazards.ts";
import type { GenreSetting, GenreTone } from "./world.ts";
import type { ItemDocument } from "./items.ts";
import type { DungeonPuzzle } from "./puzzles.ts";
import { isTargetableObject, propBlocksMovement, propBlocksSight } from "./objects.ts";

// A coarse, fixed bucket sitting above the freeform `key` below — every room's material must be
// classified into one of these by the manifest LLM (same call, no extra request), so genre-scoped
// tile reuse (GenreTileMap) has a small closed set to key off instead of an ever-growing pile of
// freeform strings. Deliberately generous (cheaper to over-provide categories at tile-creation
// time than to under-provide and force a full new tileset generation later).
export const MATERIAL_CATEGORIES = [
  "wood", "stone", "brick", "cobblestone", "concrete", "metal", "dirt", "mud", "sand", "grass",
  "moss", "water", "ice", "snow", "glass", "fabric", "rope", "bone", "rubble", "lava", "ash",
  "tile", "carpet", "linoleum", "asphalt",
] as const;
export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

// setting -> tone -> material category -> (specific freeform material key -> storage-relative path
// to its tile folder, e.g. "tilesets/gothic-horror-d42fd63791/cracked-stone", plus the short visual
// description the material was drawn from, so the picking LLM can tell variants apart). App-wide (not per-campaign)
// — see api/storage.ts's readGenreTileMap/writeGenreTileMap and api/dungeon/tilesets.ts's
// ensureTilesetSupport, which writes into it on every successful generation (one entry per
// material actually used). Consulted by api/dungeon/manifest.ts to show the room-material LLM
// call the SPECIFIC existing variants for its genre (not just the coarse category), so it can pick
// whichever already-generated key is the closest fit — same "checks the horror map, finds only
// wood/iron, generates cobblestone; finds grey-stone too, reuses that" logic the feature is for.
export interface GenreTileEntry {
  path: string;
  description?: string;
}
export type GenreCategoryMap = Partial<Record<MaterialCategory, Record<string, GenreTileEntry>>>;
export type GenreTileMap = Partial<Record<GenreSetting, Partial<Record<GenreTone, GenreCategoryMap>>>>;

// A room's floor material is a free-text key + texture description the manifest LLM proposes per
// room (see api/dungeon/manifest.ts's collectDungeonMaterials) — not a fixed enum. This is the
// shared shape passed through the tileset-generation pipeline (api/dungeon/tilesets.ts). `category`
// is the coarse bucket above — always set by the manifest LLM alongside key/description.
export interface DungeonMaterialSpec {
  key: string;
  description: string;
  category: MaterialCategory;
  /** Generation-time only, never persisted on a Dungeon. Reuse of an already-generated material
   * (same key AND category in this campaign's genre bucket) is the default; this is the manifest
   * LLM's explicit opt-OUT — `false` forces fresh art for a key that already exists, for when it
   * wants a genuinely different look under the same name. See ensureTilesetSupport. */
  reuse?: boolean;
}

// A coarse, fixed bucket for prop nouns, exactly MATERIAL_CATEGORIES' role one level up: the
// closed set the prop-dressing LLM must classify every prop into, so the catalogue has a small
// navigable axis instead of one flat pile of freeform nouns. Chosen so a room's request actually
// narrows the catalogue — a walk-in freezer asks for `storage`+`machinery` and never sees
// `bedding`. That means splits that look pedantic are deliberate:
//   storage   = fixed furniture that holds things (shelf, cabinet, wardrobe, locker)
//   container = loose vessels that hold things (crate, barrel, chest, bucket)
//   appliance = shop/office/domestic boxes (vending machine, microwave, photocopier)
//   machinery = plant and industrial equipment (boiler, engine, valve manifold)
// `decor` is the deliberate catch-all and will drift largest — that's fine, it's the bucket a
// room asks for when it wants texture rather than a specific function.
export const PROP_CATEGORIES = [
  "seating", "surface", "storage", "container", "bedding", "lighting", "cooking", "plumbing",
  "appliance", "machinery", "vehicle", "signage", "decor", "structure", "remains", "vegetation",
  "ritual",
] as const;
export type PropCategory = (typeof PROP_CATEGORIES)[number];

// Where a prop belongs in its room, decided by the prop-dressing LLM and resolved into actual
// coordinates by api/dungeon/placer.ts. Replaces the old per-instance relX/relY: the model is bad
// at geometry and good at intent, so it states the intent and the placer — which can see the real
// wall cells — does the arithmetic. This is what makes a bed sit against a wall instead of
// floating mid-floor.
export const PROP_ZONES = ["wall", "corner", "centre", "floor"] as const;
export type PropZone = (typeof PROP_ZONES)[number];

// A dungeon-wide deduped prop (furniture/decor) type, mirroring DungeonMaterialSpec's role for
// floor textures. See api/dungeon/propDressing.ts (authoring), api/dungeon/propCatalogue.ts
// (reuse lookup), and api/dungeon/props.ts (sprite-atlas pipeline).
export interface PropSpec {
  /** The object concept, slugified — `crate`, `helm-console`, `wooden-pew`. Deliberately open
   * (no enum): vernacular is how a submarine's `bunk` stays distinct from a cabin's `straw-bed`,
   * and no fixed list survives contact with the long tail. Drift between near-identical spellings
   * is controlled by showing the model the nouns that already exist, not by constraining it. */
  noun: string;
  category: PropCategory;
  description: string;
  /**
   * Footprint in GRID CELLS, [x, y] — [1, 2] is one cell wide and two deep. Authored once per prop
   * TYPE, not per placement.
   *
   * Cells rather than feet on purpose. Feet had to be converted, and the conversion is where the
   * bugs lived: a 7ft truck rounded down to one 5ft cell, so the grid believed two fitted side by
   * side and the art overlapped. There is no rounding to get wrong here — what the model declares
   * is what gets stamped.
   *
   * Always given in the sprite's CANONICAL orientation (see PROP_ART_ORIENTATION): long axis
   * vertical. A prop placed facing east or west swaps the pair.
   */
  sizeXY: [number, number];
  /** The cover the object gives — see PropCover. Authored with the footprint; absent on props recorded before it existed. */
  cover?: PropCover;
  /** @deprecated Pre-`cover` entries recorded a height word. Read through propCover(), which converts. */
  coverHeight?: LegacyPropHeight;
  /** Light it gives off, in feet from its centre (a lit brazier, a lantern). Absent or 0 = none. See shared lights.ts emitters(). Authored with the footprint, per prop TYPE. */
  emission?: number;
}

// One room's request for a prop type it already named in PropSpec — how many, and where they go.
// `count` is what makes clutter affordable: 8 booths is one sprite and one extra token, where the
// old per-instance shape charged a full JSON object (description included) for every single one.
export interface RoomProp {
  noun: string;
  count: number;
  zone: PropZone;
}

// setting -> tone -> category -> noun -> the sprite drawn for that exact combination. App-wide,
// same shape and lifecycle as GenreTileMap above (see api/storage.ts's readPropCatalogue/
// writePropCatalogue and api/dungeon/propCatalogue.ts, which writes into it on every successful
// sprite generation and reads it to tell the prop-dressing LLM which nouns already have art).
//
// Tone is part of the key, not decoration: the same `table` is plain oak in fantasy/standard and
// splintered and blood-stained in modern/horror. The noun says WHAT the object is, the bucket says
// HOW it is drawn — which is also why the noun axis carries the vernacular (`helm-console` and
// `rocking-chair` are different objects, not two renderings of one).
export interface PropCatalogueEntry {
  path: string;
  description?: string;
  /** Footprint in grid cells, [x, y] — see PropSpec.sizeXY. */
  sizeXY?: [number, number];
  /** See PropSpec.cover. */
  cover?: PropCover;
  /** See PropSpec.emission. */
  emission?: number;
  /** @deprecated See PropSpec.coverHeight. */
  coverHeight?: LegacyPropHeight;
  /** @deprecated Pre-sizeXY entries recorded feet. Read through propSizeXY(), which converts. */
  widthFt?: number;
  depthFt?: number;
}
/**
 * The single orientation every prop sprite is drawn in, so placement can rotate them deterministically.
 *
 * Without one fixed convention a sprite's facing is whatever the image model felt like, and no
 * amount of rotation at draw time can correct for not knowing where it started. Stated here rather
 * than only inside the image prompt because the layout pass, the placer and the renderer all have
 * to assume the same thing.
 */
export const PROP_ART_ORIENTATION =
  'Draw the object with its LONG AXIS RUNNING VERTICALLY (top to bottom of the cell). Its back — the side '
  + 'that would stand against a wall — goes at the TOP, so the side a person approaches, sits at or uses '
  + 'faces the BOTTOM: a bed has its headboard at the top, a chair its backrest. The one exception is '
  + 'anything that travels — a cart, a vehicle, a boat — which points its front toward the TOP.';

/**
 * Categories whose objects hang on a wall rather than standing on the floor.
 *
 * Excluded from prop generation entirely. On a top-down map a wall-mounted object is seen edge-on or
 * not at all, so it reads as a sign lying flat on the floor — which is exactly how the OPEN signs and
 * the key hook board looked. Cutting them saves an image slot, prompt tokens and floor space, and
 * removes the one class of prop the overhead view can never render honestly.
 */
export const WALL_MOUNTED_CATEGORIES: readonly PropCategory[] = ['signage'];

export type PropRotation = 0 | 90 | 180 | 270;

/**
 * The cover a prop gives, 2024 PHB, and with it whether it can be walked through or seen through.
 * `none`: lies on the floor (a rug, a puddle, a floor sigil) — walk and see across it. `half`: waist-high
 * furniture or a lamp post (a table, crate, barrel) — walk over or round it, see over it, +2 AC and Dex
 * saves. `threeQuarters`: thick obstacles (a pillar, statue, wardrobe, shelving unit) — blocks movement,
 * you can still see round it, +5. `total`: completely conceals what is behind it (a shipping container,
 * a boulder) — blocks movement and sight, so nothing behind it can be attacked or can attack.
 * Authored once per prop TYPE with its footprint; objects.ts guesses from the name when it's missing.
 */
export const PROP_COVERS = ["none", "half", "threeQuarters", "total"] as const;
export type PropCover = (typeof PROP_COVERS)[number];

/** The height words props were recorded with before cover tiers; propCover() maps them across. */
export type LegacyPropHeight = "flat" | "low" | "tall" | "wall";

/** Footprint in cells for a catalogue entry, converting pre-sizeXY entries recorded in feet. */
export function propSizeXY(entry: Pick<PropCatalogueEntry, 'sizeXY' | 'widthFt' | 'depthFt'>): [number, number] | undefined {
  if (entry.sizeXY) return entry.sizeXY;
  if (entry.widthFt === undefined || entry.depthFt === undefined) return undefined;
  return [Math.max(1, Math.ceil(entry.widthFt / 5)), Math.max(1, Math.ceil(entry.depthFt / 5))];
}

export type PropCategoryMap = Partial<Record<PropCategory, Record<string, PropCatalogueEntry>>>;
export type PropCatalogue = Partial<Record<GenreSetting, Partial<Record<GenreTone, PropCategoryMap>>>>;

// setting -> tone -> type -> size -> template slug -> the reusable creature drawn for that bucket.
// Same lifecycle as PropCatalogue (api/storage.ts's readCreatureCatalogue/writeCreatureCatalogue,
// api/dungeon/creatureCatalogue.ts). A template is a canonical, complete stat block plus one portrait;
// encounters reuse it under their own display names ("Mechanic Zombie", "Waitress Husk") with tweaked
// numbers, so twenty flavours of zombie cost one portrait.
export interface CreatureTemplate {
  statBlock: EnemyStatBlock;
  /** Storage dir holding portrait_01.jpg — see creatureCatalogue.ts's templateDir. */
  path: string;
}
export type CreatureSizeMap = Partial<Record<CreatureSize, Record<string, CreatureTemplate>>>;
export type CreatureTypeMap = Partial<Record<CreatureType, CreatureSizeMap>>;
export type CreatureCatalogue = Partial<Record<GenreSetting, Partial<Record<GenreTone, CreatureTypeMap>>>>;

// species -> gender -> generated sets of 25 NPC faces (api/npcFaces.ts, the admin Faces page). A friendly
// humanoid NPC in a dungeon draws one face at random from its species and gender as its token.
export type NpcFaceGender = "Male" | "Female";
export interface NpcFaceSet {
  id: string;
  createdAt: number;
  /** The lineage it was drawn for (shared faceLineages: "Drow", or a dragon colour) — absent for a species without lineages. */
  subspecies?: string;
  /** File names still in the set, under storage npc-faces/<species>/<gender>/<id>/ — an erased face is dropped. */
  faces: string[];
}
export type NpcFaceMap = Record<string, Partial<Record<NpcFaceGender, NpcFaceSet[]>>>;

// The 3 curated, built-in packs — not an exhaustive list. DungeonStylePack is a free-form
// theme keyword (e.g. "gothic_horror"); anything outside this list is checked/generated
// on demand by the tileset pipeline (see api/dungeon/tilesets.ts).
export const DUNGEON_STYLE_PACKS = ["high_fantasy", "medieval", "dark"] as const;
export type DungeonStylePack = string;

// Filesystem/URL-safe key for a theme keyword — shared by the tileset generator (write path),
// the tileset static route (read path), and the client's runtime texture registry (lookup key),
// so all three agree on the same slug for the same theme.
export function slugifyTheme(theme: string): string {
  return theme.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// Same job as slugifyTheme but snake_case, for the icon storage/URL convention
// (storage/icons/<iconSlug(name)>/icon.jpg) — shared by the generator (write path), the icon
// static route (read path), and every client display spot (predicts the URL from an item's name
// alone, no manifest lookup needed) so a freshly generated icon just resolves on next render.
export function iconSlug(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

export type DungeonStructureType = "building" | "organic";

export const ROOM_EXPOSURES = ["open", "windowed", "enclosed"] as const;
export type RoomExposure = (typeof ROOM_EXPOSURES)[number];

export const ENVIRONMENT_VFX_KINDS = ["rain", "snow", "fog", "embers", "motes"] as const;
export type EnvironmentVfxKind = (typeof ENVIRONMENT_VFX_KINDS)[number];

/** Each kind's natural look — what a field the model (or the climate) leaves out falls back to. */
export const ENV_VFX_DEFAULTS: Record<EnvironmentVfxKind, Omit<EnvironmentVfx, "kind">> = {
  rain: { color: "#9aa0a6", intensity: 0.5, speed: 0.6, opacity: 0.5, direction: 100, scale: 0.5 },
  snow: { color: "#eef1f5", intensity: 0.5, speed: 0.3, opacity: 0.8, direction: 60, scale: 0.5 },
  fog: { color: "#9aa0a6", intensity: 0.5, speed: 0.2, opacity: 0.4, direction: 0, scale: 0.5 },
  embers: { color: "#ff8a3d", intensity: 0.4, speed: 0.5, opacity: 0.8, direction: 270, scale: 0.4 },
  motes: { color: "#d8f0a0", intensity: 0.4, speed: 0.2, opacity: 0.7, direction: 0, scale: 0.4 },
};
/** What falls from the sky — only ever the campaign's weather (shared climate.ts), never a room's own. */
export const FALLING_VFX_KINDS: readonly EnvironmentVfxKind[] = ["rain", "snow"];
/** What a room's own air can hold — everything that doesn't fall from the sky. */
export const ROOM_AIR_KINDS = ["fog", "embers", "motes"] as const satisfies readonly EnvironmentVfxKind[];
export type RoomAirKind = (typeof ROOM_AIR_KINDS)[number];

/** A purely visual weather/atmosphere effect drawn over a room, in depth from the camera — no rules weight. Drawn by client canvas/environmentVfx.ts. */
export interface EnvironmentVfx {
  kind: EnvironmentVfxKind;
  /** Hex `#rrggbb` tint. */
  color: string;
  /** 0-1 — how much of it (drops, flakes, sparks, specks, fog banks). */
  intensity: number;
  /** 0-1 — how fast it moves. */
  speed: number;
  /** 0-1. */
  opacity: number;
  /** Degrees, 0 = drifting/falling toward +x (east), 90 = toward +y (south) — the wind. */
  direction: number;
  /** 0-1 — how big each particle or fog bank is. */
  scale?: number;
}

export interface DungeonRoom {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  role?: "entrance" | "exit";
  /** Co-GM scenes: the place (its slug) this room is, where a person stood in it is found (api coGm/npcHomes.ts). GM only. */
  place?: string;
  /** A way out of the dungeon opened here in play (the Director's EXIT) — leaving walks to the nearest of these or the
   * entrance (api dungeon/exitRoute.ts). A plan's "exit" room is not one until it is opened. */
  wayOut?: true;
  /** The phase of the dungeon's story this room serves (DungeonPhase) — server-only, stripped by toClientDungeon.
   * Omitted: a room that only joins others, or a dungeon from before phases. */
  phase?: DungeonPhase;
  material?: string;
  /** How much sky the room gets: `open` air takes the clock's daylight, `windowed` part of it, enclosed (omitted) none — see shared lights.ts illuminationAt. */
  exposure?: RoomExposure;
  /** The room's own air (fog, embers, motes) drawn inside its bounds. Omitted/empty = none. An open room also draws the
   * campaign's weather — see roomVfx. Rooms saved before the climate can still carry rain or snow here; it's ignored. */
  environmentVfx?: EnvironmentVfx[];
  /** A light level set on the room itself, 0-1, over its exposure and the place's own (a boss setback putting the lights
   * out) — see shared lights.ts illuminationAt. Omitted = from its exposure. */
  light?: number;
  /** Hex `#rrggbb` the room's light is tinted, drawn over its floor (client canvas/lighting.ts). Omitted = none. */
  tint?: string;
  isHallway?: boolean;
  /** A shaped room's (an L, T, Z, C, P or +) corners and sides cut back to wall, relative to x/y — the box minus these
   * is the room, and another room may sit in a notch. Always ask `inRoom` (shared rooms.ts), never the box alone. */
  notches?: { x: number; y: number; w: number; h: number }[];
  /** Which outline the notches cut (api buildingLayout.ts ROOM_SHAPES) — read for the room's description. Omitted: a plain box. */
  shape?: "L" | "T" | "Z" | "C" | "P" | "+";
  /** Building layouts only — this room is a stairwell, always exactly 2x2, connecting to another floor. */
  isStairwell?: boolean;
  /** Building layouts only — which floor this room sits on. Omitted/0 = ground floor, negative = basement, positive = upper floors. */
  floor?: number;
  connectsTo?: string[];
  description?: string;
  visited?: boolean;
  /** 0-2 of `dressing` the story wants the party's eyes on — the room-entry text spotlights them. */
  spotlight?: string[];
  /** Ambient set-dressing — always visible the moment the room is described, no image, no discovery gate. */
  dressing?: string[];
  /** Set-dressing that needs a hard search to notice — same discovered/hideDC gate as DungeonEntity, but text-only (no sprite, no combat-grid presence). */
  hiddenDressing?: { id: string; text: string; hideDC: number; discovered: boolean }[];
  /** Details in `dressing` not yet told to the party — written up by the roomDescription model the
   * next time someone walks in, then emptied. Absent on rooms saved before this field: read through
   * narrateEvents.pendingOf (unvisited = all dressing, visited = none). */
  pending?: string[];
  /** Its fight, bought for the party — server-only, stripped by toClientDungeon. Absent on dungeons from before (their
   * creatures were placed at generation and run as they are). */
  encounter?: RoomEncounter;
}

/**
 * A trap's effect, shared by AI-authored dungeon traps and combat-placed ones (Snare). Reuses
 * the same EffectSpec shape a spell's onHit uses — damage, condition, whatever — rather than
 * inventing a parallel schema. Omitted `save` = auto-hits, no roll (a pressure plate, not a
 * dodgeable blast).
 */
export interface TrapEffect {
  /**
   * 'damage' (default, omitted = 'damage') rolls `save` and applies `effects` as today.
   * 'seal' has no save and no damage effects — it's an environmental consequence (a door
   * slamming shut, an alarm) resolved later however the party attempts it, not by re-triggering
   * this trap. `escapeSkill`/`escapeDC` carry the hidden resolution mechanics for that later
   * REQUEST_CHECK — never surfaced in narration, same discipline as hideDC.
   */
  kind?: 'damage' | 'seal';
  save?: { ability: AbilityKey; dc: number; halfOnSave: boolean };
  effects: EffectSpec[];
  /** Chebyshev distance (feet) from the trap's cell that triggers it. Omitted/0 = exact-cell only. */
  radiusFt?: number;
  /** A creature larger than this never sets it off (Snare: "a Small, Medium, or Large creature"). */
  maxTriggerSize?: CreatureSize;
  /** A spell's glyph (Glyph of Warding): every creature within `blastFt` saves, not only who sprang it; its dice at `slotLevel`; the caster's side never sets it off (`ignoresParty`). */ blastFt?: number; slotLevel?: number; ignoresParty?: boolean;
  /** Hooks the creature that springs it (and fails the save) gets, registered like a spell's own — Snare's end-of-turn Dexterity save and Arcana escape. */
  hooks?: HookSpec[];
  /** kind === 'seal' only — the door it locks when it springs (a portcullis dropping over the chapel door). Locked
   * with no key: `escapeDC` becomes its lock DC, so a Lockpick or a narrated bypass (heaving the portcullis up) opens it. */
  locksDoorId?: string;
  /** kind === 'seal' only — it has sprung. It stays on the map for the DM's ground truth, but never springs again. */
  sprung?: boolean;
  /** kind === 'seal' only — the skill and DC needed to resolve it later. DM-eyes-only. */
  escapeSkill?: string;
  escapeDC?: number;
  /**
   * Either kind — the Thieves' Tools DC to neutralize this trap before it ever triggers (a Trap
   * Disarm Kit rolls against this). Guaranteed present on every AI-authored dungeon trap
   * (default-filled in placer.ts's trapEffectFor if the manifest omitted one) — may be absent on
   * a combat-placed trap (Snare), which falls back to a flat default DC at disarm-attempt time.
   * DM-eyes-only, same discipline as escapeDC.
   */
  disarmDC?: number;
}

export interface DungeonEntity {
  /** GM-built arenas: the layer it sits on (types/arena.ts). */
  layerId?: string;
  /** GM-built arenas: placed freely. x/y/width/height are then its compiled grid footprint (arenaCompile.ts). */
  transform?: import("./arena.ts").PropTransform;
  id: string;
  type: "creature" | "loot" | "trap" | "object" | "door" | "stairs" | "npc";
  /** type === 'npc' only — a person the GM stood here to be seen, never a fighter (api coGm/npcTokens.ts): their slug, and whether players know
   * their name. Both are the server's and the GM's: a player's copy has neither (toClientDungeon). `discovered` false: hidden. */
  npc?: string; known?: boolean;
  x: number;
  y: number;
  name: string;
  discovered: boolean;
  /** A creature that surrendered to the party: it stays on the map but never starts a fight again. */
  surrendered?: true;
  /** How hostile it is to the party, 0-20 (api/dungeon/hostility.ts): at 20 it attacks on sight — the ordinary aggro
   * check. Absent = 20 for a creature that attacks, as every creature did before; one that talks first
   * (statBlock.meets "talks") starts lower — from its feelings and nature when the party first meets it — and the
   * talk moves it. A talker's household (same side, same room) reads the talker's value, not its own. */
  hostility?: number;
  /** One that talks first (statBlock.meets "talks") has addressed the party — set once, with the PC whose step into
   * its room set it off (api/dungeon/runtime.ts hailing). */
  hailedBy?: string;
  /** type === 'stairs' only — the id of the paired stairs entity this one warps to on click (see useStairs, runtime.ts). Always reciprocal: each side's linkTo points at the other. */
  linkTo?: string;
  /** type === 'stairs' only, co-GM scenes (docs/CO-GM.md, chunk 4c): the scene (map id) `linkTo` is on, when it isn't
   * this one. Set on both sides by the `linkStairs` arena op. */
  linkScene?: string;
  /** A loot entity acting as a door's key (see requiresKeyId below) always has this forced to -99
   * server-side regardless of what the manifest proposed — a key is never gated behind a hard
   * search, it's found on any Investigation/Perception attempt at all, even a nat 1 with a
   * negative modifier. (0 would already pass any realistic roll; -99 leaves zero doubt.) */
  hideDC?: number;
  /** type === 'loot' only — a locked container (Max, 2026-10-29): nothing is taken from it until it's opened by its key
   * (requiresKeyId, carried), a lockpick (lockpickDC), forcing (dungeon/obstacle.ts) or the story. */
  locked?: boolean;
  /** type === 'loot' only — the actual items inside, seeded at generation so opening it reveals something concrete and consistent instead of the narrator improvising contents on the spot. */
  contents?: string[];
  /** type === 'loot' only — items the engine already built (a boss's weapon, with its magic bonus), each named in
   * `contents`: picked up, the item is handed over as it is, not rebuilt from its name by the item formatter. */
  prepared?: NonNullable<import("./character.ts").Character["inventory"]>;
  statBlock?: EnemyStatBlock;
  /** type === 'trap' only. Missing = falls back to a generic default (see checkTrapAt). */
  trap?: TrapEffect;
  /**
   * type === 'trap' only, party-placed traps (Snare) — the caster's name. Set = the party
   * always sees this trap on the map (toClientDungeon skips the `discovered` gate for it),
   * same as knowing where you left your own bear trap. Unset (AI-authored dungeon traps) keeps
   * the normal hidden-until-Perception-finds-it behaviour.
   */
  placedBy?: string;
  /** type === 'trap' only, party-placed (Snare, Alarm): the world time (seconds) the spell runs out and the trap is gone. */
  expiresAtSecs?: number;
  /**
   * type === 'object' only (Tenser's Floating Disk) — the token this object trails, as token:move names it (a player's name, otherwise the creature id).
   * Snaps to that participant's cell whenever token:move puts them more than `leashFt` away (runtime.ts updateFollowers);
   * vanishes if they get more than 100ft away in one jump (RAW's "can't keep up" clause).
   * Snaps to that participant's cell whenever token:move puts them more than `leashFt` away
   * (no terrain-aware path-following, just an instant catch-up — a real disk would thread
   * around obstacles, this doesn't model that); vanishes if they get more than 100ft away in
   * one jump (RAW's "can't keep up" clause).
   */
  followsId?: string;
  /** type === 'object' with followsId only — how far the followed participant can roam before it snaps to catch up. */
  leashFt?: number;
  /** type === 'object' props a spell can hit (objectProfile): what it's made of when its name doesn't say — omitted = read off the name. */
  material?: import("./objects.ts").ObjectMaterial;
  /**
   * type === 'object' placed by an illusion spell (Minor Illusion): who has studied it and seen through it.
   * A creature that succeeds on an Investigation check against the caster's spell save DC (server-only `dc`,
   * never sent to clients) is in `seenBy`, and the illusion is faint to them.
   */
  illusion?: { seenBy: string[]; dc?: number | undefined; casterId?: string | undefined; /** The caster can move it with a Magic action to any spot within this many feet of them (Silent Image). */ moveRangeFt?: number | undefined };
  /** type === 'object' props: the cover it gives (PropCover). Omitted = guessed from the name (propCover). */
  cover?: PropCover;
  /** @deprecated See PropSpec.coverHeight. */
  coverHeight?: LegacyPropHeight;
  /** type === 'object' props: hit points left once damaged. Omitted = untouched (objectProfile's maxHp). */
  hp?: number;
  /** type === 'object' props: on fire — takes 1d4 Fire damage at the start of each round (2024 Burning hazard) until it burns away. Also sheds light (BURNING_EMISSION_FT). */
  burning?: boolean;
  /** Light it gives off, in feet from its centre (a lit brazier, a lantern). Absent or 0 = none. See shared lights.ts emitters(). Props copy it from their PropSpec at placement; a creature's lives on its statBlock instead. */
  emission?: number;
  /** type === 'object' decorative props only (no followsId) — server-relative path to the generated sprite, same pattern as statBlock.portraitSrc. Unset while generation is still pending. */
  spriteSrc?: string;
  /** type === 'object' decorative props only, or type === 'door' — footprint in grid cells, anchored at (x,y) as the top-left corner (same convention as DungeonRoom). Omitted = 1x1. */
  width?: number;
  height?: number;
  /**
   * type === 'object' decorative props only — clockwise degrees from the sprite's canonical
   * orientation (PROP_ART_ORIENTATION: back at the top, use side facing down). width/height above
   * are the footprint AFTER rotation, so a [1, 2] prop turned 90° occupies 2x1. Omitted = 0.
   */
  rotation?: PropRotation;
  /**
   * type === 'door' only. Toggled by a click (see toggleDoor) — for a 'locked' door, a click only
   * succeeds (and unlocks + opens in one step) if the clicking character is within 5ft AND the
   * door's key (requiresKeyId) has been discovered. A player can also narrate using the key or
   * successfully picking the lock ("I use the key" / "I pick the lock") within 5ft — the DM tags
   * [[DOOR_UNLOCK:PlayerName]] to resolve that path (see tag-processor.ts, effects.ts).
   * 'sealed' is the Director's (dungeon/toolkit.ts DOOR): shut by the story — a trap slammed it, the castle
   * locked itself — with no key and no pick. Forced open by Athletics at SEALED_DC (dungeon/obstacle.ts), or a later DOOR.
   */
  doorState?: "open" | "closed" | "locked" | "sealed";
  /**
   * A locked door (doorState === 'locked') or a locked container (loot, `locked`) — the id of the loot entity that unlocks it.
   * Every locked door is guaranteed to have one: authored by name in the manifest (same
   * cross-reference discipline as a thread milestone's condition), resolved to a real placed entity id once
   * placement assigns one, and downgraded to 'closed' rather than left locked if that resolution
   * ever fails — a lock with no reachable key is never shipped. See dungeon/index.ts.
   */
  requiresKeyId?: string;
  /**
   * A locked door or container — the DC to bypass this lock with Thieves' Tools
   * (or an equivalent improvised approach) instead of the key. Every locked door is guaranteed to
   * have one (default-filled server-side if the manifest omitted it — see dungeon/index.ts).
   * DM-eyes-only, same discipline as a seal trap's escapeDC: never stated to players, and never
   * hinted at in room/door text — resolved narratively when a player's roll total is compared
   * against it (see session-processor/prompts.ts's dungeon narration prompt).
   */
  lockpickDC?: number;
  /**
   * type === 'door' only — whether this door blocks line of sight while shut (closed or locked).
   * 0 = opaque, blocks sight same as a wall. Above 0 = never blocks (a barred gate, a window).
   * Irrelevant while 'open' — an open door never blocks sight regardless of this value. See
   * closedDoorCells, which every hasLineOfSight/visibility-polygon caller that cares about doors
   * threads through.
   */
  transparency?: number;
  /**
   * A locked door or a trap only — what the party has done to it that lasts (a beam charred, bars levered). Each
   * lowers the DC of every later attempt by anyone, capped together (dungeon/obstacle.ts). DM-eyes-only.
   */
  obstacleEffects?: ObstacleEffect[];
  /** Held shut by the dungeon's puzzle (Dungeon.puzzle): never forced or picked — its answer opens it, or a way past
   * the Director judges (an alternative, or a silver bullet it logs). */
  puzzleLock?: boolean;
  /** A door or container held by Arcane Lock (api dungeon/arcaneLock.ts): no key, pick or force opens it; the caster and
   * the creatures they designated (player names, the token keys) open and close it freely, and shut it is locked again. */
  /** A warding circle (Magic Circle): api runtime/magicCircle.ts. `calm`: its warded types attack those inside normally (Hallow). */ ward?: { types: CreatureType[]; radiusFt: number; casterId: string; prison?: boolean; calm?: boolean;
    /** A dome (Leomund's Tiny Hut): only `allowed` (inside at the casting) pass; opaque from outside; low spells can't cross. */ hut?: boolean; allowed?: string[];
    /** A private sanctum (Mordenkainen's): Divination can't target those inside; nothing teleports across its edge. */ sanctum?: boolean;
    /** A shell (Antilife Shell): an Emanation round `casterId` that moves with them; no creature but these types crosses its edge. */ shell?: { passes: CreatureType[] };
    /** A globe (Globe of Invulnerability): spells of `maxLevel` or lower from outside can't reach in. */ globe?: { maxLevel: number };
    /** An antimagic field round `casterId`, moving with them: no spell in, into or out of it. */ antimagic?: boolean };
  /** A conjured wall (Wall of Force/Stone): the cells it turned to wall, floor again when the spell ends. api runtime/walls.ts. */
  raisedWall?: { casterId: string; cells: { gx: number; gy: number }[]; /** Magical force (Disintegrate destroys it). */ force?: boolean };
  /** A spell's passage through a wall (Passwall): its cells are wall again when the entity's time runs out (sweepGameTimeExpiries). */
  openedPassage?: { cells: { gx: number; gy: number }[] };
  /** Delayed Blast Fireball's bead: the dice gathered so far, and the burst's DC and radius. api runtime/evocation7.ts. */
  bead?: { casterId: string; dice: number; die: number; dc: number; radiusFt: number };
  arcaneLock?: { casterId: string; allowed: string[]; /** Knock: anyone can open and close it until then (world seconds). */ suppressedUntilSecs?: number };
  /** A spell's rolling hazard (Flaming Sphere, api combat/runtime/rollingHazard.ts): its caster rolls it `moveFt` with a
   * Bonus Action; `effectId` is the saveEffect id of the burning ground around it. */
  rolling?: { casterId: string; moveFt: number; reachFt: number; effectId: string; /** A beam (Moonbeam): moved with an Action, lands over creatures, everyone it lands on saves. */ beam?: boolean;
    /** A spectral weapon (Spiritual Weapon): no ground; it strikes a foe within 5 ft when it appears and after each move. */ strike?: { slotLevel: number; /** Bigby's Hand: what it does, and the caster's DC for its saves. */ hand?: "fist" | "push" | "grasp" | "interpose"; dc?: number; /** Conjure Fey: a hit lays the spell's hooks. */ laysHooks?: boolean };
    /** A pack (Conjure Animals): moved for free on the caster's turn, once a round; `movedRound` is the round it last moved. */ pack?: boolean; movedRound?: number;
    /** Damage it has dealt, against `damageCap` (Guardian of Faith); a hound's bite (Faithful Hound). */ dealt?: number; damageCap?: number; bite?: { ability: AbilityKey; dice: string; dc: number };
    /** An emanation (Spirit Guardians): centred on this creature, it moves when they do (rollingHazard.ts followCaster). */ follows?: string;
    /** Drifts this far away from its caster at each of their turn starts (Cloudkill). */ driftFt?: number };
}

/** A lasting change to an obstacle. The model names it and picks the factor; the game sets what it's worth. */
export interface ObstacleEffect {
  label: string;
  factor: 'weakened' | 'badlyWeakened';
  /** In-world seconds when it was made. */
  at: number;
}

/**
 * A creature that isn't on the map yet — held back by the dungeon's story. It appears in its room the moment
 * thread milestone `milestoneId` is met (dungeon/facts.ts), or whenever the Director SPAWNs it. Without a
 * milestone only the Director brings it in. The Pale Count waits here until his anchor breaks.
 */
export interface PendingSpawn {
  /** What brings it onto the map: the fact it waits on. Absent: only the Director or the climax brings it. */
  when?: FactCondition;
  roomId: string;
  statBlock: EnemyStatBlock;
}

/** How hard a room's fight is — set at generation, a modifier on the pool it's bought from (api dungeon/encounterBudget.ts). */
export const ENCOUNTER_TIERS = ["none", "low", "moderate", "high", "deadly"] as const;
export type EncounterTier = (typeof ENCOUNTER_TIERS)[number];

/** What a variant fights with in one of its roles: its own attacks, the actions the role is nothing without (a healer's
 * heal — free with the body), and the pieces upgrades take in order (first bought, first used). */
export interface RosterKit {
  attacks: EnemyStatBlock["attacks"];
  actions: EnemyAction[];
  ladder: EnemyAction[];
}

/**
 * One kind of enemy a dungeon fields (api dungeon/rosterStage.ts) — one catalogue template, the roles it may be bought
 * as, and its rank. Its numbers are never its own: each fight buys them for the party (dungeon/encounterBuild.ts).
 */
export interface RosterVariant {
  id: string;
  name: string;
  appearance: string;
  creatureType: CreatureType;
  size: CreatureSize;
  /** Its catalogue block as resolved at generation — portrait, body plan, speed and ability scores every body starts
   * from; its HP, AC, to-hit and damage are the fight's (encounterBuild.ts). */
  block: EnemyStatBlock;
  /** Who it fights for — the story's own names, so a body fights beside the cast it serves. */
  side: string;
  /** How it can be talked out of a fight (combat/parley.ts, recruit.ts). Every body attacks on sight. */
  temperament?: Temperament;
  roles: Exclude<EnemyRole, "Boss" | "Civilian">[];
  /** Who gets the points first, and how dear a body is: a heavy one costs more and is upgraded before the rest. */
  rank: "minion" | "regular" | "heavy";
  /** Its template's stats against what its CR expects, each on its own (0.5-1.5): what upgrades lean on. */
  weights: Record<"hp" | "ac" | "hit" | "dmg", number>;
  kits: Partial<Record<EnemyRole, RosterKit>>;
}

/** One group a fight bought: bodies of one variant in one role, sharing a stat block. */
export interface EncounterGroup {
  variant: string;
  role: EnemyRole;
  count: number;
  /** Stat bricks and ladder pieces bought for the whole group. */
  upgrades: Record<"hp" | "ac" | "hit" | "dmg" | "actions", number>;
  /** The entities placed for it — replaced on a re-buy. */
  entities: string[];
  /** A story fighter's own block as generation wrote it (its variant is its entity id) — what each re-buy starts from,
   * so its numbers never drift off its last purchase. */
  base?: EnemyStatBlock;
}

/** A room's fight as generation planned it and the engine bought it — server-only, stripped by toClientDungeon. The
 * story's own fighters standing in the room are bought first, as they are (encounterBuild.ts). */
export interface RoomEncounter {
  tier: Exclude<EncounterTier, "none">;
  /** The roster variants expected here, by id. */
  variants: string[];
  /** Why they're here, when the story gives a reason. */
  reason?: string;
  /** planned: nothing bought yet. bought: bodies placed; re-bought each session start until discovered, refitted after.
   * fought: never touched again. */
  state: "planned" | "bought" | "fought";
  groups?: EncounterGroup[];
  /** Its last purchase in threat points (api dungeon/encounterBudget.ts): its difficulty's purse, and what it spent. */
  points?: { budget: number; spent: number };
}

/**
 * How hard the dungeon may push right now (api dungeon/pacing.ts): Left 4 Dead's director (intensity → a relax window
 * after a fight) and RimWorld's storyteller (a threat budget spent on spawns). Every time is in-world seconds
 * (WorldManifest.worldTimeSecs).
 */
export interface DungeonPacing {
  /** 0-100: rises with damage taken and players going down, decays a point per in-world minute. */
  intensity: number;
  intensityAt: number;
  /** No spawns or hostile turns until then — the breather after a fight. */
  relaxUntil?: number;
  /** Threat points a SPAWN spends (its CR); refills with time. Unset until the Director is first gated. */
  budget?: number;
  budgetAt?: number;
  /** When each Director command was last used, for its cooldown. */
  used: Partial<Record<string, number>>;
}

export interface Dungeon {
  /** A GM-built arena's layers (types/arena.ts). The rules read `cells`, compiled from these (arenaCompile.ts). */
  layers?: import("./arena.ts").ArenaLayer[];
  id: string;
  name: string;
  width: number;
  height: number;
  cells: number[][];
  rooms: DungeonRoom[];
  entities: DungeonEntity[];
  positions?: Record<string, { gx: number; gy: number }>;
  /** Players standing in this dungeon right now (their Party Groups track is located here, or
   * they're fighting in this arena) — set on every payload sent to clients, so the entrance
   * placement only places this dungeon's own group, not the whole party. */
  occupants?: string[];
  arena?: boolean;
  /** Arenas only — the scene location slug the fight broke out at. Its furnished layout is saved
   * against that location and reopened for the next fight there (storage.ts readLocationArena). */
  arenaLocation?: string;
  /** Creatures held back until a quest stage opens — server-only, stripped by toClientDungeon. See PendingSpawn. */
  pendingSpawns?: PendingSpawn[];
  /** The kinds of enemy this place fields — server-only, stripped by toClientDungeon. See RosterVariant. */
  roster?: RosterVariant[];
  /** The dungeon's story strands, as questlines — server-only (players see their quests), stripped by toClientDungeon. */
  questlines?: DungeonQuestline[];
  /** What has happened here, in order — server-only. Milestones and beats are met against these (dungeon/facts.ts). */
  facts?: RecordedFact[];
  /** The story beneath the threads — server-only, stripped by toClientDungeon. See DungeonStory. */
  story?: DungeonStory;
  /** Where the party is in the dungeon's story (api dungeon/phase.ts) — server-only, stripped by toClientDungeon.
   * Omitted: not past the entrance yet, or a dungeon from before phases (no room has a phase). */
  phase?: DungeonPhase;
  /** The climax and resolution, written as play goes on (api dungeon/climax.ts) — server-only, stripped by toClientDungeon. */
  climax?: DungeonClimax;
  /** Readable items placed here, by item name — stamped onto the item when it's picked up (dungeon/runtime.ts
   * stampDocuments). Server-only (a clue's text is read only once it's held), stripped by toClientDungeon. */
  documents?: Record<string, ItemDocument>;
  /** This dungeon's puzzle, if it has one — server-only (its answers), stripped by toClientDungeon. See DungeonPuzzle. */
  puzzle?: DungeonPuzzle;
  /** The Director's pacing — server-only, stripped by toClientDungeon. See DungeonPacing. */
  pacing?: DungeonPacing;
  theme?: DungeonStylePack;
  /** Resolved folder key the client should fetch floor textures from — theme-slug, or theme-slug--<materials-hash> once a dynamic tileset has been generated for this dungeon's actual material set. Falls back to `theme` for dungeons predating this field. */
  tilesetSlug?: string;
  /**
   * Per-material override of `tilesetSlug` — material key -> the tileset slug that material's art
   * actually lives in. Written when a dungeon reuses already-generated art for some of its
   * materials (see the genre tile map) instead of drawing every one fresh: those keys point at the
   * older tileset they were taken from, while everything absent here resolves from this dungeon's
   * own `tilesetSlug` as before. Resource GC counts these as usage too (resourceUsage.ts), so a
   * tileset another dungeon borrows from is never collected out from under it.
   */
  materialSources?: Record<string, string>;
  structureType?: DungeonStructureType;
  /**
   * Ambient light level, 0-1. 1 (default when omitted) = fully lit, no darkness overlay.
   * 0 = pitch black. Independent of fog-of-war — dims cells the player can already see, doesn't
   * change which cells are visible. Light spells and torches don't change it: they add a local
   * radius through `lightSources` below.
   */
  illumination?: number;
  /** The location's authored ambient light at generation. Kept alongside `illumination`, which nothing derives from it any more. */
  baseIllumination?: number;
  /** The sky's light at the campaign clock (daylightAt) — what open and windowed rooms are lit by. Written at generation and
   * whenever the clock moves (api effects.ts advanceTime). Unset: no room takes daylight. */
  daylight?: number;
  /**
   * Temporary movement-cost overlay (Entangle/Grease's Difficult Terrain) — separate from `cells`
   * since it's a spell effect layered on top of the permanent map, not a change to the map
   * itself, and needs to expire and clear independently. `multiplier` (2 for standard Difficult
   * Terrain) is applied client-side as extra feet-per-cell when a walked path crosses one of
   * these cells — see Canvas.tsx's drag-cost calculation. `expiresOnRound` is checked lazily
   * (pruned wherever a new round starts, see pruneExpiredHazardCells in runtime.ts) rather than
   * driving a dedicated StateEngine hook, since a hazard belongs to the map, not to a participant.
   */
  hazardCells?: HazardCell[];
  /**
   * Hand-placed static light sources — fixed position, same radius/cutoff/wall-block rules as
   * `lightSources` below. Generated lights don't go here: anything with an `emission` (props,
   * creatures, hazard cells) is a light already — read every fixed light through emitters().
   */
  pointLights?: { gx: number; gy: number; rangeFt: number }[];
  /** A GM scene that grew left or up (or lost its left or top edge) had everything on it shifted (api coGm/arenaFit.ts):
   * the cells it moved in all, right and down. A screen showing the map moves its camera by the change. */
  shifted?: { x: number; y: number };
  /**
   * token key (character name, same as tokenPositions — NOT character id) → light radius (ft) for
   * whoever's currently holding a lit item (a torch) or shedding a light spell (Light, Starry Wisp). Hard cutoff at rangeFt, walls block it (see
   * Canvas.tsx's litCells), combined with `illumination` via max() and capped at 1 — no partial
   * falloff, no per-source brightness level. Recomputed by recomputeLightSources
   * (combat/runtime/environment.ts) on equip/unequip, spell cast/expiry and on dungeon (re)load (socketHandlers/connection.ts). Position isn't
   * stored here — resolved client-side from the live token position, same as everything else that
   * tracks a token.
   */
  lightSources?: Record<string, number>;
}

// Every cell a currently-shut door occupies, plus the cells of props that can't be seen through
// (Total cover) — or, with `forMovement`, can't be walked through (Three-Quarters and Total cover).
// All floor cells (`1`) in the grid, so nothing in `cells` alone marks them as blocking. Every hasLineOfSight/visibility-polygon caller that wants a
// closed door to act like a wall passes this in; callers happy to ignore doors omit it.
// Computed fresh from `dungeon.entities` rather than cached anywhere, since a door's state can
// change any time a player clicks it (see toggleDoor).
//
// `forMovement` drops the transparency check: a barred gate never blocks sight (that's what
// transparency > 0 means), but the bars themselves still physically block movement while shut —
// only an *open* door lets a token through. Sight-blocking callers (fog of war, light) omit it.
// `doorsOnly` leaves the props out, for callers that weigh props themselves (coverOnMap).
export function closedDoorCells(dungeon: Dungeon, opts?: { forMovement?: boolean; doorsOnly?: boolean }): Set<string> {
  const blocked = new Set<string>();
  for (const e of dungeon.entities) {
    if (e.type === "door") {
      if (e.doorState === "open" || (!opts?.forMovement && (e.transparency ?? 0) > 0)) continue;
    } else if (opts?.doorsOnly || !isTargetableObject(e) || !(opts?.forMovement ? propBlocksMovement(e) : propBlocksSight(e))) continue;
    const w = e.width ?? 1, h = e.height ?? 1;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) blocked.add(`${e.x + dx},${e.y + dy}`);
    }
  }
  return blocked;
}

// Bresenham line-of-sight — a wall cell (anything but floor, `1`) anywhere between viewer and
// target blocks the target, and so does any cell in `blocked` (see closedDoorCells) if passed.
// The blocking cell itself stays visible either way: you can see the wall/door you're looking
// at, not through it.
export function hasLineOfSight(
  cells: number[][],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  blocked?: Set<string>,
): boolean {
  const dx = Math.abs(x1 - x0),
    dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1,
    sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0,
    y = y0;
  while (x !== x1 || y !== y1) {
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
    if (x === x1 && y === y1) break;
    if (cells[y]?.[x] !== 1 || blocked?.has(`${x},${y}`)) return false;
  }
  return true;
}

// Same Bresenham walk as hasLineOfSight, but checking Heavily Obscured cells (Fog Cloud) instead
// of walls, and — unlike a wall — the far endpoint itself counts too: a target standing inside
// the cloud is obscured to the viewer even with clear ground the whole way there.
export function crossesObscuredArea(
  obscuredCells: { gx: number; gy: number }[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  if (!obscuredCells.length) return false;
  const obscured = new Set(obscuredCells.map(c => `${c.gx},${c.gy}`));
  if (obscured.has(`${x1},${y1}`)) return true;
  const dx = Math.abs(x1 - x0),
    dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1,
    sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0,
    y = y0;
  while (x !== x1 || y !== y1) {
    if (obscured.has(`${x},${y}`)) return true;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
  return false;
}

/**
 * One 5-foot step in a compass direction picked by a d4 roll (Infestation: 1 north, 2 south, 3 east,
 * 4 west). Blocked by a wall, a shut door or another token: the target simply doesn't move. `roll`
 * comes from the caller so the rule is checkable without dice.
 */
export function randomForcedStep(
  cells: number[][] | undefined, occupied: Set<string>, fromGx: number, fromGy: number, roll: number, wallBlocked?: Set<string>,
): { gx: number; gy: number } {
  const [dx, dy] = ([[0, -1], [0, 1], [1, 0], [-1, 0]] as const)[Math.min(4, Math.max(1, roll)) - 1]!;
  const nx = fromGx + dx, ny = fromGy + dy;
  if (nx < 0 || ny < 0) return { gx: fromGx, gy: fromGy };
  if (cells && cells[ny]?.[nx] !== 1) return { gx: fromGx, gy: fromGy };
  if (wallBlocked?.has(`${nx},${ny}`) || occupied.has(`${nx},${ny}`)) return { gx: fromGx, gy: fromGy };
  return { gx: nx, gy: ny };
}

// Wall-aware shortest route (8-directional, uniform per-step cost — same cost model as
// bfsReachable/resolveForcedMovement) from start to target. BFS explores the full connected
// region before giving up, so it never reports "stuck" on a route that a longer detour would
// clear — only a genuinely walled-off target returns null. Returns the steps from start to
// target (excluding start), or null if the target is off-grid, on a wall, or unreachable.
// `occupied` (same "gx,gy" string-set idiom as resolveForcedMovement) treats other combatants'
// cells as temporarily impassable, so a mover routes around them instead of queueing behind
// them — the target cell itself is never blocked by `occupied`. `wallBlocked` (closed doors, see
// closedDoorCells with forMovement) acts like a wall instead — unlike `occupied`, it blocks the
// target cell too, since you can't end your move standing inside a shut door.
export function findPath(
  cells: number[][],
  startX: number,
  startY: number,
  targetX: number,
  targetY: number,
  occupied?: Set<string>,
  wallBlocked?: Set<string>,
  /**
   * `size`: cells a side the walker covers (a Large creature 2) — every cell of its square must be floor, unwalled and free
   * at each step, so it can't pass a gap narrower than itself. `goal`: stop at the first spot that satisfies it (in reach
   * of its quarry) instead of at the target cell, which a big walker's square often can't fit onto.
   */
  opts: { size?: number; goal?: (gx: number, gy: number) => boolean } = {},
): { gx: number; gy: number }[] | null {
  const height = cells.length;
  const width = cells[0]?.length ?? 0;
  const n = Math.max(1, opts.size ?? 1);
  const key = (x: number, y: number) => `${x},${y}`;
  const targetKey = key(targetX, targetY);
  // Its whole square: on the map, floor, no wall in it, and nobody else in it (the target cell excepted — the walk stops short).
  const fits = (x: number, y: number): boolean => {
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
      const cx = x + dx, cy = y + dy, k = key(cx, cy);
      if (cx < 0 || cy < 0 || cx >= width || cy >= height || cells[cy]?.[cx] !== 1 || wallBlocked?.has(k)) return false;
      if (occupied?.has(k) && k !== targetKey) return false;
    }
    return true;
  };
  if (!opts.goal) {
    if (targetX < 0 || targetY < 0 || targetX >= width || targetY >= height) return null;
    if (cells[targetY]?.[targetX] !== 1 || wallBlocked?.has(targetKey) || !fits(targetX, targetY)) return null;
    if (startX === targetX && startY === targetY) return [];
  } else if (opts.goal(startX, startY)) return [];

  const startKey = key(startX, startY);
  const dist = new Map<string, number>([[startKey, 0]]);
  const queue: { x: number; y: number }[] = [{ x: startX, y: startY }];
  let reached: { x: number; y: number } | undefined;
  for (let i = 0; i < queue.length; i++) {
    const { x, y } = queue[i]!;
    if (opts.goal ? i > 0 && opts.goal(x, y) : key(x, y) === targetKey) { reached = { x, y }; break; }
    const d = dist.get(key(x, y))!;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx, ny = y + dy;
        const k = key(nx, ny);
        if (dist.has(k) || !fits(nx, ny)) continue;
        dist.set(k, d + 1);
        queue.push({ x: nx, y: ny });
      }
    }
  }
  if (!reached) return null;

  // Every shortest route costs the same steps; walk back along the one that hugs the straight start→end line, keeping
  // the last direction on a tie. Scan order alone picked a zig-zag (a diagonal, a straight, a diagonal…).
  const ex = reached.x - startX, ey = reached.y - startY;
  const offLine = (x: number, y: number) => Math.abs((x - startX) * ey - (y - startY) * ex);
  const path: { gx: number; gy: number }[] = [];
  let { x, y } = reached;
  let dir = { dx: 0, dy: 0 };
  for (let d = dist.get(key(x, y))!; d > 0; d--) {
    path.push({ gx: x, gy: y });
    let best: { x: number; y: number; score: number } | undefined;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const px = x + dx, py = y + dy;
        if (dist.get(key(px, py)) !== d - 1) continue;
        const score = offLine(px, py) * 2 + (dx === dir.dx && dy === dir.dy ? 0 : 1);
        if (!best || score < best.score) best = { x: px, y: py, score };
      }
    }
    dir = { dx: best!.x - x, dy: best!.y - y };
    ({ x, y } = best!);
  }
  return path.reverse();
}

// Steps a target 5 ft at a time away from (push) or toward (pull) an origin point, stopping
// at the first wall cell or occupied cell rather than teleporting through obstacles. `occupied`
// is a set of "gx,gy" keys for every other token's cell (same string-set idiom used for
// reachable-cell highlighting client-side).
export function resolveForcedMovement(
  cells: number[][] | undefined,
  occupied: Set<string>,
  fromGx: number,
  fromGy: number,
  originGx: number,
  originGy: number,
  distanceFeet: number,
  mode: "push" | "pull",
  wallBlocked?: Set<string>,
  /** Cells a side the moved creature covers (Large 2): its whole square must fit at each step, and it is aimed from its centre. */
  size = 1,
): { gx: number; gy: number } {
  let gx = fromGx,
    gy = fromGy;
  const sign = mode === "push" ? 1 : -1;
  const steps = Math.round(distanceFeet / 5);
  // Aimed from its centre to the origin's; within its own width on an axis (a shover under either column of a 2x2) that axis holds.
  const away = (from: number, origin: number) => { const d = from + size / 2 - (origin + 0.5); return Math.abs(d) <= (size - 1) / 2 ? 0 : Math.sign(d); };
  const fits = (x: number, y: number): boolean => {
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
      const cx = x + dx, cy = y + dy, k = `${cx},${cy}`;
      if (cx < 0 || cy < 0 || (cells && cells[cy]?.[cx] !== 1) || wallBlocked?.has(k) || occupied.has(k)) return false;
    }
    return true;
  };
  for (let i = 0; i < steps; i++) {
    // Re-aimed every step: a pull that closes one axis first must not keep stepping on it and
    // slide past the origin (3 across, 1 down: two diagonal steps, then straight in).
    const stepX = away(gx, originGx) * sign;
    const stepY = away(gy, originGy) * sign;
    if (stepX === 0 && stepY === 0) break;
    const nx = gx + stepX,
      ny = gy + stepY;
    if (!fits(nx, ny)) break;
    gx = nx;
    gy = ny;
  }
  return { gx, gy };
}

/** Everything drawn in a room's air: its own (minus any rain or snow an older save baked in), plus the sky if it's open to it. */
export function roomVfx(room: DungeonRoom, sky: EnvironmentVfx[]): EnvironmentVfx[] {
  const own = (room.environmentVfx ?? []).filter(v => !FALLING_VFX_KINDS.includes(v.kind));
  return room.exposure === "open" && sky.length ? [...sky, ...own] : own;
}
