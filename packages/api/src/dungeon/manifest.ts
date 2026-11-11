import type { CrawlCombat, PuzzleDifficulty, CreatureConcept, EnemyStatBlock, RoomEncounter, RosterVariant, DungeonMaterialSpec, DungeonStylePack, DungeonStructureType, MaterialCategory, PropCategory, CampaignGenre, RoomExposure, EnvironmentVfx, EnvironmentVfxKind, DungeonPhase, NpcFaceGender } from 'shared';
import { capSize, cleanTemperament, CREATURE_TYPES, DUNGEON_MAX_SIZE, DUNGEON_SIZES, ENVIRONMENT_VFX_KINDS, ENV_VFX_DEFAULTS, FALLING_VFX_KINDS, MATERIAL_CATEGORIES, PICKABLE_ROLES, ROOM_EXPOSURES, normalizeCreatureSize, normalizeCreatureType, slugifyTheme, playable, faceLineages, formatWorldTime, skyAt, skyLine, timeOfDay, enabledSourceSet } from 'shared';
import { FLOOR_PROP_CATEGORIES } from './propDressing.ts';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { buildGenreTileBlock } from './genreTiles.ts';
import { logError } from '../logger.ts';
import { resolveCreatures } from './creatureResolve.ts';
import { writeBossKit, type BossClue } from './bossKit.ts';
import { CAMPAIGNS_DIR, calendarOf, listCharacters, partyHeat, readManifest } from '../storage.ts';
import { bossCr } from '../combat/dice.ts';
import { ROLE_TEMPLATES } from '../combat/ai/roleTemplates.ts';
import { DEFAULT_ENEMY_SIDE, sideText } from '../session-processor/imagePrompts.ts';
import { isTheContainer } from './placer.ts';
import { writeRoster } from './rosterStage.ts';
import { writeFloorPlan } from './floorPlanStage.ts';
import { phasesForStory, plainNames, lootItems, mentions, repeatedPhrases, writeContents, writeLeads, writeProse, withDoors, type RoomBrief, writeDoors, writeFacts, writeLook, writePhases, writePlacement, writeRoom, writeSkeleton, type CastLead, type StageContext } from './manifestStages.ts';
import { writePuzzle } from './puzzleStage.ts';
import { isFaceGender, isFaceLineage, isFaceSpecies, readFaceMap, withNpcFaces } from '@/npcFaces.ts';
import { placePuzzle, type PuzzlePlan } from './puzzlePlace.ts';

export interface ManifestHazard {
  name: string;
  hideDC: number;
  /** loot only — the actual item(s) found inside, so the narrator has something concrete to reveal instead of inventing contents when it's opened. */
  contents?: string[];
}

export interface ManifestTrap {
  /** Pure flavor — what the party perceives. NEVER a DC, skill name, or method to beat it. */
  name: string;
  hideDC: number;
  kind: 'damage' | 'seal';
  // kind === 'damage' only:
  saveAbility?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  dc?: number;
  damageFormula?: string;
  damageType?: string;
  // kind === 'seal' only — hidden resolution mechanics, never echoed into `name`.
  escapeSkill?: string;
  escapeDC?: number;
  // Either kind — the Thieves' Tools DC to disarm this trap before it ever triggers. Guaranteed
  // present on the runtime TrapEffect regardless of whether the model supplies one — see
  // trapEffectFor's default-fill in placer.ts, same guarantee lockpickDC gets for doors.
  disarmDC?: number;
}

/** 'none' is no door at all — an open way through; the rest become a Door entity in that state. */
export type DoorState = 'none' | 'open' | 'closed' | 'locked';

/** A room's creature. `appears` says in words what brings it onto the map ("when its master's anchor breaks") — the
 * room it's listed under is where it appears; `when` is the fact that does (stage G), absent if only the Director
 * can bring it. Neither = there from the beginning. */
export type ManifestCreature = EnemyStatBlock & { appears?: string; when?: ManifestFact };

/** A goal's, an opening beat's or an arrival's fact as the manifest writes it — by name. dungeon/index.ts resolves
 * names to ids once everything is placed (resolveThreads), the same way a locked door's keyName is resolved. */
export interface ManifestFact {
  fact: 'room_entered' | 'entity_discovered' | 'creature_dead' | 'npc_left' | 'loot_taken' | 'item_held' | 'item_gone' | 'trap_sprung' | 'party_exit' | 'goal_met';
  /** A room's name (room_entered), a placed creature/loot/trap's (the rest but the item facts and party_exit), or a
   * goal's id (goal_met). */
  name?: string;
  /** item_held / item_gone — a word or two naming the item ("onyx pendant"), matched loosely. */
  item?: string;
}

/** One strand of the dungeon's story as the manifest writes it — it becomes a DungeonQuestline (dungeon/index.ts). */
export interface ManifestThread {
  id: string;
  name: string;
  premise: string;
  stakes: string;
  revealed: boolean;
  /** What must be true for the strand to be settled. `when` absent = judged by the Director. */
  goals: { id: string; description: string; task: string; when?: ManifestFact }[];
  /** Revealed threads only — the first quest-log beat. */
  opening?: { id: string; name: string; description: string; when: ManifestFact };
  /** What tells of the strand before it is reached (ThreadLead) — each names a placed thing. */
  leads?: { id: string; note: string; when: ManifestFact }[];
}

/** A fixed opening quest decided before the manifest call (a campaign quest for this place, a crawl's goal). */
export type OpeningQuest = { id: string; name: string; description: string };

export interface ManifestRoom {
  name: string;
  size: 'small' | 'medium' | 'large';
  role?: 'entrance' | 'exit';
  /** The phase of the story it serves (the floor plan's) — omitted for a room that only joins others. */
  phase?: DungeonPhase;
  creatures?: ManifestCreature[];
  /** Its fight, planned — bought for the party at session start (encounterBuild.ts). */
  encounter?: RoomEncounter;
  traps?: ManifestTrap[];
  loot?: ManifestHazard[];
  /**
   * Which prop categories this room's furnishing needs — the room's ORDER, not its contents. The
   * actual props are authored by a second call (see propDressing.ts), and this field is the
   * deterministic filter that decides which slice of the prop catalogue that call is shown: a
   * walk-in freezer asking for `storage`+`machinery` never sees `bedding`. Keeping this cheap
   * (a few enum strings) is what lets the manifest stay out of the prop business entirely.
   */
  propCategories?: PropCategory[];
  key?: string; // single-char id for the organic grid prompt — assigned here, never left to the LLM
  material?: string; // floor material key for this room — free-text, slugified on parse
  materialDescription?: string; // visual description of this room's texture — server-only, feeds the tileset prompt, never forwarded to DungeonRoom
  materialCategory?: MaterialCategory; // coarse fixed-enum bucket for this room's material — always set (defaulted on parse) whenever `material` is, feeds the genre tile map, never forwarded to DungeonRoom
  materialReuse?: boolean; // explicit opt-OUT only (false = draw fresh art even though this key already exists); reuse of a listed key is automatic, see ensureTilesetSupport. Never forwarded to DungeonRoom
  exposure?: RoomExposure; // how much sky it gets — dropped on parse unless one of ROOM_EXPOSURES
  environmentVfx?: EnvironmentVfx[]; // weather/atmosphere drawn over the room — normalizeEnvironmentVfx on parse
  isHallway?: boolean; // building layouts only — a passage/circulation room, not a destination
  floor?: number; // building layouts only — omitted/0 = ground floor, negative = basement, positive = upper. Every room on the same floor is laid out together; a multi-floor building is generateBuildingLayout stitching one per-floor layout per distinct value used here.
  isStairwell?: boolean; // building layouts only — this room IS the vertical connection to another floor. Always exactly 2x2 (footprint() forces this regardless of "size"). Comes out of the same room-count budget as every other room, not on top of it.
  stairsTo?: string; // building layouts only, isStairwell rooms only — the exact "name" of the OTHER isStairwell room (on a different floor) this one connects to. Validated in fetchManifest against this dungeon's own rooms — an unresolvable or non-stairwell target downgrades this room's isStairwell/stairsTo away entirely (see resolveStairLinks).
  connectsTo?: string[]; // building layouts only — names of other rooms in this manifest it directly opens onto
  /**
   * Building layouts only — the lock state of the door(s) this room's connectsTo edges produce.
   * Only one side of an edge needs an entry; omitted entirely (or a given edge omitted `state`)
   * defaults to 'closed', matching pre-lock-feature behavior. 'locked' entries are validated in
   * fetchManifest against this dungeon's own loot names — an unresolvable keyName is downgraded
   * to 'closed' rather than shipped as an unopenable door. `lockpickDC` (locked only) is
   * default-filled if omitted — every locked door gets one either way. See buildingLayout.ts's
   * lockFor and dungeon/index.ts's requiresKeyId resolution.
   */
  doors?: { toRoom: string; state?: DoorState; keyName?: string; lockpickDC?: number; label?: string; barred?: boolean }[];
  description?: string; // 1-2 sentence read-aloud description, shown verbatim the moment a party first enters
  spotlight?: string[]; // 0-2 details the story wants noticed — also at the front of dressing, so they're told like any other
  dressing?: string[]; // ambient set-dressing, always visible, no image/discovery gate
  hiddenDressing?: { id: string; text: string; hideDC: number }[]; // set-dressing that needs a hard search — id assigned on parse, `discovered` added when converted to DungeonRoom
}

