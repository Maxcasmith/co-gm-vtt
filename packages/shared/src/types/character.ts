import type { Item, Weapon, Armor, Consumable, Ammunition } from "./items.ts";
import { isWeapon, isArmor, isMonkWeapon } from "./items.ts";
import { equippedShield, offHandAsWielded } from "../rules/shields.ts";
import type { ActiveCondition } from "./conditions.ts";
import type { Manoeuvre } from "./tactics.ts";
import type { CharacterMark } from "./threads.ts";
import type { ActivePotion } from "./magicItems.ts";
import type { WildShapeState } from "./wildShape.ts";
import type { WerewolfState } from "./werewolf.ts";
import type { EnemySkill } from "./combat.ts";
import type { Trade } from "./shopGoods.ts";
import type { StoryboardMusic } from "./storyboard.ts";
import { RESOURCE_DEFS, magicInitiateKeyForSpell, resourceCurrent } from './characterResources.ts';
import { DRACONIC_ANCESTRIES, CLASS_SPELLCASTING_ABILITY, CLASS_WEAPON_PROFS, classOrderOf } from './characterTraits.ts';

export type AbilityKey = "str" | "dex" | "con" | "int" | "wis" | "cha";

/** A time-limited raise to a Hit Point maximum (and current HP) — not temporary Hit Points. The same source again replaces it. */
export interface HpBoost {
  id: string;
  /** The spell or effect that gave it. */
  source: string;
  casterId: string;
  amount: number;
  /** World-clock second it ends at. */
  expiresAtSecs: number;
}

export interface CharacterStats {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
}

/** The 5e skill list, keyed to the ability score it's rolled with — matched against Character.skillProficiencies' free-text entries by rollSkillCheck (runtime.ts). */
export const SKILL_ABILITY: Record<string, AbilityKey> = {
  Athletics: "str",
  Acrobatics: "dex",
  "Sleight of Hand": "dex",
  Stealth: "dex",
  Arcana: "int",
  History: "int",
  Investigation: "int",
  Nature: "int",
  Religion: "int",
  "Animal Handling": "wis",
  Insight: "wis",
  Medicine: "wis",
  Perception: "wis",
  Survival: "wis",
  Deception: "cha",
  Intimidation: "cha",
  Performance: "cha",
  Persuasion: "cha",
};

export interface CharacterClassLevel {
  class: string;
  level: number;
  /** Subclass picked at that class's subclass level (usually 3) — see SUBCLASSES (client classProgression.ts). */
  subclass?: string | undefined;
}

export const CHARACTER_GENDERS = ['Male', 'Female', 'Other'] as const;
export type CharacterGender = typeof CHARACTER_GENDERS[number];

