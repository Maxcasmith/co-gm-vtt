import type { Item, Weapon, Armor, Consumable, Ammunition } from "./items.ts";
import { isWeapon, isArmor, isMonkWeapon } from "./items.ts";
import type { ActiveCondition } from "./conditions.ts";
import type { Manoeuvre } from "./tactics.ts";
import type { CharacterMark } from "./threads.ts";

export type AbilityKey = "str" | "dex" | "con" | "int" | "wis" | "cha";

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
  /** XP the character had when it last finished a Long Rest — what the "level up only after a Long Rest" house rule counts (api rest.ts). */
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
  /** Memorial record — written each time they drop to 0 HP (applyDamageToPlayer), so whichever death
   * finally sticks carries who dropped them and where. Only shown once deathState is permanent. */
  death?: { killedBy?: string | undefined; diedAt?: string | undefined };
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
  /** Per-feature limited-use pools (Rage, Second Wind, Bardic Inspiration, ...) — see RESOURCE_DEFS. Keyed entries missing here default to full (resourceCurrent). */
  resourceUses?: Record<string, number> | undefined;
  /** Gained from Musician's performance (or a DM award) — spend it to give a just-rolled d20 Test Advantage, same mechanical effect as rerolling and taking the higher result. Granting always overwrites, never stacks (RAW). */
  heroicInspiration?: boolean;
  /** Prepared spells (and cantrips) — every spell a character knows is prepared until a preparation system exists (see the Laterbase). */
  spells?: string[];
  spellSources?: Record<string, string>; // spell name → source label (class name or feat/species name), also picks which Magic Initiate charge a cast spends (magicInitiateKeyForSpell)
  /** Origin feat picked at creation (e.g. 'Magic Initiate (Cleric)') — drives FEAT_SPELL_GRANTS below. */
  speciesOriginFeat?: string;
  /** Fighting Style feature pick at creation (Fighter's level 1 choice) — e.g. 'Archery', 'Dueling'. */
  fightingStyle?: string;
  /** Divine Order (Cleric) or Primal Order (Druid) pick at creation — e.g. 'Protector', 'Thaumaturge', 'Magician', 'Warden'. One taken by multiclassing lives in featureChoices instead — read through classOrderOf. */
  classOrder?: string;
  /** General / Fighting Style / Epic Boon feats taken at level-up, in the order taken — "Ability Score Improvement" can repeat. The score changes themselves are applied straight to `stats`. See FEATS (client feats.ts). */
  feats?: string[];
  /** Level-up picks with no mechanical field of their own yet (Metamagic, a second Fighting Style, Hunter's Prey, ...), keyed by the feature's choice key — see classProgression.ts. */
  featureChoices?: Record<string, string[]>;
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
  };
  // `| undefined` (not bare `?:`) so functional updaters like `c => ({ ...c, conditions })`
  // can assign a variable that's sometimes undefined under exactOptionalPropertyTypes.
  conditions?: ActiveCondition[] | undefined;
  /** Lasting changes the story gave this character (the Director's MARK — dungeon/toolkit.ts): the dawn's light in their blood. Read by the narrators. */
  marks?: CharacterMark[] | undefined;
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

/**
 * Every Hit Die the character has, one per level in each class at that class's size, largest first.
 * hitDiceUsed counts off the front: spending takes the biggest unspent die, a Long Rest gives back
 * the smallest spent ones. ponytail: a player can't pick which size to spend — add a per-size used
 * count if a multiclass ever wants its d6s first.
 */
export function hitDicePool(
  character: Pick<Character, "class" | "level" | "classes">,
): number[] {
  return characterClasses(character)
    .flatMap((c) => Array<number>(c.level).fill(HIT_DICE[c.class] ?? 8))
    .sort((a, b) => b - a);
}

/** The unspent Hit Dice, largest first — see hitDicePool. */
export function hitDiceLeft(
  character: Pick<Character, "class" | "level" | "classes" | "hitDiceUsed">,
): number[] {
  return hitDicePool(character).slice(character.hitDiceUsed ?? 0);
}

export function hasClassLevel(
  character: Pick<Character, "class" | "level" | "classes">,
  className: string,
): boolean {
  return characterClasses(character).some((c) => c.class === className);
}

/**
 * Whether the character can cast a spell as a Ritual: Bard, Cleric and Druid (any prepared spell with the Ritual tag) and Wizard (Ritual Adept,
 * any in the spellbook). Everything a character has learned counts as prepared here, so "learned" is the test for all four.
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
  const shield = inv.find(
    (i) => i.id === character.equipment?.offHand && isArmor(i) && i.isShield,
  );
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
      ? offItem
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
  char: Pick<Character, "background" | "species" | "speciesOriginFeat">,
  featName: string,
): boolean {
  return (
    BACKGROUND_FEAT[char.background] === featName ||
    (char.species === "Human" && char.speciesOriginFeat === featName)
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
  char: Pick<Character, "background" | "species" | "speciesOriginFeat">,
): number {
  let bonus = 0;
  if (hasOriginFeat(char, "Tough")) bonus += 2;
  if (char.species === "Dwarf") bonus += 1;
  return bonus;
}

/**
 * Every passive perception-adjacent sense the canvas lighting pipeline needs to reason about —
 * darkvision is just the one kind with real data today. Blindsight/truesight/devilsSight/
 * tremorsense exist in the type so a future feature (monster stat blocks, invocation tracking,
 * ...) can grant them without another refactor; nothing in SPECIES_SENSES populates them yet.
 */
export type SenseKind =
  | "darkvision"
  | "blindsight"
  | "truesight"
  | "devilsSight"
  | "tremorsense";
