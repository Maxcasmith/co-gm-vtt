import type { CreatureConcept, EnemyStatBlock, DungeonMaterialSpec, DungeonStylePack, DungeonStructureType, MaterialCategory, PropCategory, CampaignGenre, RoomExposure, EnvironmentVfx, EnvironmentVfxKind } from 'shared';
import { capSize, cleanTemperament, CREATURE_TYPES, DUNGEON_MAX_SIZE, DUNGEON_SIZES, ENVIRONMENT_VFX_KINDS, ENV_VFX_DEFAULTS, FALLING_VFX_KINDS, MATERIAL_CATEGORIES, PICKABLE_ROLES, ROOM_EXPOSURES, normalizeCreatureSize, normalizeCreatureType, slugifyTheme, formatWorldTime, skyAt, skyLine, timeOfDay } from 'shared';
import { FLOOR_PROP_CATEGORIES } from './propDressing.ts';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { buildGenreTileBlock } from './genreTiles.ts';
import { logError } from '../logger.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { resolveCreatures } from './creatureResolve.ts';
import { writeBossKit, type BossClue } from './bossKit.ts';
import { CAMPAIGNS_DIR, calendarOf, listCharacters, readManifest } from '../storage.ts';
import { bossCr } from '../combat/dice.ts';
import { ROLE_TEMPLATES } from '../combat/ai/roleTemplates.ts';
import { DEFAULT_ENEMY_SIDE, sideText } from '../session-processor/imagePrompts.ts';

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

/** A room's creature. `appears` names the thread milestone whose meeting brings it onto the map — the room
 * it's listed under is where it appears. Omitted = there from the beginning. */
export type ManifestCreature = EnemyStatBlock & { appears?: string };

/** A milestone's or an opening beat's completion as the manifest writes it — by name. dungeon/index.ts resolves
 * names to ids once everything is placed (resolveThreads), the same way a locked door's keyName is resolved. */
export interface ManifestFact {
  fact: 'room_entered' | 'entity_discovered' | 'creature_dead' | 'npc_left' | 'loot_taken' | 'item_held' | 'item_gone' | 'trap_sprung' | 'party_exit';
  /** A room's name (room_entered), or a placed creature/loot/trap's (the rest but the item facts and party_exit). */
  name?: string;
  /** item_held / item_gone — a word or two naming the item ("onyx pendant"), matched loosely. */
  item?: string;
}