export interface Character {
  id: string;
  campaignId: string;
  name: string;
  species: string;
  /** Lineage picked at creation (Dragonborn's Chromatic/Gem/Metallic, Elf's Drow/High/Wood, ...). */
  subspecies?: string;
  /** Dragonborn's exact dragon (Red, Silver, ...) within their lineage — see DRACONIC_ANCESTRIES. */
  draconicAncestry?: string;
  background: string;
  class: string;
  /** Full multiclass breakdown. Undefined for a single-class character — see characterClasses, which falls back to `[{ class, level }]` so untouched consumers reading `class`/`level` (primary class / total level) keep working unchanged. */
  classes?: CharacterClassLevel[];
  backstory?: string;
  gender?: CharacterGender;
  /** The TTS voice picked in character creation (Info, under Gender) from the narration workflow's NPC voice lists —
   * their storyboard is read in it. Absent ("None") = no voice of their own. */
  voice?: string;
  /** Optional track for their storyboard, uploaded in character creation (Info, under Backstory). */
  storyboardMusic?: StoryboardMusic;
  /** Player-written description of looks and clothing — optional. */
  appearance?: string;
  stats: CharacterStats;
  skillProficiencies: string[];
  /** Tool proficiencies from creation (background, class, origin feats) — Thieves' Tools, a Lute, ... */
  toolProficiencies?: string[];
  expertiseSkills?: string[];
  /** Legacy plain-text login password — only on characters saved before hashing; moved to passwordHash at their next login. Never sent to a client. */
  password?: string | undefined;
  /** scrypt hash of the character's login password (api characterAuth.ts). Never sent to a client. */
  passwordHash?: string | undefined;
  /** sha256 of the current login token — a new login replaces it. Never sent to a client. */
  authTokenHash?: string | undefined;
  portraitPath: string;
  tokenPath: string;
  createdAt: string;
  /** When the backstory was turned into world content (api backstorySync.ts); unset = still pending. */
  loreSyncedAt?: string | undefined;
  inventory?: Array<Item | Weapon | Armor | Consumable | Ammunition>;
  gold?: number;
  platinum?: number;
  electrum?: number;
  silver?: number;
  bronze?: number;
  speed?: number;
  initiativeBonus?: number;
  xp?: number;
  /** XP the character had when it last finished a Long Rest — what the "level up only after a Long Rest" house rule counts (api restHooks.ts). */
  xpAtLastLongRest?: number;
  level?: number;
  proficiencyBonus?: number;
  maxHp?: number;
  currentHp?: number;
  tempHp?: number;
  deathSaves?: { successes: number; failures: number; stable: boolean };
  /** `dead`: failed their death saves while their group stood — Revivify can still bring them back.
   * `permadead`: fell in a split group's wipe, gone for good. Both become `buried` (dropped from the
   * roster) when the session ends. Unset = alive. See CLAUDE-README "Character death". */
  deathState?: "dead" | "permadead" | "buried";
  /** Exhaustion level, 0–6 (2024 PHB) — see rules/exhaustion.ts. Unset = 0. */
  exhaustion?: number | undefined;
  /** Back from the dead (Raise Dead): this much off every D20 Test, 1 less after each Long Rest. Unset = 0. */
  revivalPenalty?: number | undefined;
  /** Memorial record — written each time they drop to 0 HP (applyDamageToPlayer), so whichever death
   * finally sticks carries who dropped them and where. Only shown once deathState is permanent. */
  death?: { killedBy?: string | undefined; diedAt?: string | undefined; /** World time they died (Revivify's "within the last minute"). */ diedAtSecs?: number | undefined };
  // Innate damage-type modifiers from species/class features (e.g. a Tiefling's Fire resistance).
  // Same shape and application path as EnemyStatBlock's — see DamageResistanceHook.
  damageResistances?: string[];
  damageVulnerabilities?: string[];
  damageImmunities?: string[];
  /** Spent spell slots per slot level — index 0 is 1st level. Max is derived (spellSlotTable), never stored; a missing entry reads as nothing spent. */
  spellSlotsUsed?: number[] | undefined;
  /** Spent Warlock Pact Magic slots — a pool separate from spellSlotsUsed, all at spellSlotTable's pact.level. */
  pactSlotsUsed?: number | undefined;
  hitDiceUsed?: number;
  /** Spent Hit Dice by die size; absent on legacy characters (largest spent first). */
  hitDiceUsedBySize?: Record<string, number>;
  /** Per-feature limited-use pools (Rage, Second Wind, Bardic Inspiration, ...) — see RESOURCE_DEFS. Keyed entries missing here default to full (resourceCurrent). */
  resourceUses?: Record<string, number> | undefined;
  /** Resolve meter, 0–RESOLVE_MAX (rules/resolve.ts). Full = Heroic Inspiration ready; spending it empties the meter. Never shown to players. */
  resolve?: number;
  /** Cleric 10 Divine Intervention: the Cleric spell picked to cast once without a slot or Material components — cleared when it's cast or at a Long Rest. */
  divineIntervention?: string | undefined;
  /** Everything castable: cantrips, always-prepared spells, and each class's prepared grid (rules/preparation.ts). */
  spells?: string[];
  /** Wizard only: every levelled spell in the spellbook, prepared or not — what the Wizard's grid prepares from. */
  spellbook?: string[];
  /** Set after a rest for a character with a rest-swap feature (rules/restChoices.ts); the overlay is open until it clears. */
  pendingRestChoices?: { restType: "short" | "long"; keys: string[] };
  /** Long work done a few hours at a time on rests (rules/spellScrolls.ts STUDY_HOURS) — a Wizard copying a scroll today, crafting next. */
  projects?: Project[];
  /** Ids of the magic items attuned to (rules/magicItemPoints.ts attunementLimit). */
  attuned?: string[];
  spellSources?: Record<string, string>; // spell name → source label (class name or feat/species name), also picks which Magic Initiate charge a cast spends (magicInitiateKeyForSpell)
  /** Origin feat picked at creation (e.g. 'Magic Initiate (Cleric)') — drives FEAT_SPELL_GRANTS below. */
  speciesOriginFeat?: string;
  /** Fighting Style feature pick at creation (Fighter's level 1 choice) — e.g. 'Archery', 'Dueling'. */
  fightingStyle?: string;
  /** Divine Order (Cleric) or Primal Order (Druid) pick at creation — e.g. 'Protector', 'Thaumaturge', 'Magician', 'Warden'. One taken by multiclassing lives in featureChoices instead — read through classOrderOf. */
  classOrder?: string;
  /** General / Origin / Fighting Style / Epic Boon feats taken at level-up, in the order taken — "Ability Score Improvement" can repeat. The score changes themselves are applied straight to `stats`. See FEATS (rules/feats.ts); an Origin feat here counts in hasOriginFeat, a Fighting Style in hasFightingStyle. */
  feats?: string[];
  /** Level-up picks with no mechanical field of their own yet (Metamagic, a second Fighting Style, Hunter's Prey, ...), keyed by the feature's choice key — see classProgression.ts. */
  featureChoices?: Record<string, string[]>;
  /** Homebrew Hunter Hunter's Echo: the creature moves learned by Study, at most enemySkillSlots — see rules/enemySkill.ts. */
  enemySkills?: EnemySkill[];
  /** Languages picked: Common and two Standard at creation, more from level-ups (Deft Explorer). A class's own
   * (Thieves' Cant, Druidic) is derived, not stored — read the lot through characterLanguages (rules/languages.ts).
   * Unset on a character made before languages existed: Common only, until its player picks the two on the sheet. */
  languages?: string[];
  /** Druid Wild Shape: the Beast form worn and what it replaced on the sheet (wildShape.ts). Unset in the druid's own shape. */
  wildShape?: WildShapeState | undefined;
  /** Cursed Blood: in werewolf form, and what the Claws replaced in hand (werewolf.ts). Unset in their own shape. Combat only. */
  werewolf?: WerewolfState | undefined;
  /** Eldritch Invocations picked at creation (Warlock's level 1 choice, choose 1 in 2024). See ELDRITCH_INVOCATIONS (client srd.ts) for where each is wired. */
  invocations?: string[];
  /** Familiars this character has summoned before (Find Familiar modal's "stored familiars") — upserted by name on every summon. `form` is a PACT_FAMILIAR_FORMS key, or unset for the default Familiar. */
  familiars?: StoredFamiliar[];
  /** Pact of the Blade's bond (2024 PHB): the inventory item it's on, whether it was conjured (vanishes when the bond moves), and the Necrotic/Psychic/Radiant swap if picked. */
  pactWeapon?: { itemId: string; conjured: boolean; damageType?: string };
  /** Set once the one-time Component Pouch has been handed out (grantComponentPouch) — never re-granted after. */
  componentPouchGranted?: boolean;
  equipment?: {
    head?: string;
    body?: string;
    gloves?: string;
    boots?: string;
    mainHand?: string;
    offHand?: string;
    /** A Free Handed (Strapped) shield — worn on the arm, leaving the off hand free (rules/shields.ts). */
    shieldArm?: string;
  };
  // `| undefined` (not bare `?:`) so functional updaters like `c => ({ ...c, conditions })`
  // can assign a variable that's sometimes undefined under exactOptionalPropertyTypes.
  conditions?: ActiveCondition[] | undefined;
  /** Lasting changes the story gave this character (the Director's MARK — dungeon/toolkit.ts): the dawn's light in their blood. Read by the narrators. */
  marks?: CharacterMark[] | undefined;
  /** Potions working on them now (rules/potions.ts) — their lasting parts count like a worn item's, until they run out. */
  activePotions?: ActivePotion[] | undefined;
  /** Raises to the Hit Point maximum that last a while (Aid): api combat/runtime/hpBoost.ts adds each one to `maxHp` and takes it off when it runs out. */
  hpBoosts?: HpBoost[] | undefined;
  /** Spells that can't affect this character again until they finish a Long Rest (Prayer of Healing) — emptied by one. */
  spellRestLocks?: string[] | undefined;
  /** How often each spell was cast since the last Long Rest, for spells whose chances read it (Augury) — emptied by one. */
  spellCastsSinceLongRest?: Record<string, number> | undefined;
  /** A breath another's spell gave them (Dragon's Breath): the exhale feature spell is theirs while it lasts — gone with the caster's concentration. */
  breathGrant?: { damageType: string; dice: string; dc: number; casterId: string } | undefined;
  // Lifetime combat tallies — accumulated in-memory per encounter (runtime.ts combatScores)
  // and flushed onto the character sheet once, in endCombat.
  enemiesKilled?: number;
  damageDealt?: number;
  damageReceived?: number;
  /** Their own turns in combat (not ones spent down) and the damage dealt since those began being counted — the
   * Average Damage per Round (averageDpr). */
  turnsTaken?: number;
  turnDamage?: number;
  /** Offline-party-member mode: this session, the server plays their turns via `tactics` instead of waiting on the client. */
  aiControlled?: boolean;
  /** Competing manoeuvre chains, scored step-by-step each turn when `aiControlled` — see combat/tactics/. */
  tactics?: Manoeuvre[];
}