export interface Sense {
  kind: SenseKind;
  rangeFt: number;
}

/** Species-granted senses (2024 PHB). Species not listed have none. Subspecies overrides (Drow's Superior Darkvision, 120ft) aren't tracked here yet — only species is read. Activated/limited-use senses (Dwarf's Stonecunning Tremorsense) stay character-sheet flavor text only, not modeled here — they're not passive/always-on like everything else in this table. */
export const SPECIES_SENSES: Record<string, Sense[]> = {
  Aasimar: [{ kind: "darkvision", rangeFt: 60 }],
  Dragonborn: [{ kind: "darkvision", rangeFt: 60 }],
  Dwarf: [{ kind: "darkvision", rangeFt: 120 }],
  Elf: [{ kind: "darkvision", rangeFt: 60 }],
  Gnome: [{ kind: "darkvision", rangeFt: 60 }],
  Orc: [{ kind: "darkvision", rangeFt: 120 }],
  Tiefling: [{ kind: "darkvision", rangeFt: 60 }],
};

export function getSenses(species: string): Sense[] {
  return SPECIES_SENSES[species] ?? [];
}

/** Dragonborn lineage → dragon → the damage type its Breath Weapon and Damage Resistance use. */
export const DRACONIC_ANCESTRIES: Record<string, Record<string, string>> = {
  Chromatic: {
    Black: "Acid",
    Blue: "Lightning",
    Green: "Poison",
    Red: "Fire",
    White: "Cold",
  },
  Gem: {
    Amethyst: "Force",
    Crystal: "Radiant",
    Emerald: "Psychic",
    Sapphire: "Thunder",
    Topaz: "Necrotic",
  },
  Metallic: {
    Brass: "Fire",
    Bronze: "Lightning",
    Copper: "Acid",
    Gold: "Fire",
    Silver: "Cold",
  },
};

export function draconicDamageType(
  character: Pick<Character, "species" | "subspecies" | "draconicAncestry">,
): string | undefined {
  if (
    character.species !== "Dragonborn" ||
    !character.subspecies ||
    !character.draconicAncestry
  )
    return undefined;
  return DRACONIC_ANCESTRIES[character.subspecies]?.[
    character.draconicAncestry
  ];
}

/** Species/lineage damage resistances (2024 PHB), keyed by species or lineage. Dragonborn's comes from draconicDamageType instead. */
const SPECIES_RESISTANCES: Record<string, string[]> = {
  Aasimar: ["Necrotic", "Radiant"],
  Dwarf: ["Poison"],
  Abyssal: ["Poison"],
  Chthonic: ["Necrotic"],
  Infernal: ["Fire"],
};

/** 2024 PHB species traits granting Advantage on saves to avoid or end a specific condition. */
const SPECIES_CONDITION_SAVE_ADVANTAGE: Record<
  string,
  { trait: string; condition: string }
> = {
  Dwarf: { trait: "Dwarven Resilience", condition: "Poisoned" },
  Elf: { trait: "Fey Ancestry", condition: "Charmed" },
  Halfling: { trait: "Brave", condition: "Frightened" },
};

/**
 * The species trait giving this save Advantage, if any — its label for the roll breakdown.
 * `againstConditions` is what the save is avoiding or ending (empty when the caller doesn't know,
 * e.g. a plain damage save); Gnomish Cunning ignores it and keys off the ability alone.
 */
export function speciesSaveAdvantage(
  character: Pick<Character, "species">,
  ability: AbilityKey,
  againstConditions: readonly string[],
): string | undefined {
  if (
    character.species === "Gnome" &&
    (ability === "int" || ability === "wis" || ability === "cha")
  )
    return "Gnomish Cunning";
  const entry = SPECIES_CONDITION_SAVE_ADVANTAGE[character.species];
  return entry && againstConditions.includes(entry.condition)
    ? entry.trait
    : undefined;
}

/**
 * Every damage type this character resists: whatever's persisted on the sheet plus what their
 * species/lineage grants. Derived rather than persisted so existing characters pick it up too —
 * read at combat start (registerStaticDamageModifiers) and on the character sheet.
 */
export function characterDamageResistances(
  character: Pick<
    Character,
    "species" | "subspecies" | "draconicAncestry" | "damageResistances"
  >,
): string[] {
  const draconic = draconicDamageType(character);
  return [
    ...new Set([
      ...(character.damageResistances ?? []),
      ...(SPECIES_RESISTANCES[character.species] ?? []),
      ...(character.subspecies
        ? (SPECIES_RESISTANCES[character.subspecies] ?? [])
        : []),
      ...(draconic ? [draconic] : []),
    ]),
  ];
}

export const CLASS_SPELLCASTING_ABILITY: Record<string, AbilityKey> = {
  Artificer: "int",
  Bard: "cha",
  Cleric: "wis",
  Druid: "wis",
  Paladin: "cha",
  Ranger: "wis",
  Sorcerer: "cha",
  Warlock: "cha",
  Wizard: "int",
};

// Canonical source — client/src/character-creation/srd.ts imports this rather than
// keeping its own (uppercase-keyed) copy.
export const CLASS_SAVING_THROWS: Record<string, [AbilityKey, AbilityKey]> = {
  Artificer: ["int", "con"],
  Barbarian: ["str", "con"],
  Bard: ["dex", "cha"],
  Cleric: ["wis", "cha"],
  Druid: ["int", "wis"],
  Fighter: ["str", "con"],
  Monk: ["str", "dex"],
  Paladin: ["wis", "cha"],
  Ranger: ["str", "dex"],
  Rogue: ["dex", "int"],
  Sorcerer: ["con", "cha"],
  Warlock: ["wis", "cha"],
  Wizard: ["int", "wis"],
};