export interface DungeonManifest {
  rooms: ManifestRoom[];
  structureType: DungeonStructureType;
  theme: DungeonStylePack; // dungeon-wide art style/theme keyword — free-form, lowercased/trimmed on parse
  threads: ManifestThread[]; // the dungeon's story strands — prompt asks for 1-3 (3-5 for a crawl); an opening quest given always lands as one revealed thread's opening
  illumination: number; // 0-1 ambient light level for the whole location — clamped on parse
  materials: DungeonMaterialSpec[]; // deduped, first-seen-order floor materials this dungeon's rooms actually reference — up to 16, feeds the tileset generator
  /** The five-room-dungeon phases it was designed to (manifestStages.ts), as the story pass reads them. */
  phases?: string;
  /** The kinds of ordinary enemy its fights are bought from (rosterStage.ts). */
  roster?: RosterVariant[];
  /** Its puzzle, by name (puzzlePlace.ts) — dungeon/index.ts turns it into Dungeon.puzzle. */
  puzzle?: PuzzlePlan;
}

// Dedupes by normalized key (first-seen description wins), preserves first-seen order. The 16-item
// cap is primarily enforced by the manifest prompt itself (rooms are told to reuse keys); this
// slice is just a defensive backstop against a model that ignores the instruction.
function collectDungeonMaterials(rooms: ManifestRoom[]): DungeonMaterialSpec[] {
  const seen = new Map<string, { description: string; category: MaterialCategory; reuse: boolean | undefined }>();
  for (const room of rooms) {
    if (!room.material || seen.has(room.material)) continue;
    seen.set(room.material, {
      description: room.materialDescription?.trim() || room.material,
      category: room.materialCategory ?? 'stone',
      // Only an explicit opt-out is carried — an omitted flag means "reuse if it exists".
      reuse: room.materialReuse === false ? false : undefined,
    });
  }
  return [...seen.entries()].slice(0, 16).map(([key, { description, category, reuse }]) => ({ key, description, category, ...(reuse === false ? { reuse } : {}) }));
}

// Single generic words get no LLM call — falls back to a hand-authored generic layout
const GENERIC_RE = /^(dungeon|cave|crypt|tomb|cavern|ruins|tunnel|maze|lair|cellar|basement)$/i;

function isGeneric(name: string): boolean {
  return GENERIC_RE.test(name.trim());
}

// 'stone' is a reasonable generic default for the rare case the model returns something outside
// the enum (should be rare — the prompt lists the exact fixed set) rather than dropping the room's
// material categorization entirely.
export function normalizeMaterialCategory(c: unknown): MaterialCategory {
  return (MATERIAL_CATEGORIES as readonly string[]).includes(c as string) ? (c as MaterialCategory) : 'stone';
}

// Unknown categories are dropped rather than mapped onto some fallback: this list only decides how
// much of the catalogue the dressing call is shown, so a bad entry costs nothing, where quietly
// folding it in would widen the filter it exists to narrow.
//
// The exception is a room that asked for categories and had ALL of them rejected. An omitted list
// means "this room is deliberately bare" and the dressing call skips it entirely — so without this,
// one hallucinated category name is the difference between a furnished room and an empty one. A
// model that returned a list clearly wanted furniture; falling back to 'decor' keeps the room in
// the dressing call, and the cost of guessing wrong is a slightly wider noun list, not a bare room.
export function normalizePropCategories(categories: unknown): PropCategory[] | undefined {
  if (!Array.isArray(categories) || !categories.length) return undefined;
  const normalized = [...new Set(categories.filter((c): c is PropCategory => (FLOOR_PROP_CATEGORIES as readonly unknown[]).includes(c)))];
  return normalized.length ? normalized : ['decor'];
}

export function normalizeDressing(dressing: unknown): string[] | undefined {
  if (!Array.isArray(dressing)) return undefined;
  const normalized = dressing.filter((d): d is string => typeof d === 'string' && d.trim().length > 0).map(d => d.trim());
  return normalized.length ? normalized : undefined;
}

/** The model's room air, made safe to draw: unknown kinds dropped — rain and snow too, which only the campaign's sky (shared
 * climate.ts) brings — numbers clamped 0-1, a bad colour back to grey. */
export function normalizeEnvironmentVfx(raw: unknown): EnvironmentVfx[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const unit = (v: unknown, d: number) => typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d;
  const normalized = raw.flatMap((v): EnvironmentVfx[] => {
    if (!v || typeof v !== 'object') return [];
    const r = v as Record<string, unknown>;
    if (!ENVIRONMENT_VFX_KINDS.includes(r.kind as EnvironmentVfxKind) || FALLING_VFX_KINDS.includes(r.kind as EnvironmentVfxKind)) return [];
    const kind = r.kind as EnvironmentVfxKind;
    const d = ENV_VFX_DEFAULTS[kind];
    return [{
      kind,
      color: typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : d.color,
      intensity: unit(r.intensity, d.intensity),
      speed: unit(r.speed, d.speed),
      opacity: unit(r.opacity, d.opacity),
      direction: typeof r.direction === 'number' && Number.isFinite(r.direction) ? ((r.direction % 360) + 360) % 360 : d.direction,
      scale: unit(r.scale, d.scale ?? 0.5),
    }];
  });
  return normalized.length ? normalized : undefined;
}

export function normalizeHiddenDressing(roomIndex: number, hiddenDressing: unknown): { id: string; text: string; hideDC: number }[] | undefined {
  if (!Array.isArray(hiddenDressing)) return undefined;
  const normalized = hiddenDressing
    .filter((d): d is { text: string; hideDC: number } => !!d && typeof d === 'object' && typeof (d as { text?: unknown }).text === 'string' && (d as { text: string }).text.trim().length > 0)
    .map((d, i) => ({
      id: `room-${roomIndex}-hidden-dressing-${i}`,
      text: d.text.trim(),
      hideDC: typeof d.hideDC === 'number' && Number.isFinite(d.hideDC) ? Math.max(1, Math.min(22, d.hideDC)) : 14,
    }));
  return normalized.length ? normalized : undefined;
}

const GENERIC_WOOD_DESC = 'Worn wooden floor planks, warm honey-brown tone, faint grain, scattered scuffs.';