export type ScoreField = "enemiesKilled" | "damageDealt" | "damageReceived";

/** The lifetime tallies above, in display order — the Scores screen and the Memorial both render this list. */
export const SCORE_FIELDS: { field: ScoreField; label: string }[] = [
  { field: "enemiesKilled", label: "Kills" },
  { field: "damageDealt", label: "Damage Dealt" },
  { field: "damageReceived", label: "Damage Taken" },
];

/** Average Damage per Round: damage dealt over their counted turns, or undefined before their first. */
export function averageDpr(c: Pick<Character, "turnsTaken" | "turnDamage">): number | undefined {
  return c.turnsTaken ? (c.turnDamage ?? 0) / c.turnsTaken : undefined;
}

/** averageDpr as shown: one decimal, or a dash before their first counted turn. */
export function dprLabel(c: Pick<Character, "turnsTaken" | "turnDamage">): string {
  const dpr = averageDpr(c);
  return dpr === undefined ? "—" : dpr.toFixed(1);
}

/**
 * Grants temp HP per 5e/5.5e rules: a grant replaces the current pool, it never stacks
 * additively — 2 current + 7 granted = 7, not 9. Only takes effect if higher than what's
 * already there, so the largest active grant always wins.
 */
export function setTempHp(
  current: number | undefined,
  granted: number,
): number {
  return Math.max(current ?? 0, granted);
}