export type WeaponProficiency = "simple" | "martial";
export type ArmorTraining = "light" | "medium" | "heavy" | "shield";

export const CLASS_WEAPON_PROFS: Record<string, WeaponProficiency[]> = {
  Artificer: ["simple"],
  Barbarian: ["simple", "martial"],
  Bard: ["simple"],
  Cleric: ["simple"],
  Druid: ["simple"],
  Fighter: ["simple", "martial"],
  Monk: ["simple"],
  Paladin: ["simple", "martial"],
  Ranger: ["simple", "martial"],
  Rogue: ["simple"],
  Sorcerer: ["simple"],
  Warlock: ["simple"],
  Wizard: ["simple"],
};

export const CLASS_ARMOR_TRAINING: Record<string, ArmorTraining[]> = {
  Artificer: ["light", "medium", "shield"],
  Barbarian: ["light", "medium", "shield"],
  Bard: ["light"],
  Cleric: ["light", "medium", "shield"],
  Druid: ["light", "medium", "shield"],
  Fighter: ["light", "medium", "heavy", "shield"],
  Monk: [],
  Paladin: ["light", "medium", "heavy", "shield"],
  Ranger: ["light", "medium", "shield"],
  Rogue: ["light"],
  Sorcerer: [],
  Warlock: ["light"],
  Wizard: [],
};

/** 2024 PHB Multiclassing — the weapon training a class adds when it isn't the first one (simple weapons every class already has). */
export const MULTICLASS_WEAPON_PROFS: Record<string, WeaponProficiency[]> = {
  Barbarian: ["martial"],
  Fighter: ["martial"],
  Paladin: ["martial"],
  Ranger: ["martial"],
};

/** 2024 PHB Multiclassing — the armor training a class adds when it isn't the first one. Artificer per Eberron: Forge of the Artificer. */
export const MULTICLASS_ARMOR_TRAINING: Record<string, ArmorTraining[]> = {
  Artificer: ["light", "medium", "shield"],
  Barbarian: ["shield"],
  Bard: ["light"],
  Cleric: ["light", "medium", "shield"],
  Druid: ["light", "shield"],
  Fighter: ["light", "medium", "shield"],
  Paladin: ["light", "medium", "shield"],
  Ranger: ["light", "medium", "shield"],
  Rogue: ["light"],
  Warlock: ["light"],
};

/** The level-1 order key a class records its pick under — also its featureChoices key when taken by multiclassing. */
export const CLASS_ORDER_KEY: Record<string, string> = {
  Cleric: "Divine Order",
  Druid: "Primal Order",
};

/**
 * A Cleric's Divine Order or Druid's Primal Order pick — same split as fightingStyle: the first
 * class's pick (made at creation) is `classOrder`, one taken by multiclassing in is
 * featureChoices["Divine Order"/"Primal Order"]. Undefined without levels in that class.
 */
export function classOrderOf(
  character: Pick<Character, "class" | "classOrder" | "featureChoices">,
  className: "Cleric" | "Druid",
): string | undefined {
  return (
    character.featureChoices?.[CLASS_ORDER_KEY[className]!]?.[0] ??
    (character.class === className ? character.classOrder : undefined)
  );
}

type TrainingSource = Pick<
  Character,
  "class" | "level" | "classes" | "classOrder" | "featureChoices"
>;

/**
 * Weapon/armor proficiency across every class the character has levels in: the first class's full
 * table, each later one's multiclass grant, plus a Protector/Warden order pick (Martial weapons for
 * both, Heavy armor for Protector only). Every consumer that checks a specific character's
 * proficiency (not just "what does this class get by default") reads through these instead of the
 * raw tables, or a multiclass or order pick silently has no effect.
 */
export function effectiveWeaponProfs(
  character: TrainingSource,
): WeaponProficiency[] {
  const profs = new Set(CLASS_WEAPON_PROFS[character.class] ?? []);
  for (const c of characterClasses(character))
    if (c.class !== character.class)
      for (const p of MULTICLASS_WEAPON_PROFS[c.class] ?? []) profs.add(p);
  if (
    classOrderOf(character, "Cleric") === "Protector" ||
    classOrderOf(character, "Druid") === "Warden"
  )
    profs.add("martial");
  return [...profs];
}

export function effectiveArmorTraining(
  character: TrainingSource,
): ArmorTraining[] {
  const training = new Set(CLASS_ARMOR_TRAINING[character.class] ?? []);
  for (const c of characterClasses(character))
    if (c.class !== character.class)
      for (const t of MULTICLASS_ARMOR_TRAINING[c.class] ?? []) training.add(t);
  if (classOrderOf(character, "Cleric") === "Protector") training.add("heavy");
  return [...training];
}

/**
 * 5.5e proficiency with a weapon (simple/martial, read off the free-text properties tag) or armor
 * (its light/medium/heavy/shield training bucket). Pact of the Blade counts. Non-weapon, non-armor
 * items need no proficiency, so they're always true.
 */
export function isProficientWithItem(
  character: TrainingSource & Pick<Character, "invocations" | "pactWeapon">,
  item: Item,
): boolean {
  if (isWeapon(item))
    return isPactWeapon(character, item) ||
      effectiveWeaponProfs(character).includes(item.properties.includes("martial") ? "martial" : "simple");
  if (isArmor(item))
    return item.isShield
      ? effectiveArmorTraining(character).includes("shield")
      : item.armorType === "none" || effectiveArmorTraining(character).includes(item.armorType);
  return true;
}