/** One strand of the dungeon's story as the manifest writes it (see DungeonThread). */
export interface ManifestThread {
  id: string;
  name: string;
  premise: string;
  stakes: string;
  revealed: boolean;
  /** `when` absent = a judged milestone, ticked by the Director. */
  milestones: { id: string; description: string; when?: ManifestFact }[];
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
  creatures?: ManifestCreature[];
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
function normalizeMaterialCategory(c: unknown): MaterialCategory {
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
function normalizePropCategories(categories: unknown): PropCategory[] | undefined {
  if (!Array.isArray(categories) || !categories.length) return undefined;
  const normalized = [...new Set(categories.filter((c): c is PropCategory => (FLOOR_PROP_CATEGORIES as readonly unknown[]).includes(c)))];
  return normalized.length ? normalized : ['decor'];
}

function normalizeDressing(dressing: unknown): string[] | undefined {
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

function normalizeHiddenDressing(roomIndex: number, hiddenDressing: unknown): { id: string; text: string; hideDC: number }[] | undefined {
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
  { name: 'Entrance', size: 'medium', role: 'entrance', material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood' },
  { name: 'Guard Room', size: 'small', material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood', creatures: [{ id: 'guard-1', name: 'Guard', cr: 0.25, hp: 11, ac: 12, speed: 30, stats: { str: 13, dex: 12, con: 12, int: 10, wis: 10, cha: 10 }, attacks: [{ name: 'Spear', bonus: 3, damage: '1d6+1' }], creatureType: 'Humanoid', size: 'Medium', side: 'Enemies', appearance: 'A weary human guard in scuffed leather armor, iron spear in hand, a plain steel cap pulled low.' }] },
  { name: 'Storage Room', size: 'small', material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood', loot: [{ name: 'Supplies', hideDC: 8, contents: ['a coil of rope', 'a half-empty waterskin'] }] },
  { name: 'Junction', size: 'small', material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood' },
  { name: 'Vault', size: 'medium', material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood', traps: [{ name: 'Trapped Chest', hideDC: 15, kind: 'damage', saveAbility: 'dex', dc: 13, damageFormula: '1d4', damageType: 'Piercing' }], loot: [{ name: 'Treasure Chest', hideDC: 12, contents: ['10 gold pieces (gp)'] }] },
  { name: 'Inner Chamber', size: 'large', material: 'wood', materialDescription: GENERIC_WOOD_DESC, materialCategory: 'wood', creatures: [{ id: 'boss-1', name: 'Boss', cr: 1, hp: 27, ac: 14, speed: 30, stats: { str: 15, dex: 13, con: 14, int: 10, wis: 11, cha: 12 }, attacks: [{ name: 'Greatsword', bonus: 5, damage: '2d6+3' }], multiattack: 2, creatureType: 'Humanoid', size: 'Medium', role: 'Boss', isBoss: true, side: 'Enemies', appearance: 'A towering armored warlord, a notched greatsword resting on one shoulder, a battle-scarred face set in a cold glare.' }], role: 'exit' },
];

/** What the manifest model writes for a creature now — a concept, not a stat block. */
type RawCreatureConcept = Partial<CreatureConcept> & { appears?: string; side?: unknown; temperament?: unknown; meets?: unknown; regard?: unknown; lairs?: unknown };

/** How far above the party's level an outmatched creature's CR is floored — "run", not "fight". */
const OUTMATCHED_CR_ABOVE_LEVEL = 4;

/** One creature as the dungeon call conceives it — shared with Test Battle's boss generation (testBattle/bosses.ts), so a
 * test boss is conceived in exactly the dungeon's words. */
export const CREATURE_FIELDS = `{
        "id": "string, unique per creature",
        "name": "string — this creature's own name, flavoured to the location (e.g. 'Mechanic Zombie'). A person the party can talk to — a captive, a leader, anyone the lore names — goes by their personal name from the lore (e.g. 'Elsa Varn'), never only a role ('Miller's Daughter'). No stat numbers here — they are written in a later step.",
        "creatureType": "one of: ${CREATURE_TYPES.join('|')} — the D&D creature type as printed (an undead dragon is Undead)",
        "size": "one of: ${DUNGEON_SIZES.join('|')} — the D&D size as printed on its stat block",
        "role": "how it fights, one of: ${PICKABLE_ROLES.map(r => `${r} (${ROLE_TEMPLATES[r].description})`).join(' | ')}. Omit for the boss — the game gives it its own.",
        "targetCr": "number — the CR this creature should be for this party (e.g. 0.25)",
        "appearance": "string — 1-2 sentence physical description (build, coloring, notable features, worn/carried gear). No narrative framing, just what it looks like — this feeds an image generator, not the read-aloud text. Keep it non-graphic: no blood, gore, open wounds, exposed organs/bone/muscle or severed parts — convey menace through build, posture, colouring, clothing and expression.",
        "side": "string — who this creature fights for, a short name (e.g. The Ashcult). Use the EXACT same name for every creature in the dungeon that would fight together, and a different one for rivals that would also attack each other (two factions, a beast the cultists keep away from). Most dungeons are one side.",
        "temperament": { "bargaining": 0-1, "bravery": 0-1, "faith": 0-1, "greed": 0-1, "pride": 0-1, "suspicion": 0-1 } — how it can be talked out of a fight. bargaining: will it deal at all (0 = mindless, a beast in a frenzy, or a thrall bound to its master — it can never be talked down). bravery: holds against threats and losses (low = breaks and runs). faith: devotion to its master or cause (a thrall is 1). greed: swayed by payment. pride: takes threats and insults badly. suspicion: sees through lies.,
        "meets": "attacks|talks — how it meets the party. attacks: on sight (beasts, the mindless, guards, most monsters — and a boss that is only a horror). talks: it holds and speaks first, and turns on them when the talk gives it cause — a master, a schemer, a captor with terms, a boss with something to say; captives and the frightened talk too.",
        "regard": "number 0-100 — how it feels about the party when they first meet: 50 neutral, 0 wants them dead, 100 overjoyed (a captive praying for rescue). Matters for those who talk.",
        "appears": "string — omit for a creature that is here from the start. Otherwise the EXACT \"id\" of a thread milestone below: the creature is NOT on the map until that milestone is met, then appears in this room. Use it for threats the story brings in — a master who rises when his anchor breaks, guards who come when the alarm sounds.",
        "isBoss": "boolean — omit for all but at most one creature: the boss (see the boss rule below)",
        "lairs": "boolean — the boss only: true when this place is its own home, where it lives and rules; false when it is only here — raiding it, visiting, holding it for someone else",
        "outmatched": "boolean — omit unless this creature \"appears\" and the scenario means the party to RUN from it, not fight it (the chase in a survival-horror beat). true puts it far beyond the party (CR at least party level + ${OUTMATCHED_CR_ABOVE_LEVEL}), ignoring the party-scaling rule below. Its milestone's thread must make fleeing the clear call."
      }`;

/** Who the boss is — the same rule wherever a boss is conceived. */
export const BOSS_RULE = `At most ONE creature in the entire dungeon may have "isBoss": true — the climactic final threat. When the story context names a villain, leader or monster the party is here to defeat or end, that creature IS the boss: set it. Otherwise set it only when the scenario genuinely builds toward one final threat. Leave every other creature without the field entirely; a dungeon with no such threat has no boss.`;

export function toConcept(raw: RawCreatureConcept, id: string, partyLevel: number, partySize = 4): CreatureConcept {
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Creature';
  const targetCr = typeof raw.targetCr === 'number' && Number.isFinite(raw.targetCr) && raw.targetCr >= 0 ? raw.targetCr : 0.25;
  // Only a creature a milestone brings in can be outmatched — one sitting there from the start would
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
async function resolveRoomCreatures(rooms: ManifestRoom[], genre: CampaignGenre | undefined, partyLevel: number, partySize: number, partyContext: string, adapter: StoryProviderAdapter, story: string, onToken: (t: string) => void, campaignId?: string): Promise<ManifestRoom[]> {
  const raws = rooms.flatMap(r => (r.creatures ?? []) as RawCreatureConcept[]);
  const resolved = await resolveCreatures(raws.map((raw, i) => toConcept(raw, `concept-${i}`, partyLevel, partySize)), genre, partyContext, adapter);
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
  return rooms.map(clued).map(room => room.creatures?.length
    ? {
      ...room,
      creatures: (room.creatures as RawCreatureConcept[]).map((raw, i) => {
        const block = blocks[n++]!; // resolveCreatures returns exactly one block per concept, in order
        return { ...block, id: typeof raw.id === 'string' && raw.id ? raw.id : `${slugifyTheme(room.name)}-creature-${i}`, side: sideText(raw.side) ?? DEFAULT_ENEMY_SIDE.name, ...(cleanTemperament(raw.temperament) ? { temperament: cleanTemperament(raw.temperament)! } : {}), ...meeting(raw), ...(raw.appears ? { appears: raw.appears } : {}) };
      }),
    }
    : room);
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

export async function fetchManifest(
  name: string,
  dungeonType: string,
  adapter: StoryProviderAdapter,
  storyContext = '',
  roomRange: [number, number] = [6, 10],
  partySize = 4,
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
): Promise<DungeonManifest> {
  if (isGeneric(name)) {
    // Test/debug dungeons never reach a real LLM call, so nothing here can name this dungeon's (fixed, generic)
    // content — the opening completes on leaving, the one fact guaranteed to eventually come.
    return { rooms: assignKeys(GENERIC_ROOMS), structureType: 'organic', theme: 'high_fantasy', threads: parseThreads([], opening, emptyNames()), illumination: 1, materials: collectDungeonMaterials(GENERIC_ROOMS) };
  }

  const contextBlock = storyContext
    ? `\nRecent story context (what's actually happening — use this to decide what belongs in each room, not just the genre label):\n${storyContext}\n`
    : '';
  const questsBlock = opening.length
    ? `\nThis dungeon's opening quest is already decided — do not invent a different one, and design rooms, creatures, and loot to actually serve it (a rescue needs a captive placed somewhere; "retrieve X" needs X seeded as loot). Make it the "opening" of your one revealed thread, id/name/description verbatim; YOU decide its "when", and everything else in every thread:\n${opening.map(q => `- ${q.id} — ${q.name}: ${q.description}`).join('\n')}\n`
    : '';
  const loreBlock = lore
    ? `\nThe lore this place stands on (established — build from it):\n${lore}\nName people, relics, orders and events only from this lore; invent no other proper nouns. Rooms, dressing and leads show it the way a visitor would meet it (a portrait, an inscription, a relic, a grave), never as a history lesson.\n`
    : '';
  // The sky is the campaign's (shared climate.ts), so the rooms are described under the weather the game will draw.
  const weather = campaignId && worldTimeSecs !== undefined ? `\nWeather outdoors right now: ${skyLine(skyAt(campaignId, calendarOf(campaignId, await readManifest(campaignId)), worldTimeSecs), timeOfDay(worldTimeSecs) === 'night')}. The game draws it in every open-air room itself — describe open rooms, and what blows or drips in through doors and windows, to fit it.` : '';
  const timeBlock = worldTimeSecs === undefined ? '' : `\nCurrent in-world time: ${formatWorldTime(worldTimeSecs)} (${timeOfDay(worldTimeSecs)}).${weather} Anything that reaches in from outside — light through a window, grate or open door, street or yard noise — must fit this time (no daylight at night). The game lights open and windowed rooms from this clock itself (each room's "exposure"); "illumination" is the light of the enclosed spaces only.\n`;
  const genreBlock = await buildGenreTileBlock(genre);
  const themeFallback = genre ? `a theme fitting a ${genre.tone} ${genre.setting} world` : 'high_fantasy';

  const [minRooms, maxRooms] = roomRange;
  // Every dungeon gets at least one thread. A dungeon crawl IS the whole game and ends when every thread is
  // resolved, so it needs enough strands to be a whole story.
  const threadCount = dungeonType === 'dungeon-crawl'
    ? 'between 3 and 5 threads — this dungeon IS the whole game, and it ends when every thread has been resolved one way or another'
    : 'between 1 and 3 threads, never an empty array';
  const prompt = `You are a location architect. Lay out "${name}" as a floor plan of connected ROOMS. A room is any distinct PLACE a party can stand in — indoors or out: a street, a parking lot, a courtyard, a cave chamber and a kitchen are all rooms.

Return ONLY valid JSON, no markdown fences, no explanation (a "fact", used in "threads", is described after the shape):
{
  "theme": "string — a short lowercase keyword for this location's overall art style/setting, e.g. high_fantasy. Pick whatever actually fits the genre; if nothing fits, use ${themeFallback}.",
  "illumination": "number 0-1 — the ambient light of this location's ENCLOSED spaces (rooms with no daylight), on a continuous scale, not a pick between a few fixed labels. Daylight is not yours to add: the game lights open-air and windowed rooms from the clock (each room's \"exposure\"). 1.0 = lamps/torches everywhere, 0.9 = bright interior with a few shadowed corners, 0.7 = overcast daylight or a well-lit room with some unlit spots, 0.55 = dusk or scattered torchlight, 0.4 = single flickering light source in an otherwise dark room, 0.2 = deep dusk or moonlight only, 0.05 = almost no light, a sliver under a door, 0.0 = pitch black, no ambient light source at all. Weigh the enclosed spaces' own light sources (lamps, torches, hearths, glowing things, depth underground) and land on the specific number those imply — don't default to the midpoint.",
  "rooms": [
    {
      "name": "string",
      "size": "small|medium|large",
      "role": "entrance|exit — omit for a normal room. Mark exactly as many entrance/exit rooms as make sense for this location (usually one of each, sometimes more).",
      "exposure": "open|windowed|enclosed — how much sky this room gets. open: under the open sky (a courtyard, yard, roofless ruin, street, clearing). windowed: indoors with windows, skylights or arrow-slits letting daylight in. enclosed: no daylight at all (a cellar, crypt, inner corridor, cave, sealed vault). The game lights open and windowed rooms from the clock.",
      "environmentVfx": [{ "kind": "fog|embers|motes — the room's own air, drawn inside it. fog: mist, damp haze, steam or smoke hanging in the air. embers: sparks rising off fire, coals or something burning. motes: small glowing specks hanging in the air — fireflies, spores, dust in light, drifting magic. Never rain or snow: falling weather comes only from the location's \"weather\", which the game draws in every open room itself. Omit the whole field for most rooms — a room only gets this when the air itself is a notable part of it.", "color": "string #rrggbb — the tint; omit for the natural colour (grey fog, orange embers) unless the place gives it a different one", "intensity": "number 0-1 — how much: a thin haze is low, a bank you can barely see through is high", "speed": "number 0-1 — how fast it rises or drifts", "opacity": "number 0-1 — how visible", "direction": "number, degrees — the drift: 0 = toward east, 90 = toward south", "scale": "number 0-1 — how large each spark, speck or fog bank is" }],
      "isHallway": "boolean — true if this room's job is passage/circulation (a corridor or hallway) rather than being a destination in itself. Never use this for a stairwell — see isStairwell below.",
      "floor": "number — omit for single-floor locations. Which floor this room sits on: omit or 0 for the ground floor, negative for a basement (-1, -2...), positive for upper floors (1, 2...). Decide the total floor count yourself, from what this location actually is (a house is 1-2 floors, a school 2-3, a mansion 2-4, a police precinct might have a basement). The ${minRooms}-${maxRooms} rooms are DISTRIBUTED across however many floors you choose, never added on top — a 16-room 3-floor building has roughly 5-6 rooms per floor, not 16 per floor.",
      "isStairwell": "boolean — multi-floor locations only. true if this room IS the vertical connection between two floors. Always exactly a 2x2 footprint regardless of \"size\" — don't bother sizing it. Comes out of the same room budget as every other room.",
      "stairsTo": "string — isStairwell rooms ONLY. The EXACT \"name\" of the other isStairwell room (on the adjacent floor) this one connects to. Every floor transition needs exactly one such pair — one isStairwell room on each side, naming each other. Separate from \"connectsTo\": this is the vertical link, connectsTo is still how this room wires into its OWN floor's layout.",
      "connectsTo": "string[] — REQUIRED for every room. Names of the other rooms on THIS SAME FLOOR in this list that this room directly opens onto (a door or opening exists there). Every room must be reachable from its floor's entrance/stairwell through this graph — no isolated rooms. Never list a room from a different floor here — floors connect only via isStairwell/stairsTo.",
      "doors": [{ "toRoom": "string — one of this room's connectsTo names. Declare EVERY connection once (from either side) — each one is a decision about what stands there.", "state": "none|open|closed|locked — 'none' means NO door at all, just an open way through (a street running into a parking lot, a cave passage). 'open' is a door standing open — as common as a shut one: a hall's doors propped wide, a kitchen door left ajar, an abandoned place's doors hanging open. 'closed' is shut but unlocked — a bedroom, a store room, anywhere kept private or warm. 'locked' REQUIRES keyName. Mix them as the real place would.", "label": "string — what this door IS, 2-3 words, shown to the players: 'Cell door', 'Portcullis', 'Iron gate', 'Chapel doors', 'Trapdoor'. Omit for a plain wooden door. A gate, grille or portcullis is a door here, never furniture.", "barred": "boolean — true when it can be seen through while shut (bars, a grille, a portcullis, a gate). Omit for a solid door.", "keyName": "string — 'locked' only. Must be the EXACT \"name\" of a loot entry placed somewhere in THIS response, ideally in a different room than either side of this door. That loot entry is the key — it is always trivially found (no hard search) once discovered.", "lockpickDC": "number 10-20 — 'locked' only. The DC to bypass this specific lock with Thieves' Tools instead of the key, scaled to how sturdy/important it is. Never hinted at anywhere in room text, same discipline as a trap's hidden DC." }],
      "material": "string — short lowercase key (1-2 words, e.g. wood, cracked-stone, wet-sand) naming this room's floor material, fitting its actual purpose (grass for an outdoor/dirt-floored space, wood for an indoor wood-floored room, stone for an indoor stone-floored room like a dungeon or crypt).",
      "materialDescription": "string — vivid visual description of this exact floor texture's appearance (color, wear, pattern) for an image generator. Reuse the EXACT SAME material key AND description verbatim across every room that should share the same texture (e.g. two plain-stone rooms both use key 'stone' with identical wording) rather than inventing near-duplicate keys for the same material — this dungeon may use AT MOST 16 distinct material keys in total across all rooms.",
      "materialCategory": "one of: ${MATERIAL_CATEGORIES.join('|')} — the coarse real-world material family this room's floor belongs to. Pick whichever actually matches; this is separate from \"material\" above (that's a specific short label, this is always one of this fixed list).",
      "materialReuse": "boolean — omit this. Copying a \"material\" key verbatim from the already-available list below reuses its art automatically. Set false ONLY when you want different art under a key that is already on that list.",
      "description": "string — 1-2 sentence read-aloud description for the moment a party first steps into this room. Evocative, sensory, scene-setting. It may place a notable door or gate this room's "doors" declare, by its side of the room (\"a rusted portcullis bars the east end\"). Never mention who is present or what they do — this text is shown verbatim regardless of which characters enter or when.",
      "creatures": [${CREATURE_FIELDS}],
      "traps": [{
        "name": "string — pure sensory/flavor description of the trap. NEVER include a DC, a skill name, or how to beat it — e.g. write 'a swollen door with a rusted latch', never 'a swollen door (DC 14 Athletics to force)'.",
        "hideDC": 14,
        "kind": "damage|seal — 'damage' actually hurts whoever triggers it (a blade, a dart, a fall). 'seal' does NOT deal damage — it's an environmental consequence like a door slamming shut or an alarm sounding, meant to be worked around, not survived.",
        "saveAbility": "str|dex|con|int|wis|cha — kind:'damage' only, whichever ability makes sense for dodging/resisting it",
        "dc": "number — kind:'damage' only, the save DC",
        "damageFormula": "string, e.g. '2d10' — kind:'damage' only, scale it to the party's level, not always the maximum",
        "damageType": "string, e.g. Piercing — kind:'damage' only",
        "escapeSkill": "string, e.g. Athletics — kind:'seal' only, the skill that would resolve the consequence",
        "escapeDC": "number — kind:'seal' only, the DC for escapeSkill",
        "disarmDC": "number 10-20 — either kind. The Thieves' Tools DC to neutralize this trap before it ever triggers (a Trap Disarm Kit rolls against this). Scale it to how well-hidden/dangerous the trap is. Never hinted at anywhere, same discipline as escapeDC."
      }],
      "loot": [{ "name": "string — the container or where it's found, e.g. 'Treasure Chest', 'Loose Floorboard'", "hideDC": 8, "contents": ["string — a specific item actually inside, e.g. '15 gold pieces (gp)', 'a silver locket'. 1-3 entries. Coins are always their own entry: a number, the metal, then the marker — (pp), (gp), (ep), (sp) or (cp) — e.g. '8 silver pieces (sp)'. The marker is how the game puts them in the purse, so only coins get one: 'a gold chain worth 50 gp' is an item. This is the ONLY source of truth for what's in it — nothing else gets improvised when a player opens it. Never the container itself: a coffin's contents are what lies in it, never 'a silk-lined coffin'."] }],
      "propCategories": "string[] — one of: ${FLOOR_PROP_CATEGORIES.join('|')}. Which KINDS of furniture/decor this room needs, not the objects themselves (those are decided separately). Pick every category a real room of this type would contain and no more: a diner is [\\"seating\\",\\"surface\\",\\"appliance\\",\\"cooking\\"], a walk-in freezer is [\\"storage\\",\\"container\\",\\"machinery\\"], a barracks is [\\"bedding\\",\\"storage\\",\\"lighting\\"]. Omit entirely for a room that really is bare (a stripped corridor, a collapsed passage).",
      "dressing": ["string — a short ambient sensory or set-dressing detail, always visible the instant a party enters (no roll needed, no sprite generated). E.g. 'Cold draft from a cracked window', 'Faint smell of tallow smoke', 'Scorch marks streak the ceiling.'"],
      "hiddenDressing": [{
        "text": "string — a set-dressing detail that needs a hard search to notice (nothing worth a full loot/trap entry, but not ambient either — e.g. a faded symbol scratched under a shelf, a second set of footprints in the dust).",
        "hideDC": 14
      }]
    }
  ],
  "threads": [
    {
      "id": "kebab-slug, unique",
      "name": "Short name for this strand of the story (2-6 words)",
      "premise": "2-3 sentences: what is really going on in this strand — who wants what, what is hidden where. Never shown to players; the game's Director reads it to make the dungeon react.",
      "stakes": "1-2 sentences: what is at risk, and what becomes of the world if the party leaves this unresolved.",
      "revealed": "boolean — true ONLY for the one strand the party arrives knowing about (why they came). Every other strand starts hidden and surfaces in play.",
      "milestones": [{
        "id": "kebab-slug, unique across the WHOLE dungeon",
        "description": "one sentence — something that CAN happen in this strand (found, freed, destroyed, learned, killed)",
        "when": "a fact (below) that marks it met — omit only for something no game event can see (learning a secret, striking a bargain)"
      }],
      "opening": { "id": "kebab-slug", "name": "Short, evocative quest title (2-6 words)", "description": "2-3 short bullet points, one per line, each starting with '- ' — what the party sets out to do first", "when": "the fact that completes it" },
      "leads": [{
        "id": "kebab-slug, unique across the WHOLE dungeon",
        "note": "one sentence, as the party would jot it in their journal — what they learned and where it points, never how it ends: 'A chaplain's diary in the library speaks of a sun-silvered mace hidden where the dawn is prayed to.'",
        "when": "the fact that finds it — entity_discovered or loot_taken naming the loot or creature that carries it, or room_entered"
      }]
    }
  ]
}

Produce the ${minRooms}-${maxRooms} REAL rooms a location of this exact type would actually have — plain functional names only, never evocative or archaic diction (write "Chapel", never "Weeping Narthex"; write "Storage Closet", never "Sacristy of Moth-Eaten Vestments"; write "Cave Chamber", never "Hall of Whispering Bones"). Reuse a letter/number suffix for repeated room types the way a real place would (e.g. "Classroom A".."Classroom E", "Boys Locker Room" / "Girls Locker Room"). Where a building has more than a couple rooms, include its hallway(s) as their own room(s) — do not fold circulation space silently into other rooms. Every room needs "connectsTo". Only go multi-floor (see "floor" above) when the location really would be — a small shop or single cottage stays one floor; don't force floors onto a location that wouldn't have them just because you can.

A ROOM IS A PLACE, NEVER A THING. A wrecked bus, an overturned ambulance, a crashed car or a statue is an object standing IN a place — it belongs to that place's description and furnishing, not in the room list. Only make a vehicle a room when the party truly walks around inside a large one (a ship's deck, a train carriage). Every connection must make physical sense: two rooms connect only where a person could really walk straight from one into the other.

Omit "creatures"/"traps"/"loot" for rooms that don't have any — not every room needs them. Match creature types (use official 5e monsters as reference) to the genre. hideDC ranges 1-22 (higher = harder to spot); scale it to how well-concealed the trap/item narratively is. If the story context implies a non-hostile purpose (e.g. sneaking in to gather information), it's fine for rooms to have no creatures at all — don't force combat that doesn't fit.
Most traps should be "seal" kind, not "damage" — an environmental obstacle (a door that slams shut, a passage that collapses, an alarm) makes for better play than a random damage roll on discovery. Reach for "damage" only when the trap's whole concept is physically hurting whoever sets it off (a dart trap, a pressure-plate blade). Never let "name" hint at the DC or the way past it — that's the players' problem to solve, not something you hand them.

Give most rooms the "propCategories" a real room of that type would need — furnishing is what makes a room feel inhabited rather than empty. Leave it off only for rooms that are truly bare (hallways, a stripped cell, a collapsed passage). Never give an isStairwell room creatures, traps, loot, or propCategories — it's a fixed 2x2 passage, not a destination, and anything placed there is dropped anyway.

Give most rooms 2-5 "dressing" entries and, where it fits, 0-2 "hiddenDressing" entries — mundane, concrete sensory texture (temperature, smell, sound, wear, small clutter) that makes the room feel inhabited without needing an image or a stat block. The description and its dressing are posted together, so a dressing entry must never restate something the description already says (description "smells of ale and yeast" → no "ale and yeast hang in the air" dressing), and no two dressing entries may repeat each other. Dressing must never imply a named person, faction, event, or plot thread that isn't already established by the story context or "threads" below — an unresolvable hint left dangling in a dungeon with no way to follow up on it misleads the players, it's not atmosphere. "Scorch marks on the ceiling" is fine anywhere; "scorch marks matching the Ashcult's ritual brand" is only fine if the Ashcult is actually part of this dungeon's story context.

This dungeon is built for a party of ${partySize} level ${partyLevel} player characters. Scale creature counts and targetCrs per room to that party size and level using standard 5e encounter-building guidance — a larger party can handle more/tougher creatures per room, a smaller party needs fewer/weaker ones. The final room (or wherever the boss sits) should be a genuine threat for ${partySize} characters, not a single trivial monster.

${BOSS_RULE}

"threads" (${threadCount}): the dungeon's story as strands of what is at stake — NEVER steps in an order. The party may do anything here in any order, or leave at any time, and the game adapts the dungeon as they do; a strand ends however their choices end it (won, lost, fled, made moot). Each strand has a premise, stakes, and milestones — things that CAN happen in it, in no order. Design the ROOMS/CREATURES/LOOT above and these THREADS together as one coherent situation: a rescue strand needs its captive placed (with "side" naming the party's side); a "destroy X" strand needs X held in a loot entry; a milestone's fact must name something you actually placed. Strands should touch each other — the ritual and its master, the captive and the ledger that names her, the weapon the master fears — so what the party does in one changes another. A creature's "appears" naming a milestone holds it off the map until that milestone is met. Never generic filler ("explore the dungeon", "find the exit").

"leads" (1-3 per strand, most of all for hidden ones): how the party HEARS of a strand before reaching it — a rumour the party follows up, not a prize stumbled on. Each lead is something you placed above, in a DIFFERENT room from what it points to: a loot entry holding a book, letter, ledger page or map ("Library Shelf" holding "a chaplain's water-stained diary"); a creature who talks (a captive who has overheard things); something in a room a search turns up (a "room_entered" lead is found when someone searches that room, not on walking in — so its note should read as what a close look shows). Found, its note goes into the party's quest log and the strand surfaces there — so the weapon is read about in the library before it is lifted from the chapel. Spread a strand's leads around so different routes through the dungeon reach one. A lead never resolves anything; a milestone does.

A fact is {"fact": "room_entered|entity_discovered|creature_dead|npc_left|loot_taken|item_held|item_gone|trap_sprung|party_exit", "name": "...", "item": "..."}. "name" is the EXACT "name" of a room (room_entered) or of a creature, loot or trap placed above (entity_discovered, creature_dead, npc_left — a creature the party can get out, loot_taken, trap_sprung) — never a prop, which is always visible. "item" (item_held — someone picks it up; item_gone — it is used up, destroyed or given away) is a word or two naming something a loot entry holds, e.g. "onyx pendant". party_exit names nothing.

"doors" decides what stands between two connected rooms. Put a door wherever a real place would have one — between rooms of a building, at a building's street entrance — and "none" wherever it wouldn't (open ground, a passage, a hallway opening onto its rooms). Locked doors make a map worth exploring: a locked door whose key lies elsewhere turns a straight walk into a search, and stops the party skipping half the map. Use a few where they make sense; the goal rooms do NOT need to be locked away. Whenever you write a "locked" entry, its keyName's loot item must actually be reachable — place it somewhere the party can get to WITHOUT needing to go through this same locked door, and never behind a second lock whose own key sits behind this one (no circular locks). A key is always trivially found once its loot is discovered, so don't hesitate to place it plainly — the difficulty is in finding the room, not in the search roll once there.
${questsBlock}${contextBlock}${loreBlock}${timeBlock}${genreBlock}
Location: ${name}
Genre: ${dungeonType}`;

  try {
    const raw = await adapter.stream(prompt, onToken);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = parseLlmJson<Partial<DungeonManifest>>(cleaned);
    // Always building. The organic generator (generator.ts's generateGrid) chained rooms in list
    // order with thin corridors, which read as nonsense ("subway -> ambulance -> pharmacy"), so the
    // model is no longer told it exists. Kept dormant for the fallback manifest and arenas, and so
    // it can be switched back on — see ADD-IT-TO-THE-LATERBASE.md.
    // (An empty room list falls back to GENERIC_ROOMS, which have no connectsTo — organic is the
    // only layout that can place those.)
    const structureType: DungeonStructureType = parsed.rooms?.length ? 'building' : 'organic';
    const rawTheme = typeof parsed.theme === 'string' ? parsed.theme.trim().toLowerCase() : '';
    const theme: DungeonStylePack = rawTheme || 'high_fantasy';
    let bossSeen = false;
    const draftRooms: ManifestRoom[] = (parsed.rooms?.length ? parsed.rooms : GENERIC_ROOMS).map((r, i) => {
      const { material, materialDescription, materialCategory, materialReuse, creatures, propCategories, dressing, hiddenDressing, exposure, environmentVfx, ...unexposed } = r;
      const exposed = ROOM_EXPOSURES.includes(exposure as RoomExposure) ? { ...unexposed, exposure: exposure as RoomExposure } : unexposed;
      const weather = normalizeEnvironmentVfx(environmentVfx);
      const rest = weather ? { ...exposed, environmentVfx: weather } : exposed;
      const materialed = typeof material === 'string' && material.trim()
        ? { ...rest, material: slugifyTheme(material), materialCategory: normalizeMaterialCategory(materialCategory), ...(materialReuse === false ? { materialReuse: false } : {}), ...(typeof materialDescription === 'string' && materialDescription.trim() ? { materialDescription: materialDescription.trim() } : {}) }
        : rest;
      const normalizedCategories = normalizePropCategories(propCategories);
      const propped = normalizedCategories ? { ...materialed, propCategories: normalizedCategories } : materialed;
      const normalizedDressing = normalizeDressing(dressing);
      const dressed = normalizedDressing ? { ...propped, dressing: normalizedDressing } : propped;
      const normalizedHiddenDressing = normalizeHiddenDressing(i, hiddenDressing);
      const hiddenDressed = normalizedHiddenDressing ? { ...dressed, hiddenDressing: normalizedHiddenDressing } : dressed;
      if (!creatures?.length) return hiddenDressed;
      return {
        ...hiddenDressed,
        creatures: creatures.map(c => {
          // Trust the model for at most one boss dungeon-wide — anything past the first is downgraded
          // rather than dropped, so a model that over-marks doesn't lose the creature entirely.
          const isBoss = !!c.isBoss && !bossSeen;
          if (isBoss) bossSeen = true;
          const { isBoss: _rawIsBoss, ...normalized } = { ...c, creatureType: normalizeCreatureType(c.creatureType), size: capSize(normalizeCreatureSize(c.size), DUNGEON_MAX_SIZE) };
          return isBoss ? { ...normalized, isBoss: true } : normalized;
        }),
      };
    });
    // The model only conceived the creatures; the numbers come from the catalogue resolve step (see
    // creatureResolve.ts). GENERIC_ROOMS already carry complete hand-authored blocks.
    const rooms = parsed.rooms?.length ? await resolveRoomCreatures(draftRooms, genre, partyLevel, partySize, `a party of ${partySize} level ${partyLevel} player characters`, adapter, storyContext, onToken, campaignId) : draftRooms;
    const lockedRooms = dropUnreachableLocks(resolveStairLinks(resolveDoorLocks(rooms)));
    const threads = parseThreads(parsed.threads, opening, namesIn(lockedRooms));
    const spawnedRooms = resolveHolds(lockedRooms, threads);
    const illumination = typeof parsed.illumination === 'number' && Number.isFinite(parsed.illumination) ? Math.max(0, Math.min(1, parsed.illumination)) : 1;
    return { rooms: assignKeys(spawnedRooms), structureType, theme, threads, illumination, materials: collectDungeonMaterials(spawnedRooms) };
  } catch (err) {
    logError('dungeon/manifest:fetchManifest', err);
    return { rooms: assignKeys(GENERIC_ROOMS), structureType: 'organic', theme: 'high_fantasy', threads: parseThreads([], opening, emptyNames()), illumination: 1, materials: collectDungeonMaterials(GENERIC_ROOMS) };
  }
}

/** What a fact may name: placed rooms, creatures, loot and traps, by exact name. */
interface PlacedNames { room: Set<string>; creature: Set<string>; loot: Set<string>; trap: Set<string> }
const emptyNames = (): PlacedNames => ({ room: new Set(), creature: new Set(), loot: new Set(), trap: new Set() });
function namesIn(rooms: ManifestRoom[]): PlacedNames {
  return {
    room: new Set(rooms.map(r => r.name)),
    creature: new Set(rooms.flatMap(r => (r.creatures ?? []).map(c => c.name))),
    loot: new Set(rooms.flatMap(r => (r.loot ?? []).map(l => l.name))),
    trap: new Set(rooms.flatMap(r => (r.traps ?? []).map(t => t.name))),
  };
}

const FACTS: readonly ManifestFact['fact'][] = ['room_entered', 'entity_discovered', 'creature_dead', 'npc_left', 'loot_taken', 'item_held', 'item_gone', 'trap_sprung', 'party_exit'];
const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';

/** A fact that names something actually placed, or undefined. */
function cleanFact(raw: unknown, placed: PlacedNames): ManifestFact | undefined {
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
    default: return undefined;
  }
}

/**
 * The model's threads, checked against what it actually placed in this same response. A milestone whose fact names
 * nothing real becomes a judged one (the Director ticks it) rather than being dropped; a thread with no id, name or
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
    const milestones = (Array.isArray(t.milestones) ? t.milestones as Record<string, unknown>[] : []).flatMap(m => {
      const mid = str(m.id), description = str(m.description);
      if (!mid || !description || seen.has(mid)) return [];
      seen.add(mid);
      const when = cleanFact(m.when, placed);
      return [{ id: mid, description, ...(when ? { when } : {}) }];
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
    threads.push({ id, name, premise, stakes: str(t.stakes), revealed: t.revealed === true && !!parsedOpening, milestones, ...(parsedOpening ? { opening: parsedOpening } : {}), ...(leads.length ? { leads } : {}) });
  }
  const seed = opening[0];
  if (!seed) return threads;
  const host = threads.find(t => t.opening?.id === seed.id) ?? threads.find(t => t.revealed) ?? threads[0];
  const fixed = { ...seed, when: host?.opening?.when ?? { fact: 'party_exit' as const } };
  if (host) return threads.map(t => t === host ? { ...t, revealed: true, opening: fixed } : t);
  return [{ id: seed.id, name: seed.name, premise: seed.description, stakes: '', revealed: true, milestones: [], opening: fixed }];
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

/** Settles every creature's `appears` against the threads: a milestone id holds it off the map until that milestone
 * is met; anything else (no such milestone) and it is simply there from the start. */
export function resolveHolds(rooms: ManifestRoom[], threads: ManifestThread[]): ManifestRoom[] {
  const milestones = new Set(threads.flatMap(t => t.milestones.map(m => m.id)));
  return rooms.map(r => !r.creatures?.length ? r : {
    ...r,
    creatures: r.creatures.map(({ appears, ...c }) => typeof appears === 'string' && milestones.has(appears) ? { ...c, appears } : c),
  });
}