/** Every class the character has levels in — falls back to a single-class breakdown from `class`/`level` for characters with no `classes` array yet (i.e. every character predating multiclassing). */
/** A long piece of work filled on rests and downtime. `learn`: copying `spell` off a (spent) scroll into the spellbook.
 * `craft` (rules/crafting.ts): making `item`, which waits on its supplies — bought at a shop of one of `trades`. */
export interface Project {
  id: string;
  kind: "learn" | "craft";
  label: string;
  /** learn: the spell being copied. craft: a scroll's spell, if it's one. */
  spell?: string;
  hoursDone: number;
  hoursNeeded: number;
  /** craft: what comes out. */
  item?: Item;
  /** craft: shops that sell its supplies, and what they cost (gp). */
  trades?: Trade[];
  costGp?: number;
  /** craft: supplies bought — no hours count before. */
  supplied?: boolean;
}

export function characterClasses(
  character: Pick<Character, "class" | "level" | "classes">,
): CharacterClassLevel[] {
  return (
    character.classes ?? [
      { class: character.class, level: character.level ?? 1 },
    ]
  );
}

export const HIT_DICE: Record<string, number> = {
  Artificer: 8,
  Barbarian: 12,
  Bard: 8,
  Cleric: 8,
  Druid: 8,
  Fighter: 10,
  Monk: 8,
  Paladin: 10,
  Ranger: 10,
  Rogue: 8,
  Sorcerer: 6,
  Warlock: 8,
  Wizard: 6,
};

/** Every Hit Die, one per class level at its class size, largest first. */
export function hitDicePool(
  character: Pick<Character, "class" | "level" | "classes">,
): number[] {
  return characterClasses(character)
    .flatMap((c) => Array<number>(c.level).fill(HIT_DICE[c.class] ?? 8))
    .sort((a, b) => b - a);
}

/** The unspent Hit Dice, largest first — see hitDicePool. */
export function hitDiceLeft(
  character: Pick<Character, "class" | "level" | "classes" | "hitDiceUsed" | "hitDiceUsedBySize">,
): number[] {
  const pool = hitDicePool(character);
  if (!character.hitDiceUsedBySize) return pool.slice(character.hitDiceUsed ?? 0);
  const used = { ...character.hitDiceUsedBySize };
  return pool.filter(size => {
    if ((used[size] ?? 0) <= 0) return true;
    used[size]!--;
    return false;
  });
}

export function hasClassLevel(
  character: Pick<Character, "class" | "level" | "classes">,
  className: string,
): boolean {
  return characterClasses(character).some((c) => c.class === className);
}

/**
 * Whether the character can cast a spell as a Ritual: Bard, Cleric and Druid (any prepared spell with the Ritual tag) and Wizard (Ritual Adept,
 * any in the spellbook, prepared or not — tryRitualCast checks `spellbook`).
 */
export function canCastRituals(
  character: Pick<Character, "class" | "level" | "classes">,
): boolean {
  return ["Bard", "Cleric", "Druid", "Wizard"].some((c) =>
    hasClassLevel(character, c),
  );
}

/** Character's level in the Monk class specifically, or 0 if they have none. */
export function monkLevel(
  character: Pick<Character, "class" | "level" | "classes">,
): number {
  return (
    characterClasses(character).find((c) => c.class === "Monk")?.level ?? 0
  );
}