/**
 * Body armor worn without its training (2024 PHB Armor Training): Disadvantage on every D20 Test that involves
 * Strength or Dexterity, and no spellcasting. An untrained Shield is the other half of the rule — it just gives
 * no AC (calcACBreakdown). Undefined for anyone without a class (creatures) or wearing armor they're trained in.
 */
export function untrainedArmorWorn(
  character: Partial<TrainingSource> & Pick<Partial<Character>, "equipment" | "inventory">,
): Armor | undefined {
  const id = character.equipment?.body;
  if (!id || !character.class) return undefined;
  const armor = character.inventory?.find(i => i.id === id);
  return armor && isArmor(armor) && !armor.isShield && armor.armorType !== "none" &&
    !effectiveArmorTraining(character as TrainingSource).includes(armor.armorType) ? armor : undefined;
}

/** Why the character can't cast any spell right now because of untrained armor, or null. */
export function untrainedArmorCastBlocker(
  character: Partial<TrainingSource> & Pick<Partial<Character>, "equipment" | "inventory">,
): string | null {
  const armor = untrainedArmorWorn(character);
  return armor ? `You can't cast spells while wearing ${armor.name} without ${armor.armorType} armor training.` : null;
}

/** The 5 currency denominations tracked on a Character sheet — see InventoryTab's currency block. */
export type CurrencyDenomination =
  | "platinum"
  | "gold"
  | "electrum"
  | "silver"
  | "bronze";

export function currencyAmount(
  character: Pick<Character, CurrencyDenomination>,
  denom: CurrencyDenomination,
): number {
  return character[denom] ?? 0;
}

/** Returns the character's next amount for that denomination after adding. */
export function addCurrency(
  character: Pick<Character, CurrencyDenomination>,
  denom: CurrencyDenomination,
  amount: number,
): number {
  return currencyAmount(character, denom) + amount;
}

/** Returns the character's next amount for that denomination after spending — floored at 0, never goes negative. */
export function removeCurrency(
  character: Pick<Character, CurrencyDenomination>,
  denom: CurrencyDenomination,
  amount: number,
): number {
  return Math.max(0, currencyAmount(character, denom) - amount);
}

export function statMod(score: number) {
  return Math.floor((score - 10) / 2);
}

export interface ACBreakdownPart {
  label: string;
  value: number;
}

export interface ACBreakdown {
  total: number;
  parts: ACBreakdownPart[];
}

/** Compute a character's AC breakdown from their equipped armor, applying D&D 5e dex-mod rules per armor type. */
export function calcACBreakdown(character: Character): ACBreakdown {
  const dex = statMod(character.stats.dex);
  const inv = character.inventory ?? [];

  // Only what's actually equipped counts — body armor slot, shield in the off hand.
  const bodyArmorId = character.equipment?.body;
  const offHandId = character.equipment?.offHand;
  const bodyArmor = inv.find(
    (i): i is Armor =>
      i.id === bodyArmorId && i.type === "armor" && !(i as Armor).isShield,
  ) as Armor | undefined;
  const shield = inv.find(
    (i): i is Armor =>
      i.id === offHandId && i.type === "armor" && (i as Armor).isShield,
  ) as Armor | undefined;
  // 2024 PHB: a Shield you lack training with gives no AC — still listed, at 0, so the sheet shows why.
  const shieldTrained = effectiveArmorTraining(character).includes("shield");
  const shieldAc = shield && shieldTrained ? (shield as Armor).acBonus : 0;

  const parts: ACBreakdownPart[] = [];
  if (shield) parts.push({ label: shieldTrained ? `Shield (${shield.name})` : `Shield (${shield.name}, untrained)`, value: shieldAc });

  if (!bodyArmor) {
    // Unarmored — class special cases. Checked against every class the character has levels
    // in, not just their primary one — Unarmored Defense is a passive feature you keep from
    // any class it came from.
    if (hasClassLevel(character, "Barbarian")) {
      const con = statMod(character.stats.con);
      parts.unshift(
        { label: "Con modifier (Unarmored Defense)", value: con },
        { label: "Dex modifier", value: dex },
        { label: "Base", value: 10 },
      );
      return { total: 10 + dex + con + shieldAc, parts };
    }
    if (hasClassLevel(character, "Monk")) {
      const wis = statMod(character.stats.wis);
      parts.unshift(
        { label: "Wis modifier (Unarmored Defense)", value: wis },
        { label: "Dex modifier", value: dex },
        { label: "Base", value: 10 },
      );
      return { total: 10 + dex + wis, parts };
    }
    parts.unshift(
      { label: "Dex modifier", value: dex },
      { label: "Base", value: 10 },
    );
    return { total: 10 + dex + shieldAc, parts };
  }

  const base = (bodyArmor as Armor).acBonus;
  parts.unshift({ label: `Armor (${bodyArmor.name})`, value: base });
  // Fighting Style: Defense — +1 AC while wearing armor. Mirrors AcModifierHook's requiresArmor
  // check (combat/stateEngine/passiveClassHooks.ts), which applies this same bonus live in combat.
  const defenseBonus = character.fightingStyle === "Defense" ? 1 : 0;
  if (defenseBonus)
    parts.push({ label: "Fighting Style: Defense", value: defenseBonus });
  switch ((bodyArmor as Armor).armorType) {
    case "light":
      parts.push({ label: "Dex modifier", value: dex });
      return { total: base + dex + shieldAc + defenseBonus, parts };
    case "medium": {
      const cappedDex = Math.min(dex, 2);
      parts.push({ label: "Dex modifier (max +2)", value: cappedDex });
      return { total: base + cappedDex + shieldAc + defenseBonus, parts };
    }
    case "heavy":
      return { total: base + shieldAc + defenseBonus, parts };
    default:
      parts.push({ label: "Dex modifier", value: dex });
      return { total: base + dex + shieldAc + defenseBonus, parts };
  }
}