const GENERIC_ROOMS: ManifestRoom[] = [
  { name: 'Entrance', size: 'medium', role: 'entrance', connectsTo: ['Guard Room'], material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood' },
  { name: 'Guard Room', size: 'small', connectsTo: ['Entrance', 'Junction'], material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood', creatures: [{ id: 'guard-1', name: 'Guard', cr: 0.25, hp: 11, ac: 12, speed: 30, stats: { str: 13, dex: 12, con: 12, int: 10, wis: 10, cha: 10 }, attacks: [{ name: 'Spear', bonus: 3, damage: '1d6+1' }], creatureType: 'Humanoid', size: 'Medium', side: 'Enemies', appearance: 'A weary human guard in scuffed leather armor, iron spear in hand, a plain steel cap pulled low.' }] },
  { name: 'Storage Room', size: 'small', connectsTo: ['Junction', 'Vault'], material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood', loot: [{ name: 'Supplies', hideDC: 8, contents: ['a coil of rope', 'a half-empty waterskin'] }] },
  { name: 'Junction', size: 'small', isHallway: true, connectsTo: ['Guard Room', 'Storage Room', 'Vault', 'Inner Chamber'], material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood' },
  { name: 'Vault', size: 'medium', connectsTo: ['Junction', 'Storage Room'], material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood', traps: [{ name: 'Trapped Chest', hideDC: 15, kind: 'damage', saveAbility: 'dex', dc: 13, damageFormula: '1d4', damageType: 'Piercing' }], loot: [{ name: 'Treasure Chest', hideDC: 12, contents: ['10 gold pieces (gp)'] }] },
  { name: 'Inner Chamber', size: 'large', connectsTo: ['Junction'], material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood', creatures: [{ id: 'boss-1', name: 'Boss', cr: 1, hp: 27, ac: 14, speed: 30, stats: { str: 15, dex: 13, con: 14, int: 10, wis: 11, cha: 12 }, attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3' }], multiattack: 2, creatureType: 'Humanoid', size: 'Medium', role: 'Boss', isBoss: true, side: 'Enemies', appearance: 'A towering armored warlord, a notched greatsword resting on one shoulder, a battle-scarred face set in a cold glare.' }], role: 'exit' },
];

/** What the manifest model writes for a creature now — a concept, not a stat block. */
export type RawCreatureConcept = Partial<CreatureConcept> & { appears?: string; species?: unknown; subspecies?: unknown; gender?: unknown; side?: unknown; temperament?: unknown; meets?: unknown; regard?: unknown; lairs?: unknown };

/** How far above the party's level an outmatched creature's CR is floored — "run", not "fight". */
const OUTMATCHED_CR_ABOVE_LEVEL = 4;

/** How a creature can be talked out of a fight — shared by every call that conceives one (CREATURE_FIELDS, the roster). */
export const TEMPERAMENT_FIELD = `{ "bargaining": 0-1, "bravery": 0-1, "faith": 0-1, "greed": 0-1, "pride": 0-1, "suspicion": 0-1 } — how it can be talked out of a fight. bargaining: will it deal at all (0 = mindless, a beast in a frenzy, or a thrall bound to its master — it can never be talked down). bravery: holds against threats and losses (low = breaks and runs). faith: devotion to its master or cause (a thrall is 1). greed: swayed by payment. pride: takes threats and insults badly. suspicion: sees through lies.,`;

/** The builder's peoples are the SRD's, whatever content sources are on: this text sits in a cached prompt prefix. */
const PEOPLE_SOURCES = enabledSourceSet([]);
/** Each species' lineages for the builder to name a person's — a dragonborn's is its dragon colour (shared faceLineages). */
const FACE_LINEAGE_LIST = playable(PEOPLE_SOURCES).species.flatMap(s => {
  const lineages = faceLineages(s, PEOPLE_SOURCES).map(l => l.name);
  return lineages.length ? [`${s}: ${lineages.join('|')}`] : [];
}).join('; ');

/** One creature as the dungeon call conceives it — shared with Test Battle's boss generation (testBattle/bosses.ts), so a
 * test boss is conceived in exactly the dungeon's words. */
export const CREATURE_FIELDS = `{
        "id": "string, unique per creature",
        "name": "string — this creature's own name, flavoured to the location (e.g. 'Mechanic Zombie'). A person the party can talk to — a captive, a leader, anyone the lore names — goes by their personal name from the lore (e.g. 'Elsa Varn'), never only a role ('Miller's Daughter'). No stat numbers here — they are written in a later step.",
        "creatureType": "one of: ${CREATURE_TYPES.join('|')} — the D&D creature type as printed (an undead dragon is Undead)",
        "size": "one of: ${DUNGEON_SIZES.join('|')} — the D&D size as printed on its stat block",
        "species": "people only — a humanoid of one of these peoples: ${playable(PEOPLE_SOURCES).species.join('|')}. Omit for monsters, beasts and anything else.",
        "subspecies": "people of a species with lineages only — one of its lineages: ${FACE_LINEAGE_LIST}. Omit for any other species and for everything else.",
        "gender": "people only: Male|Female. Omit for monsters, beasts and anything else.",
        "role": "how it fights, one of: ${PICKABLE_ROLES.map(r => `${r} (${ROLE_TEMPLATES[r].description})`).join(' | ')}. Omit for the boss — the game gives it its own.",
        "targetCr": "number — the CR this creature should be for this party (e.g. 0.25)",
        "appearance": "string — 1-2 sentence physical description (build, coloring, notable features, worn/carried gear). No narrative framing, just what it looks like — this feeds an image generator, not the read-aloud text. Keep it non-graphic: no blood, gore, open wounds, exposed organs/bone/muscle or severed parts — convey menace through build, posture, colouring, clothing and expression.",
        "side": "string — who this creature fights for, a short name (e.g. The Ashcult). Use the EXACT same name for every creature in the dungeon that would fight together, and a different one for rivals that would also attack each other (two factions, a beast the cultists keep away from). Most dungeons are one side.",
        "temperament": ${TEMPERAMENT_FIELD}
        "meets": "attacks|talks — how it meets the party. attacks: on sight (beasts, the mindless, guards, most monsters — and a boss that is only a horror). talks: it holds and speaks first, and turns on them when the talk gives it cause — a master, a schemer, a captor with terms, a boss with something to say; captives and the frightened talk too.",
        "regard": "number 0-100 — how it feels about the party when they first meet: 50 neutral, 0 wants them dead, 100 overjoyed (a captive praying for rescue). Matters for those who talk.",
        "appears": "string — omit for a creature that is here from the start. Otherwise what happens in the story that brings it here, one short line ('when the alarm bell is rung'): the creature is NOT on the map until then, then appears in this room. Use it for threats the story brings in — a master who rises when his anchor breaks, guards who come when the alarm sounds.",
        "isBoss": "boolean — omit for all but at most one creature: the boss (see the boss rule below)",
        "lairs": "boolean — the boss only: true when this place is its own home, where it lives and rules; false when it is only here — raiding it, visiting, holding it for someone else",
        "outmatched": "boolean — omit unless this creature \"appears\" and the scenario means the party to RUN from it, not fight it (the chase in a survival-horror beat). true puts it far beyond the party (CR at least party level + ${OUTMATCHED_CR_ABOVE_LEVEL}), ignoring the party-scaling rule below. What brings it must make fleeing the clear call."
      }`;

/** Who the boss is — the same rule wherever a boss is conceived. */
export const BOSS_RULE = `At most ONE creature in the entire dungeon may have "isBoss": true — the climactic final threat. When the story context names a villain, leader or monster the party is here to defeat or end, that creature IS the boss: set it. Otherwise set it only when the scenario genuinely builds toward one final threat. Leave every other creature without the field entirely; a dungeon with no such threat has no boss.`;

export function toConcept(raw: RawCreatureConcept, id: string, partyLevel: number, partySize = 4): CreatureConcept {
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Creature';
  const targetCr = typeof raw.targetCr === 'number' && Number.isFinite(raw.targetCr) && raw.targetCr >= 0 ? raw.targetCr : 0.25;
  // Only a creature the story brings in can be outmatched — one sitting there from the start would
  // just be an unwinnable room.
  const outmatched = raw.outmatched === true && typeof raw.appears === 'string';
  // The boss's role is the game's; any other is the model's pick if it names a real one, else Infantry by default.
  const role = raw.isBoss ? 'Boss' : PICKABLE_ROLES.find(r => r === raw.role);
  return {
    id,
    name,
    creatureType: normalizeCreatureType(raw.creatureType),
    size: capSize(normalizeCreatureSize(raw.size), DUNGEON_MAX_SIZE),
    // A boss's CR here is provisional (dice.ts bossCr): its concept is written against it, and its build replaces it
    // with the one its whole threat matches (dungeon/bossKit.ts effectiveCr). The model's pick only for the rest.
    targetCr: raw.isBoss ? bossCr(partySize, partyLevel) : outmatched ? Math.max(targetCr, partyLevel + OUTMATCHED_CR_ABOVE_LEVEL) : targetCr,
    appearance: typeof raw.appearance === 'string' && raw.appearance.trim() ? raw.appearance.trim() : name,
    ...(role ? { role } : {}),
    ...(raw.isBoss ? { isBoss: true } : {}),
    ...(outmatched ? { outmatched: true } : {}),
  };
}

// One batched resolve call for the whole dungeon. Concepts get positional ids for the call (the
// model's own ids aren't trusted to be unique); each result is put back under its original id, with
// its `appears` milestone, in the same room it came from.
async function resolveRoomCreatures(rooms: ManifestRoom[], genre: CampaignGenre | undefined, partyLevel: number, partyContext: string, adapter: StoryProviderAdapter, story: string, onToken: (t: string) => void, campaignId?: string, onResolved?: (blocks: EnemyStatBlock[]) => void): Promise<ManifestRoom[]> {
  const raws = rooms.flatMap(r => (r.creatures ?? []) as RawCreatureConcept[]);
  const resolved = await resolveCreatures(raws.map((raw, i) => toConcept(raw, `concept-${i}`, partyLevel)), genre, partyContext, adapter);
  if (resolved.length) onResolved?.(resolved);
  // The whole boss is written now (dungeon/bossKit.ts), bought for the campaign's party as it stands, its clues for the
  // other rooms written from its real moves; milestones refit it to whoever reaches it (dungeon/bossBuild.ts). Its lair
  // is bought, but written once its room is laid out. No party yet: its concept only, built at its first milestone.
  let n = 0;
  const bossRoom = rooms.find(r => (r.creatures as RawCreatureConcept[] | undefined)?.some(c => c.isBoss))?.name;
  const clues: BossClue[] = [];
  const party = campaignId && resolved.some(b => b.isBoss) ? await listCharacters(campaignId).catch(() => []) : [];
  const blocks = await Promise.all(resolved.map(async (b, i) => {
    if (!b.isBoss) return b;
    // Its home or only where it is now: away from home, its lair's points buy more of its own threat instead.
    const lairsHere = raws[i]!.lairs !== false;
    const folder = campaignId ? `${CAMPAIGNS_DIR}/${campaignId}/creatures/${slugifyTheme(b.name)}` : undefined;
    const kit = await writeBossKit({ ...b, ...(lairsHere ? {} : { lairsHere: false }) }, story, party, adapter, onToken, rooms.map(r => r.name).filter(r => r !== bossRoom), folder, undefined, lairsHere);
    clues.push(...kit.clues);
    return kit.boss;
  }));
  const clued = (room: ManifestRoom): ManifestRoom => {
    const here = clues.filter(c => c.room === room.name).map((c, i) => ({ id: `${slugifyTheme(room.name)}-boss-clue-${i}`, text: c.text, hideDC: c.hideDC }));
    return here.length ? { ...room, hiddenDressing: [...room.hiddenDressing ?? [], ...here] } : room;
  };
  const merged = rooms.flatMap(room => ((room.creatures ?? []) as RawCreatureConcept[]).map((raw, i) => {
    const block = blocks[n++]!; // resolveCreatures returns exactly one block per concept, in order
    return { ...block, id: typeof raw.id === 'string' && raw.id ? raw.id : `${slugifyTheme(room.name)}-creature-${i}`, side: sideText(raw.side) ?? DEFAULT_ENEMY_SIDE.name, ...(cleanTemperament(raw.temperament) ? { temperament: cleanTemperament(raw.temperament)! } : {}), ...people(raw), ...meeting(raw), ...(raw.appears ? { appears: raw.appears } : {}) };
  }));
  // Friendly NPCs wear a face from the admin face sets, no two alike across the dungeon (npcFaces.ts).
  const faced = withNpcFaces(merged, await readFaceMap().catch(err => { logError('dungeon/manifest:readFaceMap', err); return {}; }));
  let m = 0; // same rooms, same order as merged: exactly one face-checked block per creature
  return rooms.map(clued).map(room => room.creatures?.length ? { ...room, creatures: room.creatures.map(() => faced[m++]!) } : room);
}

/** The builder's species and gender for a person — only a playable species and Male/Female are kept (npcFaces.ts picks their face). */
export function people(raw: { species?: unknown; subspecies?: unknown; gender?: unknown }): { species?: string; subspecies?: string; gender?: NpcFaceGender } {
  if (!isFaceSpecies(raw.species)) return {};
  const lineage = typeof raw.subspecies === 'string' && isFaceLineage(raw.species, raw.subspecies) ? raw.subspecies : undefined;
  return { species: raw.species, ...(lineage ? { subspecies: lineage } : {}), ...(isFaceGender(raw.gender) ? { gender: raw.gender } : {}) };
}

/** The builder's "how it meets the party": only "talks" is kept (absent = attacks on sight), and a regard 0-100. */
export function meeting(raw: { meets?: unknown; regard?: unknown }): { meets?: 'talks'; regard?: number } {
  const regard = typeof raw.regard === 'number' && Number.isFinite(raw.regard) ? Math.round(Math.min(100, Math.max(0, raw.regard))) : undefined;
  return { ...(raw.meets === 'talks' ? { meets: 'talks' as const } : {}), ...(regard !== undefined ? { regard } : {}) };
}

// A-Z, deterministic — up to 26 rooms, well past the largest room range we ask for (20).
function assignKeys(rooms: ManifestRoom[]): ManifestRoom[] {
  return rooms.map((room, i) => ({ ...room, key: String.fromCharCode(65 + (i % 26)) }));
}

/** Work that can start before the manifest is done — its images (dungeon/index.ts). */
export interface ManifestEarly {
  /** The look is settled: the theme, and the floor material of every room. */
  look?: (theme: string, materials: DungeonMaterialSpec[]) => void;
  /** Every creature resolved, before the boss's kit is written. */
  creatures?: (blocks: EnemyStatBlock[]) => void;
}

type Look = Awaited<ReturnType<typeof writeLook>>;
const themeOf = (look: Look) => typeof look?.theme === 'string' && look.theme.trim() ? look.theme.trim().toLowerCase() : 'high_fantasy';
/** A room's floor, as the look stage gave it. */
function floorOf(look: Look, room: string): Pick<ManifestRoom, 'material' | 'materialCategory' | 'materialReuse' | 'materialDescription'> {
  const floor = obj(look?.rooms[room]);
  const material = typeof floor.material === 'string' && floor.material.trim() ? floor.material : undefined;
  return material ? { material: slugifyTheme(material), materialCategory: normalizeMaterialCategory(floor.materialCategory), ...(floor.materialReuse === false ? { materialReuse: false } : {}), ...(typeof floor.materialDescription === 'string' && floor.materialDescription.trim() ? { materialDescription: floor.materialDescription.trim() } : {}) } : {};
}

export async function fetchManifest(
  name: string,
  dungeonType: string,
  adapter: StoryProviderAdapter,
  storyContext = '',
  roomRange: [number, number] = [6, 10],
  partyLevel = 1,
  onToken: (t: string) => void = () => {},
  // Decided before this call (a campaign quest for this place — generateDungeonQuests — or a crawl's goal): its
  // id/name/description are kept verbatim as the opening of one revealed thread, whatever the model does. It has no
  // completion yet — nothing to reference until this very call places the rooms and things — so the model decides
  // its "when", and the floor plan is designed to serve it (a rescue needs a captive placed somewhere).
  opening: OpeningQuest[] = [],
  // The campaign's persisted, fixed-set genre (see WorldMeta.genre) — undefined for campaigns
  // predating the field, in which case this call behaves exactly as it did before the field
  // existed (no genre block, "high_fantasy" theme fallback unchanged). Used two ways below: (1)
  // narrows the room-material instructions to categories the genre tile map already has art for,
  // so the model reuses them instead of always inventing something new; (2) replaces the vague
  // "if nothing fits, use high_fantasy" theme fallback with a genre-aware one — this is the actual
  // fix for themes drifting to high_fantasy regardless of a campaign's real tone.
  genre?: CampaignGenre,
  worldTimeSecs?: number,
  // The lore written before the dungeon (dungeon/lore.ts): what it names, it names from here.
  lore?: string,
  // The campaign it's for — where the boss's kit files are kept (campaigns/<id>/creatures/<boss>/).
  campaignId?: string,
  // Each stage, as it starts — for the loading screen and the lobby's Progress tab.
  onProgress?: (message: string) => void,
  early?: ManifestEarly,
  // A crawl's combat setting: the share of its rooms holding a fight (manifestStages.ts fitCombat).
  combat?: CrawlCombat,
  // How hard the place's puzzle is (puzzleStage.ts) — a crawl's choice; medium otherwise.
  puzzleDifficulty: PuzzleDifficulty = 'medium',
): Promise<DungeonManifest> {
  if (isGeneric(name)) {
    // Test/debug dungeons never reach a real LLM call, so nothing here can name this dungeon's (fixed, generic)
    // content — the opening completes on leaving, the one fact guaranteed to eventually come.
    return { rooms: assignKeys(GENERIC_ROOMS), structureType: 'building', theme: 'high_fantasy', threads: parseThreads([], opening, emptyNames()), illumination: 1, materials: collectDungeonMaterials(GENERIC_ROOMS) };
  }

  // The sky is the campaign's (shared climate.ts), so the rooms are described under the weather the game will draw.
  const weather = campaignId && worldTimeSecs !== undefined ? `\nWeather outdoors right now: ${skyLine(skyAt(campaignId, calendarOf(campaignId, await readManifest(campaignId)), worldTimeSecs, await partyHeat(campaignId)), timeOfDay(worldTimeSecs) === 'night')}. The game draws it in every open-air room itself — describe open rooms, and what blows or drips in through doors and windows, to fit it.` : '';
  const timeBlock = worldTimeSecs === undefined ? '' : `\nCurrent in-world time: ${formatWorldTime(worldTimeSecs)} (${timeOfDay(worldTimeSecs)}).${weather} Anything that reaches in from outside — light through a window, grate or open door, street or yard noise — must fit this time (no daylight at night). The game lights open and windowed rooms from this clock itself (each room's "exposure").\n`;
  const ctx: StageContext = {
    name, dungeonType, story: storyContext, ...(lore ? { lore } : {}), opening, partyLevel, roomRange, crawl: dungeonType === 'dungeon-crawl', ...(combat ? { combat } : {}), puzzleDifficulty,
    timeBlock, genreBlock: await buildGenreTileBlock(genre), themeFallback: genre ? `use a theme fitting a ${genre.tone} ${genre.setting} world` : 'use high_fantasy',
  };
  const progress = onProgress ?? (() => {});
  const fallback = (): DungeonManifest => ({ rooms: assignKeys(GENERIC_ROOMS), structureType: 'building', theme: 'high_fantasy', threads: parseThreads([], opening, emptyNames()), illumination: 1, materials: collectDungeonMaterials(GENERIC_ROOMS) });

  try {
    // A — C: the story, the rooms that hold it, the doors between them. No story or no rooms: the generic layout.
    const skeleton = await writeSkeleton(ctx, adapter, onToken, progress);
    if (!skeleton) return fallback();
    skeleton.leads = await writeLeads(ctx, skeleton, adapter, onToken, progress);
    // D0, beside the floor plan: the kinds of enemy the place fields — placement names them room by room. Their portraits
    // start as soon as their templates are known.
    const rosterJob = writeRoster(ctx, skeleton, genre, adapter, onToken, progress).then(r => { if (r?.length) early?.creatures?.(r.map(v => v.block)); return r ?? []; });
    // A2: the five phases, then rooms drawn to serve them.
    const phases = await writePhases(ctx, skeleton, adapter, onToken, progress);
    const drawn = await writeFloorPlan(ctx, skeleton, phases, adapter, onToken, progress);
    if (!drawn) return fallback();
    const plan = await plainNames(ctx, drawn, adapter, onToken, progress);
    const doors = await writeDoors(ctx, skeleton, plan, adapter, onToken, progress) ?? [];
    // D: who and what goes where. Failed, its last answer stands (manifestStages.ts fallbackPlacement).
    const roster = await rosterJob;
    const placement = await writePlacement(ctx, skeleton, phases, plan, doors, roster, adapter, onToken, progress);
    const here = (room: string) => (id: string) => placement.place[id] === room;
    // The puzzle, written beside the rooms (puzzleStage.ts) — placed into them once they're built.
    const puzzleJob = writePuzzle(ctx, skeleton, phases, plan, doors, placement, adapter, onToken, progress, campaignId).catch(err => { logError('dungeon/manifest:writePuzzle', err); return null; });

    // Each key is a thing of its room, put in a real container by that room's contents member (a loose key named for
    // itself would be stripped as "the container itself" by placer.ts isTheContainer).
    const keys = withDoors(plan, doors).flatMap(r => (r.loot ?? []).map(k => ({ id: `key:${k.name}`, item: k.contents![0]!, why: 'a key to a locked door', room: r.name, name: k.name })));
    const sides = [...new Set(skeleton.creatures.map(x => sideName(x.side)).filter((x): x is string => !!x))];
    const briefs: RoomBrief[] = plan.map(room => ({
      room,
      doors: doors.filter(d => d.between.includes(room.name)),
      ...placement.rooms[room.name] ?? { encounter: 'none' as const, treasure: 'none' as const, trap: false },
      ...(phases.find(p => p.id === room.phase) ? { phase: phases.find(p => p.id === room.phase)! } : {}),
      elsewhere: plan.filter(r => r !== room && r.signature).map(r => r.signature),
      thingsElsewhere: skeleton.things.filter(x => placement.place[x.id] && !here(room.name)(x.id)).map(x => x.item),
      creatures: skeleton.creatures.filter(x => here(room.name)(x.id)),
      things: [...skeleton.things.filter(x => here(room.name)(x.id)), ...keys.filter(k => k.room === room.name)],
      searches: skeleton.leads.filter(l => l.carrier === 'search' && here(room.name)(l.id)),
    }));

    // E (every room, its three members each) beside F (the whole place's look).
    let written = 0;
    progress(`Writing the rooms (0/${plan.length})…`);
    const [rooms, look] = await Promise.all([
      Promise.all(briefs.map(b => writeRoom(ctx, skeleton, b, adapter, onToken).finally(() => progress(`Writing the rooms (${++written}/${plan.length})…`)))),
      writeLook(ctx, plan, adapter, onToken),
    ]);
    // The floors are settled: their art can start drawing while the rest is written.
    early?.look?.(themeOf(look), collectDungeonMaterials(plan.map(p => ({ name: p.name, size: p.size, ...floorOf(look, p.name) }))));
    // E4: rooms written apart reach for the same stock phrases. The engine finds them; every room but the first to use
    // one is written again, told to steer clear.
    // Two passes: a rewrite can reach for a new stock phrase of its own. Each pass tells a room every phrase it was ever
    // told to avoid.
    // Loot counts too: the same notice was found in a container in three rooms (get-famous-or-die-trying 2026-10-26); a
    // room whose loot repeats one gets its loot written again as well.
    const avoided = new Map<number, Set<string>>();
    const proseText = (r: typeof rooms[number]) => r.prose ? [r.prose.description, ...(r.prose.dressing as string[] ?? []), ...(Array.isArray(r.prose.hiddenDressing) ? r.prose.hiddenDressing : []).map(h => String((h as { text?: unknown }).text ?? ''))] : [];
    const lootText = (r: typeof rooms[number]) => (r.contents?.loot ?? []).flatMap(l => [String(l.name ?? ''), ...(Array.isArray(l.contents) ? l.contents.map(String) : [])]);
    for (let pass = 0; pass < 2; pass++) {
      const repeats = repeatedPhrases(rooms.map(r => [...proseText(r), ...lootText(r)]));
      const again = [...new Set([...repeats.values()].flatMap(ix => ix.slice(1)))];
      if (!again.length) break;
      progress('Varying the rooms…');
      await Promise.all(again.map(async i => {
        const avoid = avoided.get(i) ?? new Set<string>();
        const now = [...repeats].filter(([, ix]) => ix.includes(i)).map(([k]) => k);
        for (const k of now) avoid.add(k);
        avoided.set(i, avoid);
        const brief = { ...briefs[i]!, avoid: [...avoid] }, has = (t: string[]) => now.some(k => t.join(' ').toLowerCase().replace(/[^a-z']+/g, ' ').includes(k));
        // The loot first, as writeRoom does: the prose is told what a search finds, so it never shows it.
        const contents = has(lootText(rooms[i]!)) ? await writeContents(ctx, skeleton, brief, adapter, onToken) : null;
        const prose = has(proseText(rooms[i]!)) ? await writeProse(ctx, skeleton, { ...brief, hidden: lootItems(contents ?? rooms[i]!.contents) }, adapter, onToken) : null;
        // Only the loot is taken from a new contents answer.
        rooms[i] = { ...rooms[i]!, ...prose ? { prose } : {}, ...contents && rooms[i]!.contents ? { contents: { ...rooms[i]!.contents!, loot: contents.loot ?? [] } } : {} };
      }));
    }

    let bossSeen = false;
    const keyHolder = new Map<string, string>();
    const built: ManifestRoom[] = withDoors(plan, doors).map((base, i) => {
      const p = plan[i]!, { prose, contents, furnishing } = rooms[i]!, slot = briefs[i]!;
      // A line that is only the container itself is stripped (as placer.ts would, later), and a container with nothing
      // named inside is nothing to find — dropped.
      const loot = [...(contents?.loot ?? []).map(l => { const name = String(l.name).trim(); return { name, hideDC: typeof l.hideDC === 'number' ? l.hideDC : 8, contents: (Array.isArray(l.contents) ? l.contents : []).filter((x): x is string => typeof x === 'string' && !!x.trim() && !isTheContainer(name, x)) }; }).filter(l => l.contents.length)];
      // A story thing or key its contents member never put in a container still has to exist — left loose.
      // mentions, not an exact match: "Hidden lever…" in a container was missed for the brief's "A hidden lever…" and left
      // loose a second time (get-famous-or-die-trying generation, 2026-10-27).
      const all = loot.flatMap(l => l.contents ?? []);
      for (const t of briefs[i]!.things.filter(x => !mentions(all, x.item.replace(/^(a|an|the)\s+/i, '')))) loot.push({ name: `${t.item.replace(/^(a|an|the)\s+/i, '').replace(/^./, ch => ch.toUpperCase())}, lying loose`, hideDC: 10, contents: [t.item] });
      // Each lock now points at whatever holds its key.
      for (const k of keys.filter(x => x.room === p.name)) keyHolder.set(k.name, loot.find(l => (l.contents ?? []).some(x => x.toLowerCase().includes(k.item.toLowerCase())))?.name ?? k.name);
      // Only the story's own: a room's fight is bought for the party at session start (encounterBuild.ts).
      const creatures = skeleton.creatures.filter(x => here(p.name)(x.id)).map(({ thread: _t, ...x }) => x).map(c => ({ ...c, side: sideOf(c, sides) })).map(c => {
        // Trust the model for at most one boss dungeon-wide — any past the first is downgraded, never dropped.
        const isBoss = !!c.isBoss && !bossSeen;
        if (isBoss) bossSeen = true;
        const { isBoss: _rawIsBoss, ...normalized } = { ...c, creatureType: normalizeCreatureType(c.creatureType), size: capSize(normalizeCreatureSize(c.size), DUNGEON_MAX_SIZE) };
        return isBoss ? { ...normalized, isBoss: true } : normalized;
      });
      const weather = normalizeEnvironmentVfx(furnishing?.environmentVfx);
      const props = normalizePropCategories(furnishing?.propCategories);
      const spotlight = normalizeDressing(prose?.spotlight)?.slice(0, 2);
      // The spotlight is copied from the dressing (manifestStages.ts checkProse): led with, told once.
      const dressing = normalizeDressing([...spotlight ?? [], ...(Array.isArray(prose?.dressing) ? prose.dressing.filter(d => !spotlight?.includes(d)) : [])]);
      const hidden = normalizeHiddenDressing(i, prose?.hiddenDressing);
      return {
        ...base,
        ...(p.floor !== undefined ? { floor: p.floor } : {}),
        ...(p.isHallway ? { isHallway: true } : {}),
        ...(p.phase !== 'between' ? { phase: p.phase } : {}),
        ...(ROOM_EXPOSURES.includes(p.exposure as RoomExposure) && p.exposure !== 'enclosed' ? { exposure: p.exposure as RoomExposure } : {}),
        ...(prose?.description ? { description: prose.description } : {}),
        ...(spotlight ? { spotlight } : {}),
        ...(dressing ? { dressing } : {}),
        ...(hidden ? { hiddenDressing: hidden } : {}),
        ...(props ? { propCategories: props } : {}),
        ...(weather ? { environmentVfx: weather } : {}),
        ...floorOf(look, p.name),
        ...(creatures.length ? { creatures: creatures as ManifestCreature[] } : {}),
        ...(slot.encounter !== 'none' ? { encounter: { tier: slot.encounter, variants: slot.variants ?? roster.map(v => v.id), ...(slot.reason ? { reason: slot.reason } : {}), state: 'planned' as const } } : {}),
        ...(contents?.traps?.length ? { traps: contents.traps as ManifestTrap[] } : {}),
        ...(loot.length ? { loot } : {}),
      };
    });

    const draftRooms = built.map(r => r.doors?.some(d => d.keyName) ? { ...r, doors: r.doors.map(d => d.keyName ? { ...d, keyName: keyHolder.get(d.keyName) ?? d.keyName } : d) } : r);
    // After the keys found their holders: a story door's key the puzzle guards moves into its container (puzzlePlace.ts).
    const puzzleDraft = await puzzleJob;
    const puzzle = puzzleDraft ? placePuzzle(puzzleDraft, skeleton, draftRooms) : undefined;
    // The model only conceived the creatures; the numbers come from the catalogue resolve step (creatureResolve.ts).
    const resolved = await resolveRoomCreatures(draftRooms, genre, partyLevel, `a party of level ${partyLevel} player characters`, adapter, storyContext, onToken, campaignId, early?.creatures);
    const lockedRooms = dropUnreachableLocks(resolveStairLinks(resolveDoorLocks(resolved)));
    const placed = namesIn(lockedRooms, skeleton.threads.flatMap(t => t.goals.map(g => g.id)));

    // G: what marks each goal met and brings each waiting creature in, named from what is really there. Leads are the engine's: whatever carries one
    // is found, and the lead with it.
    const facts = await writeFacts(ctx, skeleton, lockedRooms, placed, adapter, onToken, progress);
    const creatureName = new Map(skeleton.creatures.map(x => [x.id, x.name]));
    const roomOfItem = (item: string) => lockedRooms.flatMap(r => r.loot ?? []).find(l => (l.contents ?? []).some(x => x.toLowerCase().includes(item.toLowerCase())));
    const leadFact = (l: CastLead): ManifestFact | undefined => {
      if (l.carrier === 'search') { const room = placement.place[l.id]; return room ? { fact: 'room_entered', name: room } : undefined; }
      const creature = creatureName.get(l.carrier);
      if (creature) return { fact: 'entity_discovered', name: creature };
      const thing = skeleton.things.find(x => x.id === l.carrier);
      const loot = thing && roomOfItem(thing.item);
      return loot ? { fact: 'loot_taken', name: loot.name } : undefined;
    };
    const threads = parseThreads(skeleton.threads.map(t => ({
      ...t,
      goals: t.goals.map(g => ({ ...g, when: facts.goals[g.id] })),
      // An opening with no fact still opens the thread: it completes on leaving, the one fact sure to come.
      ...(t.opening ? { opening: { ...t.opening, when: facts.openings[t.id] ?? { fact: 'party_exit' } } } : {}),
      leads: skeleton.leads.filter(l => l.thread === t.id).map(l => ({ id: l.id, note: l.note, when: leadFact(l) })),
    })), opening, placed);
    const spawnedRooms = resolveHolds(lockedRooms, facts.arrivals, placed);
    const theme = themeOf(look);
    const illumination = typeof look?.illumination === 'number' && Number.isFinite(look.illumination) ? Math.max(0, Math.min(1, look.illumination)) : 1;
    return { rooms: assignKeys(spawnedRooms), structureType: 'building', theme, threads, illumination, materials: collectDungeonMaterials(spawnedRooms), ...(phases.length ? { phases: phasesForStory(phases) } : {}), ...(roster.length ? { roster } : {}), ...(puzzle ? { puzzle } : {}) };
  } catch (err) {
    logError('dungeon/manifest:fetchManifest', err);
    return fallback();
  }
}

const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
/** A side's name, spelled one way: Unicode dashes and quotes folded, spacing collapsed. */
const sideName = (v: unknown) => typeof v === 'string' && v.trim() ? v.normalize('NFKC').replace(/[\u2010-\u2015]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim() : undefined;
/** A creature's side, as one of the cast's when it is one in another spelling; a creature naming only itself fights for
 * the cast's first side (a guard who writes his own name has no side of his own). */
function sideOf(c: { name?: unknown; side?: unknown }, sides: string[]): string | undefined {
  const own = sideName(c.side);
  if (!own) return undefined;
  const same = sides.find(x => x.toLowerCase().replace(/^the /, '') === own.toLowerCase().replace(/^the /, ''));
  if (same) return same;
  return own === sideName(c.name) && sides[0] && !/party/i.test(own) ? sides[0] : own;
}

/** What a fact may name: placed rooms, creatures, loot and traps, by exact name. */
export interface PlacedNames { room: Set<string>; creature: Set<string>; loot: Set<string>; trap: Set<string>; goal: Set<string> }
const emptyNames = (): PlacedNames => ({ room: new Set(), creature: new Set(), loot: new Set(), trap: new Set(), goal: new Set() });
/** `goals`: the strands' goal ids, for a fact that waits on one (goal_met). */
export function namesIn(rooms: ManifestRoom[], goals: string[] = []): PlacedNames {
  return {
    goal: new Set(goals),
    room: new Set(rooms.map(r => r.name)),
    creature: new Set(rooms.flatMap(r => (r.creatures ?? []).map(c => c.name))),
    loot: new Set(rooms.flatMap(r => (r.loot ?? []).map(l => l.name))),
    trap: new Set(rooms.flatMap(r => (r.traps ?? []).map(t => t.name))),
  };
}

const FACTS: readonly ManifestFact['fact'][] = ['room_entered', 'entity_discovered', 'creature_dead', 'npc_left', 'loot_taken', 'item_held', 'item_gone', 'trap_sprung', 'party_exit', 'goal_met'];
const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';

/** A fact that names something actually placed, or undefined. */
export function cleanFact(raw: unknown, placed: PlacedNames): ManifestFact | undefined {
  const r = (raw ?? {}) as Record<string, unknown>;
  const fact = FACTS.find(f => f === r.fact);
  const name = str(r.name), item = str(r.item);
  switch (fact) {
    case 'party_exit': return { fact };
    case 'item_held': case 'item_gone': return item ? { fact, item } : undefined;
    case 'room_entered': return placed.room.has(name) ? { fact, name } : undefined;
    case 'creature_dead': case 'npc_left': return placed.creature.has(name) ? { fact, name } : undefined;
    case 'loot_taken': return placed.loot.has(name) ? { fact, name } : undefined;
    case 'trap_sprung': return placed.trap.has(name) ? { fact, name } : undefined;
    case 'entity_discovered': return placed.creature.has(name) || placed.loot.has(name) || placed.trap.has(name) ? { fact, name } : undefined;
    case 'goal_met': return placed.goal.has(name) ? { fact, name } : undefined;
    default: return undefined;
  }
}

/**
 * The model's threads, checked against what it actually placed in this same response. A goal whose fact names
 * nothing real becomes a judged one (the Director marks it) rather than being dropped; a thread with no id, name or
 * premise is dropped. An opening quest given (`opening`) is authoritative: it becomes the opening of the revealed
 * thread that carries its id — or the first revealed thread, or a thread of its own — with the model's "when" if it
 * named something real, else leaving the dungeon (the one fact that always comes). A revealed thread with no opening
 * is hidden instead — the Director surfaces it with a beat.
 */
export function parseThreads(raw: unknown, opening: OpeningQuest[], placed: PlacedNames): ManifestThread[] {
  const seen = new Set<string>();
  const threads: ManifestThread[] = [];
  for (const t of Array.isArray(raw) ? raw as Record<string, unknown>[] : []) {
    const id = str(t.id), name = str(t.name), premise = str(t.premise);
    if (!id || !name || !premise || seen.has(id)) continue;
    seen.add(id);
    const goals = (Array.isArray(t.goals) ? t.goals as Record<string, unknown>[] : []).flatMap(g => {
      const gid = str(g.id), description = str(g.description);
      if (!gid || !description || seen.has(gid)) return [];
      seen.add(gid);
      const when = cleanFact(g.when, placed);
      return [{ id: gid, description, task: str(g.task) || description, ...(when ? { when } : {}) }];
    });
    const o = (t.opening ?? {}) as Record<string, unknown>;
    const openingWhen = cleanFact(o.when, placed);
    const parsedOpening = str(o.id) && str(o.name) && str(o.description) && openingWhen ? { id: str(o.id), name: str(o.name), description: str(o.description), when: openingWhen } : undefined;
    // A lead must name something placed — one that finds nothing could never be found.
    const leads = (Array.isArray(t.leads) ? t.leads as Record<string, unknown>[] : []).flatMap(l => {
      const lid = str(l.id), note = str(l.note), when = cleanFact(l.when, placed);
      if (!lid || !note || !when || seen.has(lid)) return [];
      seen.add(lid);
      return [{ id: lid, note, when }];
    });
    threads.push({ id, name, premise, stakes: str(t.stakes), revealed: t.revealed === true && !!parsedOpening, goals, ...(parsedOpening ? { opening: parsedOpening } : {}), ...(leads.length ? { leads } : {}) });
  }
  const seed = opening[0];
  if (!seed) return threads;
  const host = threads.find(t => t.opening?.id === seed.id) ?? threads.find(t => t.revealed) ?? threads[0];
  const fixed = { ...seed, when: host?.opening?.when ?? { fact: 'party_exit' as const } };
  if (host) return threads.map(t => t === host ? { ...t, revealed: true, opening: fixed } : t);
  return [{ id: seed.id, name: seed.name, premise: seed.description, stakes: '', revealed: true, goals: [], opening: fixed }];
}

const VALID_DOOR_STATES: readonly DoorState[] = ['none', 'open', 'closed', 'locked'];

// Every locked door not otherwise given one gets this Thieves' Tools DC — "every locked door has
// a lockpick DC" is a hard guarantee, not something the model can skip by omission.
const DEFAULT_LOCKPICK_DC = 15;

// Validates every room's `doors` entries the same conservative way as parseThreads: an entry
// pointing at a room that doesn't exist is dropped outright; a 'locked' entry whose keyName
// doesn't match a real loot item anywhere in this dungeon is downgraded to 'closed' rather than
// shipped as a door nothing can ever open. Every loot item that DOES end up as a real key has its
// hideDC forced to -99 here — a key is never gated behind a hard search, regardless of whatever
// the model proposed for it. Every door that stays 'locked' gets a valid lockpickDC either way.
export function resolveDoorLocks(rooms: ManifestRoom[]): ManifestRoom[] {
  const roomNames = new Set(rooms.map(r => r.name));
  const lootNames = new Set(rooms.flatMap(r => (r.loot ?? []).map(l => l.name)));

  const keysUsed = new Set<string>();
  const fixedRooms = rooms.map(r => {
    if (!r.doors?.length) return r;
    const doors = r.doors
      .filter(d => typeof d.toRoom === 'string' && roomNames.has(d.toRoom))
      .map(d => {
        const state = VALID_DOOR_STATES.includes(d.state!) ? d.state! : 'closed';
        // What it is — "Cell door", "Portcullis" — and whether it's bars (seen through while shut). A doorway has neither.
        const label = typeof d.label === 'string' && d.label.trim() && state !== 'none' ? { label: d.label.trim().slice(0, 40) } : {};
        const barred = d.barred === true && state !== 'none' ? { barred: true } : {};
        if (state !== 'locked') return { toRoom: d.toRoom, state, ...label, ...barred };
        if (typeof d.keyName !== 'string' || !lootNames.has(d.keyName)) return { toRoom: d.toRoom, state: 'closed' as const, ...label, ...barred };
        keysUsed.add(d.keyName);
        const lockpickDC = typeof d.lockpickDC === 'number' && Number.isFinite(d.lockpickDC) ? Math.max(1, Math.min(30, Math.round(d.lockpickDC))) : DEFAULT_LOCKPICK_DC;
        return { toRoom: d.toRoom, state, keyName: d.keyName, lockpickDC, ...label, ...barred };
      });
    return { ...r, doors };
  });

  if (!keysUsed.size) return fixedRooms;
  return fixedRooms.map(r => {
    if (!r.loot?.some(l => keysUsed.has(l.name))) return r;
    return { ...r, loot: r.loot.map(l => keysUsed.has(l.name) ? { ...l, hideDC: -99 } : l) };
  });
}

// Same conservative-parsing discipline as resolveDoorLocks: an isStairwell room's stairsTo must
// resolve to another room that (a) exists and (b) is itself isStairwell — anything else means the
// model authored a stairwell with no real pair, which buildingLayout.ts could never place a
// working 'stairs' entity for. Rather than ship that broken, this demotes the room back to an
// ordinary one (isStairwell/stairsTo both dropped) instead of dropping the room entirely — same
// "never lose a room, just downgrade its special behavior" convention resolveDoorLocks uses for
// an unresolvable lock.
export function resolveStairLinks(rooms: ManifestRoom[]): ManifestRoom[] {
  const stairwellNames = new Set(rooms.filter(r => r.isStairwell).map(r => r.name));

  // Pass 1: greedily accept edges in array order, each accepted edge claiming BOTH its rooms —
  // this is what stops a 3-way tangle (A->B and C->B both naming the same target) from surviving
  // into buildingLayout.ts as two 'stairs' entities stacked on B's one 2x2 cell. First valid
  // claimant wins, same "first-come" discipline resolveDoorLocks already uses
  // elsewhere in this file. A room with no stairsTo of its own (the one-directional case — only
  // the OTHER side names it) contributes no claim here but can still be claimed BY that other room.
  const claimed = new Set<string>();
  for (const r of rooms) {
    if (!r.isStairwell) continue;
    const hasValidTarget = typeof r.stairsTo === 'string' && r.stairsTo !== r.name && stairwellNames.has(r.stairsTo);
    if (hasValidTarget && !claimed.has(r.name) && !claimed.has(r.stairsTo!)) {
      claimed.add(r.name);
      claimed.add(r.stairsTo!);
    }
  }

  // Pass 2: keep every room that ended up claimed (as either side of an accepted edge) exactly as
  // authored; downgrade everything else — an isStairwell room with no accepted edge, whether its
  // own target was invalid or already taken by an earlier claimant.
  return rooms.map(r => {
    if (!r.isStairwell || claimed.has(r.name)) return r;
    const { isStairwell: _isStairwell, stairsTo: _stairsTo, ...rest } = r;
    return rest;
  });
}

/**
 * A locked door whose key can never be reached is a wall. resolveDoorLocks only checks the key
 * EXISTS; this checks the party can get to it. Walks the room graph (connectsTo plus stair pairs)
 * from the entrance, only through a locked door once its key's room has been reached, repeating
 * until nothing new opens. Any lock still shut at the end — its key behind itself, or behind a
 * chain of locks that loops back — is downgraded to 'closed'. Downgrading can open more of the
 * map, so the walk reruns until every surviving lock is solvable.
 */
export function dropUnreachableLocks(rooms: ManifestRoom[]): ManifestRoom[] {
  let current = rooms;
  for (;;) {
    const keyRoom = new Map(current.flatMap(r => (r.loot ?? []).map(l => [l.name, r.name] as const)));
    const lockOn = (a: ManifestRoom, b: ManifestRoom) =>
      [...(a.doors ?? []).filter(d => d.toRoom === b.name), ...(b.doors ?? []).filter(d => d.toRoom === a.name)]
        .find(d => d.state === 'locked')?.keyName;
    const byName = new Map(current.map(r => [r.name, r]));
    const neighbours = new Map(current.map(r => [r.name, new Set<string>()]));
    for (const r of current) {
      for (const n of [...(r.connectsTo ?? []), ...(r.stairsTo ? [r.stairsTo] : [])]) {
        if (!byName.has(n)) continue;
        neighbours.get(r.name)!.add(n);
        neighbours.get(n)!.add(r.name);
      }
    }
    const start = current.find(r => r.role === 'entrance') ?? current[0];
    if (!start) return current;
    const reached = new Set([start.name]);
    for (let grew = true; grew;) {
      grew = false;
      for (const name of [...reached]) {
        for (const n of neighbours.get(name)!) {
          if (reached.has(n)) continue;
          const key = lockOn(byName.get(name)!, byName.get(n)!);
          if (key && !reached.has(keyRoom.get(key) ?? '')) continue;
          reached.add(n);
          grew = true;
        }
      }
    }
    const stuck = new Set(current.flatMap(r => (r.doors ?? [])
      .filter(d => d.state === 'locked' && !reached.has(keyRoom.get(d.keyName ?? '') ?? ''))
      .map(d => `${r.name}|${d.toRoom}`)));
    if (!stuck.size) return current;
    current = current.map(r => !r.doors?.some(d => stuck.has(`${r.name}|${d.toRoom}`)) ? r : {
      ...r,
      doors: r.doors.map(d => stuck.has(`${r.name}|${d.toRoom}`) ? { toRoom: d.toRoom, state: 'closed' as const, ...(d.label ? { label: d.label } : {}), ...(d.barred ? { barred: true } : {}) } : d),
    });
  }
}

/** Settles every waiting creature (`appears`) against stage G's arrivals: the fact that brings it in, by its name — or,
 * with none, held for the Director to bring. */
export function resolveHolds(rooms: ManifestRoom[], arrivals: Record<string, unknown>, placed: PlacedNames): ManifestRoom[] {
  return rooms.map(r => !r.creatures?.length ? r : {
    ...r,
    creatures: r.creatures.map(c => {
      if (!c.appears) return c;
      const when = cleanFact(arrivals[c.name], placed);
      return { ...c, ...(when ? { when } : {}) };
    }),
  });
}