/** 2024 PHB Monk Unarmored Movement: +10 ft at Monk 2, +15 at 6, +20 at 10, +25 at 14, +30 at 18 — with no armor and no Shield (weapons don't matter). */
export function unarmoredMovementFt(character: Partial<Pick<Character, "class" | "level" | "classes" | "equipment" | "inventory">>): number {
  if (!character.class) return 0;
  const l = monkLevel(character as Pick<Character, "class" | "level" | "classes">);
  if (l < 2) return 0;
  const inv = character.inventory ?? [];
  const armored = !!equippedShield(character) || inv.some(i => isArmor(i) && i.id === character.equipment?.body && !i.isShield);
  return armored ? 0 : l >= 18 ? 30 : l >= 14 ? 25 : l >= 10 ? 20 : l >= 6 ? 15 : 10;
}

/**
 * 2024 PHB Martial Arts: all three benefits (Dex-if-higher, scaling damage die, bonus-action
 * Unarmed Strike) require the Monk be unarmed or wielding only Monk weapons, and wearing no
 * armor or Shield — not just "this one attack happens to be unarmed/a Monk weapon".
 */
export function monkMartialArtsActive(
  character: Pick<
    Character,
    "class" | "level" | "classes" | "equipment" | "inventory"
  >,
): boolean {
  if (monkLevel(character) <= 0) return false;
  const inv = character.inventory ?? [];
  const bodyArmor = inv.find(
    (i) => i.id === character.equipment?.body && isArmor(i) && !i.isShield,
  );
  const shield = equippedShield(character);
  if (bodyArmor || shield) return false;
  const equippedWeapons = [
    character.equipment?.mainHand,
    character.equipment?.offHand,
  ]
    .map((id) => inv.find((i) => i.id === id))
    .filter((i): i is Weapon => !!i && isWeapon(i));
  return equippedWeapons.every(isMonkWeapon);
}

/**
 * The bonus-action attack a character's off hand offers, if any — the same hand-slot rules
 * CombatDock renders: a Two-Weapon Fighting off-hand weapon (2024 PHB Light property: both hands
 * hold a Light weapon; Dual Wielder lifts that for the off hand to any Melee weapon without
 * Two-Handed; `isOffhand` so it loses the ability-mod damage bonus without the fighting style),
 * or a Monk's Martial Arts Bonus Unarmed Strike when the off hand is empty (keeps its mod).
 */
export function offhandAttackFor(
  character: Character,
): { weapon: Weapon; isOffhand: boolean } | undefined {
  const inv = character.inventory ?? [];
  const mainItem = inv.find((i) => i.id === character.equipment?.mainHand);
  const offItem = inv.find((i) => i.id === character.equipment?.offHand);
  const main = mainItem && isWeapon(mainItem) ? mainItem : undefined;
  const off =
    // A stack of two or more (a pair of Daggers) can sit in both hands as one item.
    offItem &&
    isWeapon(offItem) &&
    (offItem.id !== main?.id || (offItem.quantity >= 2 && !offItem.twoHanded))
      ? offHandAsWielded(character, offItem)
      : undefined;
  const light = (w: Weapon) => w.properties.includes("light");
  // Melee = no ammunition, same as combat.ts isRangedWeapon. hasFeat lives in grapple.ts, which imports this file.
  const dualWielder =
    !!character.feats?.includes("Dual Wielder") &&
    !off?.properties.includes("ammunition");
  if (
    main &&
    off &&
    !main.twoHanded &&
    !off.twoHanded &&
    light(main) &&
    (light(off) || dualWielder)
  )
    return { weapon: off, isOffhand: true };
  if (!offItem && monkMartialArtsActive(character))
    return { weapon: unarmedStrikeFor(character), isOffhand: false };
  return undefined;
}

/** Martial Arts die by Monk level (2024 PHB Monk Features table). */
export function martialArtsDie(monkLvl: number): string {
  if (monkLvl >= 17) return "1d12";
  if (monkLvl >= 11) return "1d10";
  if (monkLvl >= 5) return "1d8";
  return "1d6";
}

/** The character's level in one class, or 0 if they have none — what every per-class table (features, resources, Pact Magic) reads, never total level. */
export function classLevel(
  character: Pick<Character, "class" | "level" | "classes">,
  className: string,
): number {
  return (
    characterClasses(character).find((c) => c.class === className)?.level ?? 0
  );
}

/** Bard 2 Jack of All Trades (2024 PHB): half the Proficiency Bonus, rounded down, on a skill check the character
 * isn't proficient in. Skill checks only — Initiative and plain ability checks don't get it in 2024. */