/** Compute a character's AC from their inventory armor, applying D&D 5e dex-mod rules per armor type. */
export function calcAC(character: Character): number {
  return calcACBreakdown(character).total;
}

/** Light radius (ft) from whatever's equipped in either hand (a torch) — 0 if nothing's lit. Both hands checked and maxed rather than just one, in case a light item ever ends up off-hand. */
export function characterLightRangeFt(character: Character): number {
  const heldIds = [
    character.equipment?.mainHand,
    character.equipment?.offHand,
  ].filter((id): id is string => !!id);
  const heldItems = heldIds
    .map((id) => character.inventory?.find((i) => i.id === id))
    .filter((i): i is NonNullable<typeof i> => !!i);
  return heldItems.reduce(
    (max, i) => Math.max(max, i.lightEmissionRangeFt ?? 0),
    0,
  );
}

/**
 * A limited-use class-feature pool (Rage charges, Second Wind, Bardic Inspiration, ...) — the
 * generic resource this app was missing versus the one-off spell-slot/hit-dice counters above.
 * `max` is a formula, not a stored number, so it never drifts out of sync with level/stats.
 */
type RegainAmount = "full" | number;

export interface ResourceDef {
  key: string;
  label: string;
  /** Owning class — resourceMax/applyResourceRestRegain only grant this pool to a matching character. Omit for a feat-gated pool (see featGate). */
  class?: string;
  /** Class level the pool arrives at (Action Surge at Fighter 2) — unset means level 1. Only read with `class`. */
  minLevel?: number;
  /** Subclass of `class` that grants the pool (Open Hand's Wholeness of Body). Only read with `class`. */
  subclass?: string;
  /** Origin feat that grants this pool instead of a class (e.g. Lucky, Musician) — checked via hasOriginFeat. */
  featGate?: string;
  /** Species that grants this pool instead of a class or feat (Breath Weapon, Healing Hands, ...). */
  speciesGate?: string;
  max: (character: Character) => number;
  /** Amount regained on finishing that rest type; 'full' tops off to max. Omit a rest type if the feature doesn't regain on it. A function when it changes with level (Bardic Inspiration's Font of Inspiration). */
  regain: {
    short?: RegainAmount | ((character: Character) => RegainAmount | undefined);
    long?: RegainAmount;
  };
}

/** Ability modifier, minimum 1 — the "a number of times equal to your X modifier (minimum of once)" pool size. */
const modUses = (character: Character, ability: AbilityKey) =>
  Math.max(1, statMod(character.stats[ability]));

/** Every per-class pool reads that class's own level, never total level (multiclass). */
export const RESOURCE_DEFS: Record<string, ResourceDef> = {
  // ── Barbarian ──
  // 2024 PHB Rage: 2 (1-2), 3 (3-5), 4 (6-11), 5 (12-16), 6 (17-20). Regains one on a Short Rest, all on a Long Rest.
  rage: {
    key: "rage",
    label: "Rage",
    class: "Barbarian",
    max: (c) => {
      const l = classLevel(c, "Barbarian");
      return l >= 17 ? 6 : l >= 12 ? 5 : l >= 6 ? 4 : l >= 3 ? 3 : 2;
    },
    regain: { short: 1, long: "full" },
  },
  intimidatingPresence: {
    key: "intimidatingPresence",
    label: "Intimidating Presence",
    class: "Barbarian",
    subclass: "Path of the Berserker",
    minLevel: 14,
    max: () => 1,
    regain: { long: "full" },
  },
  // ── Bard ──
  // 2024 PHB: Charisma modifier (min 1) uses. Font of Inspiration (Bard 5) adds a full Short Rest regain.
  bardicInspiration: {
    key: "bardicInspiration",
    label: "Bardic Inspiration",
    class: "Bard",
    max: (c) => modUses(c, "cha"),
    regain: {
      short: (c) => (classLevel(c, "Bard") >= 5 ? "full" : undefined),
      long: "full",
    },
  },
  // ── Cleric ──
  // 2024 PHB Channel Divinity: 2 (2-5), 3 (6-17), 4 (18-20). Regains one on a Short Rest, all on a Long Rest.
  channelDivinityCleric: {
    key: "channelDivinityCleric",
    label: "Channel Divinity",
    class: "Cleric",
    minLevel: 2,
    max: (c) => {
      const l = classLevel(c, "Cleric");
      return l >= 18 ? 4 : l >= 6 ? 3 : 2;
    },
    regain: { short: 1, long: "full" },
  },
  divineIntervention: {
    key: "divineIntervention",
    label: "Divine Intervention",
    class: "Cleric",
    minLevel: 10,
    max: () => 1,
    regain: { long: "full" },
  },
  // ── Druid ──
  // 2024 PHB Wild Shape: 2 (2-5), 3 (6-16), 4 (17-20). Regains one on a Short Rest, all on a Long Rest.
  wildShape: {
    key: "wildShape",
    label: "Wild Shape",
    class: "Druid",
    minLevel: 2,
    max: (c) => {
      const l = classLevel(c, "Druid");
      return l >= 17 ? 4 : l >= 6 ? 3 : 2;
    },
    regain: { short: 1, long: "full" },
  },
  naturalRecovery: {
    key: "naturalRecovery",
    label: "Natural Recovery",
    class: "Druid",
    subclass: "Circle of the Land",
    minLevel: 6,
    max: () => 1,
    regain: { long: "full" },
  },
  // ── Fighter ──
  // 2024 PHB Second Wind: 2 (1-3), 3 (4-9), 4 (10-20). Regains one on a Short Rest, all on a Long Rest.
  secondWind: {
    key: "secondWind",
    label: "Second Wind",
    class: "Fighter",
    max: (c) => {
      const l = classLevel(c, "Fighter");
      return l >= 10 ? 4 : l >= 4 ? 3 : 2;
    },
    regain: { short: 1, long: "full" },
  },
  actionSurge: {
    key: "actionSurge",
    label: "Action Surge",
    class: "Fighter",
    minLevel: 2,
    max: (c) => (classLevel(c, "Fighter") >= 17 ? 2 : 1),
    regain: { short: "full", long: "full" },
  },
  indomitable: {
    key: "indomitable",
    label: "Indomitable",
    class: "Fighter",
    minLevel: 9,
    max: (c) => {
      const l = classLevel(c, "Fighter");
      return l >= 17 ? 3 : l >= 13 ? 2 : 1;
    },
    regain: { long: "full" },
  },
  // ── Monk ──
  // 2024 PHB Monk's Focus: Focus Points equal to Monk level from 2, all back on a Short or Long Rest.
  focusPoints: {
    key: "focusPoints",
    label: "Focus Points",
    class: "Monk",
    minLevel: 2,
    max: (c) => classLevel(c, "Monk"),
    regain: { short: "full", long: "full" },
  },
  uncannyMetabolism: {
    key: "uncannyMetabolism",
    label: "Uncanny Metabolism",
    class: "Monk",
    minLevel: 2,
    max: () => 1,
    regain: { long: "full" },
  },
  wholenessOfBody: {
    key: "wholenessOfBody",
    label: "Wholeness of Body",
    class: "Monk",
    subclass: "Warrior of the Open Hand",
    minLevel: 6,
    max: (c) => modUses(c, "wis"),
    regain: { long: "full" },
  },
  // ── Paladin ──
  // 2024 PHB: pool of 5 HP per Paladin level, spent in any amount up to what remains. Long Rest only.
  layOnHands: {
    key: "layOnHands",
    label: "Lay on Hands",
    class: "Paladin",
    max: (c) => 5 * classLevel(c, "Paladin"),
    regain: { long: "full" },
  },
  // 2024 PHB Paladin Channel Divinity: 2 (3-10), 3 (11-20). Regains one on a Short Rest, all on a Long Rest.
  channelDivinityPaladin: {
    key: "channelDivinityPaladin",
    label: "Channel Divinity",
    class: "Paladin",
    minLevel: 3,
    max: (c) => (classLevel(c, "Paladin") >= 11 ? 3 : 2),
    regain: { short: 1, long: "full" },
  },
  // Paladin's Smite (2): a free Divine Smite once per Long Rest — its spellSources label is this pool's label.
  paladinsSmite: {
    key: "paladinsSmite",
    label: "Paladin's Smite",
    class: "Paladin",
    minLevel: 2,
    max: () => 1,
    regain: { long: "full" },
  },
  holyNimbus: {
    key: "holyNimbus",
    label: "Holy Nimbus",
    class: "Paladin",
    subclass: "Oath of Devotion",
    minLevel: 20,
    max: () => 1,
    regain: { long: "full" },
  },
  faithfulSteed: {
    key: "faithfulSteed",
    label: "Faithful Steed",
    class: "Paladin",
    minLevel: 5,
    max: () => 1,
    regain: { long: "full" },
  },
  // ── Ranger ──
  // 2024 PHB Favored Enemy (free Hunter's Mark casts): 2 (1-4), 3 (5-8), 4 (9-12), 5 (13-16), 6 (17-20). Long Rest only.
  favoredEnemy: {
    key: "favoredEnemy",
    label: "Favored Enemy",
    class: "Ranger",
    max: (c) => 2 + Math.floor((classLevel(c, "Ranger") - 1) / 4),
    regain: { long: "full" },
  },
  tireless: {
    key: "tireless",
    label: "Tireless",
    class: "Ranger",
    minLevel: 10,
    max: (c) => modUses(c, "wis"),
    regain: { long: "full" },
  },
  naturesVeil: {
    key: "naturesVeil",
    label: "Nature's Veil",
    class: "Ranger",
    minLevel: 14,
    max: (c) => modUses(c, "wis"),
    regain: { long: "full" },
  },
  // ── Rogue ──
  strokeOfLuck: {
    key: "strokeOfLuck",
    label: "Stroke of Luck",
    class: "Rogue",
    minLevel: 20,
    max: () => 1,
    regain: { short: "full", long: "full" },
  },
  // ── Sorcerer ──
  // 2024 PHB Innate Sorcery: twice per Long Rest.
  innateSorcery: {
    key: "innateSorcery",
    label: "Innate Sorcery",
    class: "Sorcerer",
    max: () => 2,
    regain: { long: "full" },
  },
  // 2024 PHB Font of Magic: Sorcery Points equal to Sorcerer level from 2. Long Rest only.
  sorceryPoints: {
    key: "sorceryPoints",
    label: "Sorcery Points",
    class: "Sorcerer",
    minLevel: 2,
    max: (c) => classLevel(c, "Sorcerer"),
    regain: { long: "full" },
  },
  sorcerousRestoration: {
    key: "sorcerousRestoration",
    label: "Sorcerous Restoration",
    class: "Sorcerer",
    minLevel: 5,
    max: () => 1,
    regain: { long: "full" },
  },
  dragonWings: {
    key: "dragonWings",
    label: "Dragon Wings",
    class: "Sorcerer",
    subclass: "Draconic Sorcery",
    minLevel: 14,
    max: () => 1,
    regain: { long: "full" },
  },
  // ── Warlock ──
  magicalCunning: {
    key: "magicalCunning",
    label: "Magical Cunning",
    class: "Warlock",
    minLevel: 2,
    max: () => 1,
    regain: { long: "full" },
  },
  contactPatron: {
    key: "contactPatron",
    label: "Contact Patron",
    class: "Warlock",
    minLevel: 9,
    max: () => 1,
    regain: { long: "full" },
  },
  // 2024 PHB Mystic Arcanum: one spell of each level, cast once per Long Rest without a slot.
  mysticArcanum6: {
    key: "mysticArcanum6",
    label: "Mystic Arcanum (6th)",
    class: "Warlock",
    minLevel: 11,
    max: () => 1,
    regain: { long: "full" },
  },
  mysticArcanum7: {
    key: "mysticArcanum7",
    label: "Mystic Arcanum (7th)",
    class: "Warlock",
    minLevel: 13,
    max: () => 1,
    regain: { long: "full" },
  },
  mysticArcanum8: {
    key: "mysticArcanum8",
    label: "Mystic Arcanum (8th)",
    class: "Warlock",
    minLevel: 15,
    max: () => 1,
    regain: { long: "full" },
  },
  mysticArcanum9: {
    key: "mysticArcanum9",
    label: "Mystic Arcanum (9th)",
    class: "Warlock",
    minLevel: 17,
    max: () => 1,
    regain: { long: "full" },
  },
  darkOnesOwnLuck: {
    key: "darkOnesOwnLuck",
    label: "Dark One's Own Luck",
    class: "Warlock",
    subclass: "Fiend Patron",
    minLevel: 6,
    max: (c) => modUses(c, "cha"),
    regain: { long: "full" },
  },
  hurlThroughHell: {
    key: "hurlThroughHell",
    label: "Hurl Through Hell",
    class: "Warlock",
    subclass: "Fiend Patron",
    minLevel: 14,
    max: () => 1,
    regain: { long: "full" },
  },
  // ── Artificer / Wizard ──
  // 2024 Artificer: Intelligence modifier (minimum 1) uses, Long Rest only.
  flashOfGenius: {
    key: "flashOfGenius",
    label: "Flash of Genius",
    class: "Artificer",
    minLevel: 7,
    max: (c) => modUses(c, "int"),
    regain: { long: "full" },
  },
  tinkersMagic: {
    key: "tinkersMagic",
    label: "Tinker's Magic",
    class: "Artificer",
    max: (c) => modUses(c, "int"),
    regain: { long: "full" },
  },
  // 2024 PHB Wizard: usable once per Long Rest, but only by finishing a Short Rest — see
  // applyShortRest (rest.ts), the only place it's spent. max:1 rather than a boolean so it reads
  // through the same resourceCurrent/resourceMax plumbing as every other pool.
  arcaneRecovery: {
    key: "arcaneRecovery",
    label: "Arcane Recovery",
    class: "Wizard",
    max: () => 1,
    regain: { long: "full" },
  },
  // Origin feat Lucky: uses equal to proficiency bonus, spent on a d20 Test for Advantage or on
  // an incoming attack roll for Disadvantage. All regained on a Long Rest only.
  luckPoints: {
    key: "luckPoints",
    label: "Luck Points",
    featGate: "Lucky",
    max: (character) => character.proficiencyBonus ?? 2,
    regain: { long: "full" },
  },
  // Magic Initiate's 1st-level spell: castable once per Long Rest with no spell slot spent —
  // its own pool, separate from the character's class slots (see FEAT_SPELL_GRANTS above). One
  // def per variant since a character only ever has one of the three.
  magicInitiateClericSpell: {
    key: "magicInitiateClericSpell",
    label: "Magic Initiate: Cleric Spell",
    featGate: "Magic Initiate (Cleric)",
    max: () => 1,
    regain: { long: "full" },
  },
  magicInitiateDruidSpell: {
    key: "magicInitiateDruidSpell",
    label: "Magic Initiate: Druid Spell",
    featGate: "Magic Initiate (Druid)",
    max: () => 1,
    regain: { long: "full" },
  },
  magicInitiateWizardSpell: {
    key: "magicInitiateWizardSpell",
    label: "Magic Initiate: Wizard Spell",
    featGate: "Magic Initiate (Wizard)",
    max: () => 1,
    regain: { long: "full" },
  },
  // Origin feat Crafter's Fast Crafting: one item from FAST_CRAFTING_TABLE, once per Long Rest.
  fastCrafting: {
    key: "fastCrafting",
    label: "Fast Crafting",
    featGate: "Crafter",
    max: () => 1,
    regain: { long: "full" },
  },
  // Origin feat Musician: play an instrument once per Short or Long Rest to grant Heroic
  // Inspiration to nearby allies (see grantMusicianInspiration, runtime.ts).
  musicianPerformance: {
    key: "musicianPerformance",
    label: "Musician's Performance",
    featGate: "Musician",
    max: () => 1,
    regain: { short: "full", long: "full" },
  },
  // 2024 PHB Dragonborn: uses equal to proficiency bonus, all regained on a Long Rest. None until
  // an ancestry is picked — the breath has no damage type without one (breathWeaponSpell).
  breathWeapon: {
    key: "breathWeapon",
    label: "Breath Weapon",
    speciesGate: "Dragonborn",
    max: (character) =>
      draconicDamageType(character) ? (character.proficiencyBonus ?? 2) : 0,
    regain: { long: "full" },
  },
  // 2024 PHB Aasimar: once per Long Rest.
  healingHands: {
    key: "healingHands",
    label: "Healing Hands",
    speciesGate: "Aasimar",
    max: () => 1,
    regain: { long: "full" },
  },
  // 2024 PHB Orc: uses equal to proficiency bonus, all regained on a Short or Long Rest.
  adrenalineRush: {
    key: "adrenalineRush",
    label: "Adrenaline Rush",
    speciesGate: "Orc",
    max: (character) => character.proficiencyBonus ?? 2,
    regain: { short: "full", long: "full" },
  },
  // 2024 PHB Orc: once per Long Rest, spent automatically in applyDamageToPlayer (damage.ts).
  relentlessEndurance: {
    key: "relentlessEndurance",
    label: "Relentless Endurance",
    speciesGate: "Orc",
    max: () => 1,
    regain: { long: "full" },
  },
};