export function jackOfAllTrades(character: Pick<Character, "class" | "level" | "classes" | "proficiencyBonus">, skill: string | undefined, proficient: boolean): number {
  if (!skill || proficient || classLevel(character, "Bard") < 2) return 0;
  return Math.floor((character.proficiencyBonus ?? 2) / 2);
}

// 2024 PHB Spell Slots per Spell Level, indexed by caster level (row 0 unused). A single full
// caster reads their own level; everyone else reads the combined multiclass caster level below.
const FULL_CASTER_SLOTS: number[][] = [
  [],
  [2],
  [3],
  [4, 2],
  [4, 3],
  [4, 3, 2],
  [4, 3, 3],
  [4, 3, 3, 1],
  [4, 3, 3, 2],
  [4, 3, 3, 3, 1],
  [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

// Each class's contribution to the 2024 Multiclass Spellcaster caster level: full casters their
// whole level, half casters (Paladin/Ranger/Artificer — Spellcasting at level 1 in 2024) half
// rounded UP. A lone half caster's own table is exactly the full table at ceil(level / 2), so the
// same sum covers the single-class case too. Warlock adds nothing — Pact Magic is its own pool.
// Eldritch Knight/Arcane Trickster (third casters) aren't SRD subclasses, so they're not here.
function casterLevelContribution(className: string, level: number): number {
  if (className === "Warlock") return 0;
  if (
    className === "Paladin" ||
    className === "Ranger" ||
    className === "Artificer"
  )
    return Math.ceil(level / 2);
  return className in CLASS_SPELLCASTING_ABILITY ? level : 0;
}

/** 2024 PHB Warlock Pact Magic: slot count and the one level they're all cast at, off the Warlock's own level. */
function pactMagicSlots(
  warlockLevel: number,
): { count: number; level: number } | undefined {
  if (warlockLevel <= 0) return undefined;
  const count =
    warlockLevel >= 17 ? 4 : warlockLevel >= 11 ? 3 : warlockLevel >= 2 ? 2 : 1;
  return { count, level: Math.min(5, Math.ceil(warlockLevel / 2)) };
}

export interface SpellSlotTable {
  /** Max slots per slot level, index 0 = 1st level; always 9 long (zeros past the top). */
  slots: number[];
  pact?: { count: number; level: number } | undefined;
}

/** Max spell slots for the whole character, 2024 multiclass rules applied — the two pools stay separate. */
export function spellSlotTable(
  character: Pick<Character, "class" | "level" | "classes">,
): SpellSlotTable {
  const classes = characterClasses(character);
  const casterLevel = Math.min(
    20,
    classes.reduce(
      (sum, c) => sum + casterLevelContribution(c.class, c.level),
      0,
    ),
  );
  const row = FULL_CASTER_SLOTS[casterLevel] ?? [];
  return {
    slots: Array.from({ length: 9 }, (_, i) => row[i] ?? 0),
    pact: pactMagicSlots(classLevel(character, "Warlock")),
  };
}

/** Slots left per slot level (index 0 = 1st) and pact slots left — max minus what's spent, never negative. */
export function spellSlotsLeft(
  character: Pick<
    Character,
    "class" | "level" | "classes" | "spellSlotsUsed" | "pactSlotsUsed"
  >,
): { slots: number[]; pact: number } {
  const table = spellSlotTable(character);
  return {
    slots: table.slots.map((max, i) =>
      Math.max(0, max - (character.spellSlotsUsed?.[i] ?? 0)),
    ),
    pact: Math.max(
      0,
      (table.pact?.count ?? 0) - (character.pactSlotsUsed ?? 0),
    ),
  };
}

/** Whether the character has any spell slot or pact slot at all (spent or not). */
export function hasSpellSlots(
  character: Pick<Character, "class" | "level" | "classes">,
): boolean {
  const table = spellSlotTable(character);
  return table.slots.some((n) => n > 0) || !!table.pact;
}

/** Slot levels (1-9) this character could cast a spell of `spellLevel` with right now — regular slots at or above it, plus the pact level if a pact slot is free. */
export function castableSlotLevels(
  character: Pick<
    Character,
    "class" | "level" | "classes" | "spellSlotsUsed" | "pactSlotsUsed"
  >,
  spellLevel: number,
): number[] {
  const left = spellSlotsLeft(character);
  const pact = spellSlotTable(character).pact;
  const levels = new Set<number>();
  left.slots.forEach((n, i) => {
    if (n > 0 && i + 1 >= spellLevel) levels.add(i + 1);
  });
  if (pact && left.pact > 0 && pact.level >= spellLevel) levels.add(pact.level);
  return [...levels].sort((a, b) => a - b);
}

/**
 * Spends one slot of exactly `slotLevel` — a free pact slot first when it's at that level (it
 * refreshes on a Short Rest, so it's the cheaper one to burn). Returns the next used-counts, or
 * undefined if no slot of that level is free.
 */
export function spendSpellSlot(
  character: Pick<
    Character,
    "class" | "level" | "classes" | "spellSlotsUsed" | "pactSlotsUsed"
  >,
  slotLevel: number,
): { spellSlotsUsed: number[]; pactSlotsUsed: number } | undefined {
  const left = spellSlotsLeft(character);
  const pact = spellSlotTable(character).pact;
  const used = Array.from(
    { length: 9 },
    (_, i) => character.spellSlotsUsed?.[i] ?? 0,
  );
  const pactUsed = character.pactSlotsUsed ?? 0;
  if (pact?.level === slotLevel && left.pact > 0)
    return { spellSlotsUsed: used, pactSlotsUsed: pactUsed + 1 };
  if ((left.slots[slotLevel - 1] ?? 0) <= 0) return undefined;
  used[slotLevel - 1]! += 1;
  return { spellSlotsUsed: used, pactSlotsUsed: pactUsed };
}

/**
 * Feats that grant spells from a class other than the character's own (Magic Initiate) — kept
 * separate from the character's normal class allowance so the two never merge into one pool:
 * these spells are learnable/displayed under their own "Magic Initiate (X)" bucket, capped at
 * exactly `cantrips`/`spells` regardless of what the character's own class already allows.
 */
export const FEAT_SPELL_GRANTS: Record<
  string,
  { cantrips: number; spells: number; forClass: string }
> = {
  "Magic Initiate (Cleric)": { cantrips: 2, spells: 1, forClass: "Cleric" },
  "Magic Initiate (Druid)": { cantrips: 2, spells: 1, forClass: "Druid" },
  "Magic Initiate (Wizard)": { cantrips: 2, spells: 1, forClass: "Wizard" },
};

/**
 * Eldritch Invocations that grant a spell cast without a slot (2024 PHB). Armor of Shadows'
 * Mage Armor is self-only. The spell is recorded in spells/spellSources at creation under the
 * invocation's name; the free cast keys off `invocations`, so it holds whatever the source says.
 */
export const INVOCATION_SPELLS: Record<
  string,
  { spell: string; selfOnly?: true }
> = {
  "Armor of Shadows": { spell: "Mage Armor", selfOnly: true },
  "Pact of the Chain": { spell: "Find Familiar" },
};

/** Find Familiar's three spirit kinds (2024 PHB: "a Celestial, Fey, or Fiend (your choice) instead of a Beast"). */
export const FAMILIAR_KINDS = ["Celestial", "Fey", "Fiend"] as const;
export type FamiliarKind = (typeof FAMILIAR_KINDS)[number];
/** `form`: a Pact of the Chain special form (PACT_FAMILIAR_FORMS). `beast`: the animal shape (FAMILIAR_FORMS), `kind`: what kind of spirit it is. */
export interface StoredFamiliar {
  name: string;
  description: string;
  form?: string;
  beast?: string;
  kind?: FamiliarKind;
}

/** Pact of the Blade may swap its bonded weapon's damage to one of these (2024 PHB). */
export const PACT_WEAPON_DAMAGE_TYPES = [
  "necrotic",
  "psychic",
  "radiant",
] as const;

/** Is `weapon` this character's Pact of the Blade weapon — proficient, and Charisma may replace Str/Dex. */
export function isPactWeapon(
  character: Pick<Character, "invocations" | "pactWeapon">,
  weapon: { id: string },
): boolean {
  return (
    !!character.invocations?.includes("Pact of the Blade") &&
    character.pactWeapon?.itemId === weapon.id
  );
}

/** The damage type `weapon` deals for this character — its own, unless it's the pact weapon with a swapped type. */
export function weaponDamageType(
  character: Pick<Character, "invocations" | "pactWeapon">,
  weapon: { id: string; damageType: string },
): string {
  return (
    (isPactWeapon(character, weapon) && character.pactWeapon?.damageType) ||
    weapon.damageType
  );
}

/** The invocation grant that lets this character cast `spellName` without a slot, if any. */
export function invocationSpell(
  character: Pick<Character, "invocations">,
  spellName: string,
): { spell: string; selfOnly?: true } | undefined {
  return Object.entries(INVOCATION_SPELLS).find(
    ([inv, g]) => g.spell === spellName && character.invocations?.includes(inv),
  )?.[1];
}

// The Origin feat every Background grants at 1st level (2024 PHB). Canonical here rather than
// client-only because API-side mechanics (Savage Attacker, Tough, Alert, ...) need it too.
export const BACKGROUND_FEAT: Record<string, string> = {
  Acolyte: "Magic Initiate (Cleric)",
  Artisan: "Crafter",
  Charlatan: "Skilled",
  Criminal: "Alert",
  Entertainer: "Musician",
  Farmer: "Tough",
  Guard: "Alert",
  Guide: "Magic Initiate (Druid)",
  Hermit: "Healer",
  Merchant: "Lucky",
  Noble: "Skilled",
  Sage: "Magic Initiate (Wizard)",
  Sailor: "Tavern Brawler",
  Scribe: "Skilled",
  Soldier: "Savage Attacker",
  Wayfarer: "Lucky",
  Lycanthrope: "Cursed Blood",
  "Witch Hunter": "Spellbreaker",
};

/**
 * Whether a character has a given Origin feat, from either source: their Background's fixed
 * feat (everyone), or a Human's separate "Versatile" bonus feat pick (Human only, 2024 PHB).
 */
export function hasOriginFeat(
  char: Pick<Character, "background" | "species" | "speciesOriginFeat"> & Partial<Pick<Character, "feats">>,
  featName: string,
): boolean {
  return (
    BACKGROUND_FEAT[char.background] === featName ||
    (char.species === "Human" && char.speciesOriginFeat === featName) ||
    !!char.feats?.includes(featName) // taken with an Ability Score Improvement
  );
}

// Unarmed Strike — everyone can throw a punch (2024 PHB base: 1 + Strength damage, d20 +
// Strength to hit). Tavern Brawler bumps the damage die to 1d4 (push/reroll riders are applied
// separately, gated on the feat, where each attack is resolved). Monk's Martial Arts die
// replaces this at the attack-resolution call sites, not here — see monkMartialArtsActive.
// 'simple' tags it so the server's proficiency check (every class has 'simple' in
// CLASS_WEAPON_PROFS) grants proficiency bonus on it.
export function unarmedStrikeFor(
  character: Pick<Character, "background" | "species" | "speciesOriginFeat">,
): Weapon {
  return {
    id: "unarmed-strike",
    name: "Unarmed Strike",
    description: "A bare-handed strike.",
    quantity: 1,
    type: "weapon",
    damage: hasOriginFeat(character, "Tavern Brawler") ? "1d4" : "1",
    damageType: "bludgeoning",
    attackBonus: 0,
    range: 5,
    properties: ["simple"],
    isFinesse: false,
  };
}

/**
 * Flat extra max HP per character level, from sources with the same "some bonus every level"
 * shape: the Tough origin feat (+2) and a Dwarf's Dwarven Toughness trait (+1, 2024 PHB) — both
 * stack if a character has both. Callers multiply by total level for a from-scratch max HP calc,
 * or add once per level gained on level-up.
 */
export function hpBonusPerLevel(
  char: Pick<Character, "background" | "species" | "speciesOriginFeat"> & Partial<Pick<Character, "feats">>,
): number {
  let bonus = 0;
  if (hasOriginFeat(char, "Tough")) bonus += 2;
  if (char.species === "Dwarf") bonus += 1;
  return bonus;
}

export { RESOURCE_DEFS, RELENTLESS_RAGE_USES, GREATER_DI_LOCKOUT, bardicDie, FAST_CRAFTING_TABLE, magicInitiateResourceKey, magicInitiateKeyForSpell, freeCastKeyForSpell, resourceMax, resourceCurrent, trySpendResource, trySpendResourceAmount, applyResourceRestRegain } from './characterResources.ts';
export type { ResourceDef } from './characterResources.ts';
export { SPECIES_SENSES, getSenses, characterSenses, DRACONIC_ANCESTRIES, draconicDamageType, speciesSaveAdvantage, characterDamageResistances, CLASS_SPELLCASTING_ABILITY, CLASS_SAVING_THROWS, CLASS_WEAPON_PROFS, CLASS_ARMOR_TRAINING, MULTICLASS_WEAPON_PROFS, MULTICLASS_ARMOR_TRAINING, CLASS_ORDER_KEY, classOrderOf, effectiveWeaponProfs, effectiveArmorTraining, isProficientWithItem, untrainedArmorWorn, untrainedArmorCastBlocker, castingBlocker, currencyAmount, addCurrency, removeCurrency, COIN_VALUE_CP, purseCp, payCoins, DENOMINATIONS, COIN_ABBR, addCoins, lessCoins, holdsCoins, coinsText, changeCoins, coinsFor, statMod, calcACBreakdown, calcAC, characterLightRangeFt } from './characterTraits.ts';
export type { SenseKind, Sense, WeaponProficiency, ArmorTraining, CurrencyDenomination, Coins, ACBreakdownPart, ACBreakdown, SpellAcEffect } from './characterTraits.ts';