/**
 * Origin feat Crafter's Fast Crafting table (2024 PHB) — items a Crafter can produce on a Long
 * Rest, gone at the next one. Tool-proficiency gating is skipped: this app doesn't track tool
 * proficiencies at all (Tinker's own "proficiency with Tinker's Tools" is flavor-only here too),
 * so every item on the table is offered rather than filtering by a tool the character can't record.
 */
export const FAST_CRAFTING_TABLE = [
  "Acid",
  "Alchemist's Fire",
  "Antitoxin",
  "Firework",
  "Perfume",
  "Soap",
  "Basic Poison",
] as const;

/** Which RESOURCE_DEFS key holds this character's Magic Initiate freebie-spell use, if any. */
export function magicInitiateResourceKey(
  character: Pick<Character, "background" | "species" | "speciesOriginFeat">,
): string | undefined {
  if (hasOriginFeat(character, "Magic Initiate (Cleric)"))
    return "magicInitiateClericSpell";
  if (hasOriginFeat(character, "Magic Initiate (Druid)"))
    return "magicInitiateDruidSpell";
  if (hasOriginFeat(character, "Magic Initiate (Wizard)"))
    return "magicInitiateWizardSpell";
  return undefined;
}

/**
 * Which Magic Initiate charge a cast of `spellName` draws on, if it is this character's Magic
 * Initiate spell. Keyed off the spell's recorded source so a Human with two Magic Initiate feats
 * spends the right one. Saves predating spellSources fall back to "a non-caster's only 1st-level
 * spell must be its Magic Initiate one" — a caster's can't be told apart, so it just uses slots.
 */
export function magicInitiateKeyForSpell(
  character: Character,
  spellName: string,
): string | undefined {
  const source = character.spellSources?.[spellName];
  if (source)
    return source in FEAT_SPELL_GRANTS
      ? Object.values(RESOURCE_DEFS).find((d) => d.featGate === source)?.key
      : undefined;
  return !hasSpellSlots(character)
    ? magicInitiateResourceKey(character)
    : undefined;
}

/**
 * The limited-use pool a cast of `spellName` draws on before any slot: the class pool whose label
 * it was learned under (Mystic Arcanum (6th), Paladin's Smite, Faithful Steed, Contact Patron —
 * see classProgression.ts spellSource), else its Magic Initiate charge.
 */
export function freeCastKeyForSpell(
  character: Character,
  spellName: string,
): string | undefined {
  const source = character.spellSources?.[spellName];
  const pool = source
    ? Object.values(RESOURCE_DEFS).find((d) => d.class && d.label === source)
      ?.key
    : undefined;
  return pool ?? magicInitiateKeyForSpell(character, spellName);
}

function ownsResource(character: Character, def: ResourceDef): boolean {
  if (def.class) {
    const entry = characterClasses(character).find(
      (c) => c.class === def.class,
    );
    return (
      !!entry &&
      entry.level >= (def.minLevel ?? 1) &&
      (!def.subclass || entry.subclass === def.subclass)
    );
  }
  if (def.featGate) return hasOriginFeat(character, def.featGate);
  if (def.speciesGate) return character.species === def.speciesGate;
  return false;
}

export function resourceMax(character: Character, key: string): number {
  const def = RESOURCE_DEFS[key];
  if (!def || !ownsResource(character, def)) return 0;
  return def.max(character);
}

/** Unspent (never touched this character) reads as full, same convention as spellSlotsUsed. */
export function resourceCurrent(character: Character, key: string): number {
  return character.resourceUses?.[key] ?? resourceMax(character, key);
}

/** Spends one use of `key` if available. Returns the next resourceUses map, or undefined if the pool is empty. */
export function trySpendResource(
  character: Character,
  key: string,
): Record<string, number> | undefined {
  const current = resourceCurrent(character, key);
  if (current <= 0) return undefined;
  return { ...(character.resourceUses ?? {}), [key]: current - 1 };
}

/** Spends a chosen amount from an HP-style pool (Lay on Hands) rather than a fixed single use. */
export function trySpendResourceAmount(
  character: Character,
  key: string,
  amount: number,
): Record<string, number> | undefined {
  const current = resourceCurrent(character, key);
  if (amount <= 0 || amount > current) return undefined;
  return { ...(character.resourceUses ?? {}), [key]: current - amount };
}

/** Applies every RESOURCE_DEFS regain rule for one rest type, returning the character's next resourceUses map. */
export function applyResourceRestRegain(
  character: Character,
  restType: "short" | "long",
): Record<string, number> {
  const next: Record<string, number> = { ...(character.resourceUses ?? {}) };
  for (const def of Object.values(RESOURCE_DEFS)) {
    if (!ownsResource(character, def)) continue;
    const rule = def.regain[restType];
    const regain = typeof rule === "function" ? rule(character) : rule;
    if (regain === undefined) continue;
    const max = def.max(character);
    const current = next[def.key] ?? max;
    next[def.key] = regain === "full" ? max : Math.min(max, current + regain);
  }
  return next;
}
