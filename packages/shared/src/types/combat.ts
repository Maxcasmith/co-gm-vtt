import type { GroupColor } from "./partyGroups.ts";
import type { CharacterStats, AbilityKey, Sense } from "./character.ts";
import type { ActiveCondition } from "./conditions.ts";
import type { CoverDegree } from "./cover.ts";
import type { Manoeuvre } from "./tactics.ts";
import type { RoomAirKind } from "./dungeon.ts";

/** One labeled term summed into a d20 roll — "Proficiency" +2, "Bless (d4)" +3, "Blade Ward (d4)" -2. */
export interface RollModifier {
  label: string;
  value: number;
}

/** One reason a roll had Advantage (+1) or Disadvantage (-1) — "Luck Point", "Poisoned", "Target Restrained". */
export interface RollModeSource {
  label: string;
  sign: 1 | -1;
}

/**
 * Every number behind a d20 roll, itemised for display (Adventure Log tooltip, Combat Log cards).
 * Invariant: dice[keptIndex] + sum(modifiers) === total — anything a hook changed after the roll
 * lands as its own "Other effects" modifier rather than silently breaking the sum.
 */
export interface RollBreakdown {
  mode: "normal" | "advantage" | "disadvantage";
  /** Why advantage/disadvantage applied — both sides are listed when they cancelled to a normal roll. */
  modeSources: RollModeSource[];
  /** Every d20 rolled, in order — one for a flat roll, two for advantage/disadvantage. */
  dice: number[];
  keptIndex: number;
  /** A Lucky reroll replaced this die — shown faded before the kept one. */
  rerolledFrom?: number | undefined;
  /** What caused that reroll, when it's a named trait (Halfling Luck). */
  rerolledBy?: string | undefined;
  modifiers: RollModifier[];
  total: number;
}

export interface RollResult {
  characterName: string;
  rollType: "check" | "save";
  stat: string;
  d20: number;
  modifier: number;
  total: number;
  description: string;
  breakdown: RollBreakdown;
  /** Same split tagging as ChatPayload — set only while the party is split. */
  splitId?: string;
  trackIds?: GroupColor[];
}

export interface CheckRequest {
  player: string;
  skill: string;
  type: "check" | "save";
  /** The base DCs the DM set for it, ascending — difficulty words in the tag (`[[REQUEST_CHECK:Name|Skill|easy,hard]]`, DC_TIERS in api inferDifficulty.ts) — several when a result can reach several things. Never shown to players. */
  dcs?: number[];
}

// D&D 5e monster type categories — lets spell effects (e.g. Divine Smite vs Fiend/Undead)
// condition on what they're hitting. Optional on EnemyStatBlock: not backfilled onto old
// saved encounters/nemeses, but every new-creature creation site should set it.
export const CREATURE_TYPES = [
  "Aberration", "Beast", "Celestial", "Construct", "Dragon", "Elemental",
  "Fey", "Fiend", "Giant", "Humanoid", "Monstrosity", "Ooze", "Plant", "Undead",
] as const;
export type CreatureType = (typeof CREATURE_TYPES)[number];

// Unrecognized/missing falls back to Humanoid — the one type no spell hook singles out, so a
// misclassified creature loses no rules interaction it should have had.
export function normalizeCreatureType(t: unknown): CreatureType {
  return CREATURE_TYPES.includes(t as CreatureType) ? (t as CreatureType) : "Humanoid";
}

// Printed D&D size — the creature catalogue's second layer (type -> size -> template, see
// api/dungeon/creatureCatalogue.ts). Chosen over body shape/rank axes because it's a fact printed on
// every stat block rather than a judgement call, and it's what actually decides whether two creatures
// can share a portrait (a Large undead troll can't wear a Medium zombie's art).
export const CREATURE_SIZES = ["Tiny", "Small", "Medium", "Large", "Huge", "Gargantuan"] as const;
export type CreatureSize = (typeof CREATURE_SIZES)[number];

// Case-insensitive ("medium" from a model is fine); anything else defaults to Medium, the size of
// the overwhelming majority of generated enemies.
export function normalizeCreatureSize(s: unknown): CreatureSize {
  const lower = typeof s === "string" ? s.trim().toLowerCase() : "";
  return CREATURE_SIZES.find(size => size.toLowerCase() === lower) ?? "Medium";
}

/** Cells a side its space takes on the battle map (5 ft each): Tiny to Medium 1, Large 2x2, Huge 3x3, Gargantuan 4x4. */
export const SIZE_CELLS: Record<CreatureSize, number> = { Tiny: 1, Small: 1, Medium: 1, Large: 2, Huge: 3, Gargantuan: 4 };

/** The biggest a dungeon's own creatures come — Huge and Gargantuan are built in but kept for later (Max, 2026-10-21). */
export const DUNGEON_MAX_SIZE: CreatureSize = "Large";

/** The sizes a dungeon's generated creatures may be. */
export const DUNGEON_SIZES = CREATURE_SIZES.slice(0, CREATURE_SIZES.indexOf(DUNGEON_MAX_SIZE) + 1);

/** A size held to at most `max`. */
export function capSize(size: CreatureSize, max: CreatureSize): CreatureSize {
  return CREATURE_SIZES.indexOf(size) > CREATURE_SIZES.indexOf(max) ? max : size;
}

/** Every cell a creature at `at` (its top-left cell) covers. */
export function footprint(at: { gx: number; gy: number }, size: CreatureSize | undefined): { gx: number; gy: number }[] {
  const n = SIZE_CELLS[size ?? "Medium"];
  return Array.from({ length: n * n }, (_, i) => ({ gx: at.gx + (i % n), gy: at.gy + Math.floor(i / n) }));
}

/** Whether a cell is one of a creature's. */
export function covers(at: { gx: number; gy: number }, size: CreatureSize | undefined, cell: { gx: number; gy: number }): boolean {
  const n = SIZE_CELLS[size ?? "Medium"];
  return cell.gx >= at.gx && cell.gx < at.gx + n && cell.gy >= at.gy && cell.gy < at.gy + n;
}

/**
 * Feet between two creatures the way the table counts it: from the nearest cell of one to the nearest cell of the other,
 * 5 ft a cell, diagonals the same (Chebyshev). Two adjacent creatures are 5 ft apart whatever their size; 0 if they overlap.
 */
export function gapFt(a: { gx: number; gy: number }, aSize: CreatureSize | undefined, b: { gx: number; gy: number }, bSize: CreatureSize | undefined): number {
  const an = SIZE_CELLS[aSize ?? "Medium"], bn = SIZE_CELLS[bSize ?? "Medium"];
  const dx = Math.max(0, a.gx - (b.gx + bn - 1), b.gx - (a.gx + an - 1));
  const dy = Math.max(0, a.gy - (b.gy + bn - 1), b.gy - (a.gy + an - 1));
  return Math.max(dx, dy) * 5;
}

/**
 * Feet between two creatures up and down (Max, 2026-11-11: height counts as a third grid axis). Each stands in a column of
 * 5-ft cells from its elevation, as tall as it is wide (Medium 5 ft, Large 10 ft): gap counted the same way as gapFt. A
 * creature next to a flyer 5 ft up is 5 ft from it; 10 ft up, 10 ft.
 */
export function heightGapFt(aElevFt: number, aSize: CreatureSize | undefined, bElevFt: number, bSize: CreatureSize | undefined): number {
  const a = Math.floor(Math.max(0, aElevFt) / 5), b = Math.floor(Math.max(0, bElevFt) / 5);
  const an = SIZE_CELLS[aSize ?? "Medium"], bn = SIZE_CELLS[bSize ?? "Medium"];
  return Math.max(0, a - (b + bn - 1), b - (a + an - 1)) * 5;
}

/** Feet between two creatures on the grid and in height — the farther of the two (gapFt, heightGapFt). */
export function gap3dFt(a: { gx: number; gy: number }, aSize: CreatureSize | undefined, aElevFt: number, b: { gx: number; gy: number }, bSize: CreatureSize | undefined, bElevFt: number): number {
  return Math.max(gapFt(a, aSize, b, bSize), heightGapFt(aElevFt, aSize, bElevFt, bSize));
}

// Combat-role templates (Infantry/Brute/etc) — drive the tactical AI's decision layer
// (packages/api/src/combat/ai/) instead of every enemy running the same nearest-target/
// random-attack loop. Optional: old saved encounters/nemeses predate this and fall back
// to plain melee-only behavior, same convention as creatureType above.
export const ENEMY_ROLES = [
  "Infantry", "Brute", "Cavalry", "Artillery", "Conjurer", "Commander", "Healer", "Ranged",
  // Not a fighter (a captive, a bystander): disengages and runs from anything within 10ft — roleTemplates.json.
  "Civilian",
  // A dungeon's climactic threat — given by the engine to a concept marked isBoss, never picked by a model.
  "Boss",
] as const;
export type EnemyRole = (typeof ENEMY_ROLES)[number];
/** The roles a generator may choose — every role but Boss (see dungeon/creatureResolve.ts instance()). */
export const PICKABLE_ROLES = ENEMY_ROLES.filter((r): r is Exclude<EnemyRole, "Boss"> => r !== "Boss");

/**
 * A creature as conceived before it has numbers: who it is, what it looks like, its type, size and a
 * target CR. dungeon/creatureResolve.ts turns it into a stat block — reusing a catalogue template from
 * its type/size slot (renamed, tweaked) or commissioning a new one.
 */
export interface CreatureConcept {
  id: string;
  /** Display name for this instance — "Mechanic Zombie" keeps its name even on the zombie template. */
  name: string;
  creatureType: CreatureType;
  size: CreatureSize;
  targetCr: number;
  appearance: string;
  role?: EnemyRole;
  isBoss?: boolean;
  /** Brought in by an escape stage to be run from — its CR ignores party scaling (manifest.ts). */
  outmatched?: boolean;
}

/** Admin Test Battle: the gold a character is built with — spent in the creation shop, the rest stays on the character. */
export const TEST_BATTLE_GOLD = 9_999_999;

/** Admin Test Battle: one hostile side — how many of each role it fields. */
export interface TestBattleTeam { id: string; counts: Partial<Record<EnemyRole, number>> }

// Non-melee action a creature's tactical AI can pick instead of a plain attacks[] swing.
// Field shapes match the existing hook constructors that execute them directly
// (RollModifierHook's dieSize/sign, AcModifierHook's value) rather than an abstract
// "magnitude" — see stateEngine/hooks/RollModifierHook.ts and AcModifierHook.ts.
//
// `recharge` is the printed "Recharge X–6": once used, the action is spent until a d6 at the start of one of the
// creature's turns rolls X or higher (Creature.rechargeActions). Absent = usable every turn.
export type EnemyAction =
  | { id: string; kind: "aoe"; name: string; range: number; radius: number; damage: string; damageType?: string; saveAbility?: AbilityKey; saveDC?: number; recharge?: number }
  | { id: string; kind: "heal"; name: string; range: number; healFormula: string; recharge?: number }
  | { id: string; kind: "buff"; name: string; range: number; durationRounds: number; rollBonusDie?: number; acBonus?: number; recharge?: number }
  | { id: string; kind: "debuff"; name: string; range: number; durationRounds: number; saveAbility?: AbilityKey; saveDC?: number; rollPenaltyDie?: number; acPenalty?: number; recharge?: number }
  | { id: string; kind: "summon"; name: string; templateRole: EnemyRole; count: number; triggerRoundsUnchallenged: number };

/** Damage of another type an attack deals on the same hit, beside its own (a burning blade's "1d8" Fire). */
export interface ExtraDamage { damage: string; damageType: string }

/** A move a Hunter's Echo can learn (rules/enemySkill.ts): one of a creature's attacks[], or an actions[]
 * entry other than a summon. */
export type EnemyMove =
  | { kind: "attack"; name: string; bonus: number; damage: string; damageType?: string; extra?: ExtraDamage[]; range?: number }
  | Exclude<EnemyAction, { kind: "summon" }>;

/** A learned Hunter's Echo, kept on the character (`enemySkills`) until replaced. */
export interface EnemySkill {
  /** enemyMoveId of the move — one per name per creature kind. */
  id: string;
  name: string;
  /** The creature it was learned from ("Ogre"). */
  from: string;
  cr: number;
  move: EnemyMove;
}

/** A creature attack's damage type: its own, else read off the attack's name (Slam → Bludgeoning).
 * Without one no resistance ever matches — Rage, a skeleton's, anything.
 * ponytail: keyword guess, undefined for a name it can't place ("Grasp of Rot"); the creature prompts
 * ask for damageType so new blocks don't need it. */
export function attackDamageType(atk: { name: string; damageType?: string | undefined }): string | undefined {
  if (atk.damageType) return atk.damageType;
  const n = atk.name.toLowerCase();
  if (/bite|fang|spear|dagger|knife|arrow|bolt|pierc|stab|sting|gore|horn|tusk|pike|rapier|trident|javelin|dart|needle|spike|impale|lance|bayonet|shiv/.test(n)) return 'Piercing';
  if (/claw|talon|slash|sword|axe|scimitar|blade|rake|rend|cleave|scythe|sickle|glaive|halberd|machete|cut|scratch|tear/.test(n)) return 'Slashing';
  if (/slam|fist|punch|club|mace|hammer|maul|staff|tail|kick|headbutt|stomp|bash|flail|rock|crush|unarmed|pummel|shove|morningstar|bat\b|pipe|crowbar|tentacle|tackle|ram\b/.test(n)) return 'Bludgeoning';
  return undefined;
}

/** A creature's will in a fight, each 0-1. bargaining 0 = it can't be reasoned with (mindless, a thrall). */
export interface Temperament {
  /** Will it deal at all. */
  bargaining: number;
  /** Stands its ground against threats and losses; low = flees. */
  bravery: number;
  /** Devotion to its master or cause; a thrall is 1. */
  faith: number;
  /** Swayed by payment and loot. */
  greed: number;
  /** Takes threats and insults badly. */
  pride: number;
  /** Sees through lies. */
  suspicion: number;
}

const TEMPERAMENT_TRAITS: (keyof Temperament)[] = ["bargaining", "bravery", "faith", "greed", "pride", "suspicion"];

/** A generator's temperament, each trait clamped to 0-1 — undefined unless every trait is a number. */
export function cleanTemperament(raw: unknown): Temperament | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Partial<Temperament> = {};
  for (const k of TEMPERAMENT_TRAITS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.min(1, Math.max(0, v));
  }
  return Object.keys(out).length === TEMPERAMENT_TRAITS.length ? (out as Temperament) : undefined;
}

// Body parts (api/combat/bodyParts.ts; the kind table PART_KIND_RULES below, shared so the Info screen reads it): every creature can be struck in a named part through a targeted attack.
// A part's HP, AC modifier and what breaking it does all come from its kind — never written per creature —
// so a model only ever names parts and says which abilities they carry.
export const BODY_PLANS = ["biped", "quadruped", "winged", "serpent", "amorphous"] as const;
export type BodyPlan = (typeof BODY_PLANS)[number];
export const BODY_PART_KINDS = ["head", "arm", "leg", "wing", "tail", "appendage"] as const;
export type BodyPartKind = (typeof BODY_PART_KINDS)[number];
export interface PartKindRules {
  /** Share of the creature"s max HP the part has. */
  hpShare: number;
  /** Added to AC for an attack aimed at it — a small fast target is harder to hit. */
  acMod: number;
  /** Whole-creature AC change once broken (a crippled creature is easier to hit everywhere). */
  acOnBreak: number;
  /** Speed multiplier once broken; absent = speed untouched. */
  speedOnBreak?: number;
  /** Disadvantage once broken: "attacks" on every attack roll, "weapon" on weapon attacks only. */
  disadvantageOnBreak?: "attacks" | "weapon";
}

export const PART_KIND_RULES: Record<BodyPartKind, PartKindRules> = {
  head:      { hpShare: 0.25, acMod: 5, acOnBreak: -2, disadvantageOnBreak: "attacks" },
  arm:       { hpShare: 0.25, acMod: 2, acOnBreak: -1, disadvantageOnBreak: "weapon" },
  leg:       { hpShare: 0.3,  acMod: 1, acOnBreak: -1, speedOnBreak: 0.5 },
  wing:      { hpShare: 0.25, acMod: 2, acOnBreak: -1, speedOnBreak: 0.5 },
  tail:      { hpShare: 0.2,  acMod: 2, acOnBreak: -1 },
  appendage: { hpShare: 0.15, acMod: 3, acOnBreak: 0 },
};

/** One part a boss's stat block adds to its anatomy, or overrides by name ("right arm"). */
export interface BodyPartSpec {
  name: string;
  kind: BodyPartKind;
  /** attacks[] / actions[] names this part carries: breaking it takes them away. */
  holds?: string[];
}

const ANATOMY: Record<BodyPlan, BodyPartSpec[]> = {
  biped: [
    { name: 'head', kind: 'head' },
    { name: 'left arm', kind: 'arm' }, { name: 'right arm', kind: 'arm' },
    { name: 'left leg', kind: 'leg' }, { name: 'right leg', kind: 'leg' },
  ],
  quadruped: [
    { name: 'head', kind: 'head' },
    { name: 'left front leg', kind: 'leg' }, { name: 'right front leg', kind: 'leg' },
    { name: 'left back leg', kind: 'leg' }, { name: 'right back leg', kind: 'leg' },
    { name: 'tail', kind: 'tail' },
  ],
  winged: [
    { name: 'head', kind: 'head' },
    { name: 'left wing', kind: 'wing' }, { name: 'right wing', kind: 'wing' },
    { name: 'left leg', kind: 'leg' }, { name: 'right leg', kind: 'leg' },
    { name: 'tail', kind: 'tail' },
  ],
  serpent: [{ name: 'head', kind: 'head' }, { name: 'tail', kind: 'tail' }],
  amorphous: [],
};

const PLAN_BY_TYPE: Record<CreatureType, BodyPlan> = {
  Humanoid: 'biped', Giant: 'biped', Fiend: 'biped', Celestial: 'biped', Fey: 'biped', Undead: 'biped', Construct: 'biped',
  Beast: 'quadruped', Monstrosity: 'quadruped',
  Dragon: 'winged',
  Ooze: 'amorphous', Elemental: 'amorphous', Plant: 'amorphous', Aberration: 'amorphous',
};

/** The parts a body plan already has — what a creature's own `parts` add to or replace. */
export function anatomyOf(plan: BodyPlan): BodyPartSpec[] {
  return ANATOMY[plan];
}

/** Its own plan, else a guess from its type (a stat block written before body plans existed). */
export function bodyPlanFor(block: Pick<EnemyStatBlock, 'bodyPlan' | 'creatureType'>): BodyPlan {
  return block.bodyPlan ?? PLAN_BY_TYPE[block.creatureType ?? 'Humanoid'];
}

/** The anatomy for its plan with its own parts laid over it: same name replaces, a new name is added. */
export function partSpecsFor(block: Pick<EnemyStatBlock, 'bodyPlan' | 'creatureType' | 'parts'>): BodyPartSpec[] {
  const specs = [...ANATOMY[bodyPlanFor(block)]];
  for (const own of block.parts ?? []) {
    if (!BODY_PART_KINDS.includes(own.kind)) continue;
    const at = specs.findIndex(s => s.name.toLowerCase() === own.name.toLowerCase());
    if (at >= 0) specs[at] = own; else specs.push(own);
  }
  return specs;
}

/**
 * A boss's telegraphed set piece (api/combat/battlefield.ts): announced at the end of its turn over fixed cells drawn
 * on the map, it lands at the start of its next turn on whoever is still standing in them — unless the boss is stopped
 * first. Its cooldown is the engine's, worked out from how hard it hits and how hard it is to avoid.
 */
export interface BattlefieldAction {
  name: string;
  /** Read aloud when it is readied — what the party sees coming, never the mechanics. */
  telegraph: string;
  /** Other tellings of the same tell, taken in turn so it never reads the same twice in a fight (written with the boss). */
  telegraphs?: string[];
  shape: "cone" | "line" | "sphere" | "emanation";
  /** Cone/line length, sphere/emanation radius, in feet. */
  sizeFt: number;
  damage: string;
  damageType: string;
  save: AbilityKey;
  dc: number;
  /** A made save halves the damage (otherwise it negates it). */
  halfOnSave: boolean;
  /** Laid on whoever fails, for a round. */
  condition?: "Prone" | "Frightened" | "Restrained" | "Blinded" | "Poisoned";
  /** Feet it may move into position first, provoking no Opportunity Attacks (the dragon takes to the air). */
  moveFt?: number;
}

/**
 * A boss's turn in the fight — "phase 2" (api/combat/setback.ts). Crossing an HP threshold, it says its line and the
 * fight changes for good, from a closed set of effects the engine runs: ground that hurts the party at the start of
 * each of their turns, reinforcements, more attacks with its next set piece readied now, or tougher hide.
 */
/** When a setback command acts: once as the fight turns, or every time its trigger fires. */
/** The thirteen damage types (2024 PHB). */
export const DAMAGE_TYPES = ["Acid", "Bludgeoning", "Cold", "Fire", "Force", "Lightning", "Necrotic", "Piercing", "Poison", "Psychic", "Radiant", "Slashing", "Thunder"];

export const SETBACK_WHENS = ["now", "on_hit", "on_hit_taken", "start_of_turn", "party_turn"] as const;
export type SetbackWhen = (typeof SETBACK_WHENS)[number];
/** What a hero's save can leave them with — the set pieces' conditions, and "slowed" (half speed). */
export const SETBACK_CONDITIONS = ["prone", "restrained", "blinded", "poisoned", "frightened", "slowed", "wet"] as const;
export type SetbackCondition = (typeof SETBACK_CONDITIONS)[number];
/** What a setback can do to its room's light — how bright each is lives in api/combat/setbackCommands.ts. */
export const SETBACK_LIGHTS = ["dark", "dim", "bright"] as const;
export type SetbackLight = (typeof SETBACK_LIGHTS)[number];
/**
 * What a command does. Numbers are never stored: the engine sizes heal, temp HP and damage from the boss's CR when it
 * fires (api/combat/setbackCommands.ts), so a model only says WHAT happens. Any boss effect may sit on any trigger.
 */
export interface SetbackEffectSpec {
  /** One more attack a turn. */
  multiattack?: true;
  armor?: true;
  resist?: string[];
  faster?: true;
  /** Its attacks have Advantage. */
  advantage?: true;
  /** Its weapons count as silvered and magical (Cursed Blood's werewolf: no resistance, no healing after the hit). */
  silvered?: true;
  heal?: true;
  tmpHp?: true;
  /** Its hits deal extra damage of this type. */
  bonusDamage?: string;
  /** Whoever hits it takes damage of this type. */
  retaliate?: string;
  /** Heroes save or take damage of `damageType` (if any) and/or are left `condition`. */
  save?: { ability: AbilityKey; damageType?: string; condition?: SetbackCondition };
  /** Creatures of this kind join the fight — how many is the CR's. */
  spawn?: EnemyRole;
  /** One more legendary action point a round (api/combat/legendary.ts), for the rest of the fight. */
  legendary?: true;
  /** The boss's room: its light ("dark" also puts out what burns or glows in it), a `#rrggbb` tint, its air. */
  light?: SetbackLight;
  tint?: string;
  air?: { kind: RoomAirKind; color?: string };
  /** No spell can be cast within 10 ft of it, into or out of that space (an Antimagic Field round it). */
  antimagic?: true;
}
export interface SetbackCommand {
  when: SetbackWhen;
  effect: SetbackEffectSpec;
  /** Rounds it lasts (a trigger stops firing after them); absent = the rest of the fight. */
  rounds?: number;
}
export interface Setback {
  /** Its own name ("Blood-Feast Surge"). */
  name: string;
  /** What it says or does as the fight turns — read aloud, cinematic, no mechanics. */
  line: string;
  /** What changes in the fight, in plain words — the concept its commands were built from. */
  idea: string;
  commands: SetbackCommand[];
  /** The share of its HP (0-1) it fires at, set by a co-GM game's GM (docs/CO-GM.md, chunk 2c). Unset: its place in an
   * even split (api combat/setback.ts setbackThresholds). */
  atHp?: number;
}

/** A party as the boss budget reads it (api/dungeon/bossBudget.ts measureParty): from their sheets, counting only what
 * combat runs today. */
export interface PartyMeasure {
  size: number;
  /** Their HP together, and the average hero's. */
  hp: number;
  heroHp: number;
  /** Averages across the party. */
  ac: number;
  hit: number;
  save: number;
  /** Damage a round together if every attack hit. */
  dpr: number;
  /** Share of that damage by type (Slashing 0.6, Fire 0.4) — what a resistance or vulnerability is worth against them. */
  damageTypes: Record<string, number>;
  /** What the average hero's worn wards cut off one blow, by lowercase damage type (fire 2.5) — a boss's dice of that type
   * are fitted that much higher (api dungeon/bossKit.ts). Unset on builds saved before wards. */
  wards?: Record<string, number>;
}

/** A boss's point-buy: its pool, what its weakness gave back, and how many of each brick it bought. */
export interface BossBuild {
  /** Its attacks are a GM's, written by hand: a refit never touches them (docs/CO-GM.md, Encounter Design). */
  written?: true;
  pool: number;
  refund: number;
  bought: Record<string, number>;
  party: PartyMeasure;
  /** What it has written but doesn't use for this party (api/dungeon/bossKit.ts refitBoss): a later party worth more
   * gets them back without a new call. Each list continues the boss's own, in order. */
  spare?: BossSpare;
  /** The purchase (`bought`) its pieces were last written for — a milestone writes each purchase's once, so a piece the
   * model can't write isn't asked for again on every step. */
  filled?: Record<string, number>;
}

export interface BossSpare {
  actions?: EnemyAction[];
  battlefieldActions?: BattlefieldAction[];
  lairActions?: BattlefieldAction[];
  setbacks?: Setback[];
  movesets?: Moveset[];
  damageResistances?: string[];
}

/**
 * What a boss leaves its killer (api/combat/finishHim.ts awardBossLoot): a weapon of its own, with a story. The magic
 * bonus is the engine's, from the boss's CR; `extras` are its other powers, narrative until a loot builder runs them.
 */
export interface BossLoot {
  /** Its own name ("Tithe-Drinker"). */
  name: string;
  /** What kind of weapon it is ("Rapier") — the base its stats are. */
  base: string;
  damage: string;
  damageType: string;
  /** Feet: 5 (10 with reach) for melee, the normal range for a ranged one. */
  range: number;
  properties: string[];
  description: string;
  extras: string[];
  /** Read aloud when it's found, after the fight is won. */
  found: string;
}

/**
 * A boss's mechanical weakness, for the party to learn of and exploit (api/dungeon/bossKit.ts writes it, clues to it go
 * in the dungeon's rooms and its story): extra damage of one type, a condition it can't shake, or a part that breaks
 * easily. `lore` is the plain truth of it, for the story pass to hand to whoever knows.
 */
export type BossWeakness = { lore: string } & (
  | { kind: "vulnerability"; damageType: string }
  | { kind: "condition"; condition: "Frightened" | "Blinded" | "Prone" | "Restrained" | "Charmed" | "Poisoned" }
  | { kind: "part"; part: string }
);

/**
 * What a boss adds in one phase of the fight (api/combat/setback.ts): one or two roles whose tactics join its own — never
 * their moves, its base role still decides where it stands — and new actions beside its old ones. Each setback adds the
 * next; how much harder it hits each phase is the engine's.
 */
export interface Moveset {
  roles: EnemyRole[];
  actions: EnemyAction[];
}

export interface EnemyStatBlock {
  id: string;
  name: string;
  cr: number;
  hp: number;
  ac: number;
  speed: number;
  stats: CharacterStats;
  /** damageType is optional — most generated blocks predate it; see attackDamageType for the fallback. */
  attacks: { name: string; bonus: number; damage: string; damageType?: string;
    /** More damage on the same hit, each of its own type; absent = one type. Read them all with attackDamages (rules/attackDamage.ts). */ extra?: ExtraDamage[];
    /** Feet. Omitted = melee (5ft); a bow or thrown weapon sets its real range. */ range?: number;
    /** Hidden: a silvered weapon (Cursed Blood's werewolf can't heal after its hit). */ silvered?: boolean;
    /** Hidden: a magic weapon — no werewolf resistance against it. */ magic?: boolean }[];
  /** An attack it never makes on its own turn — only when its owner forgoes one of theirs (Pact of the Chain familiar), spending its Reaction. The AI never sees it. */
  reactionAttack?: { name: string; bonus: number; damage: string; damageType?: string };
  /** Summoned by Find Familiar — a caster has at most one, so a new summon replaces the one tagged here. */
  familiar?: true;
  /** The spell that conjured this ally (Find Familiar, Unseen Servant): it is gone when that spell ends — at `expiresAtSecs`, or when the spell's own rule says (0 Hit Points, too far from its caster). Absent on an ordinary recruited ally. */
  summonedBy?: string;
  /** A summon that disappears when its owner dies (Find Steed) - api runtime/summons.ts endSummonsOfDead. */
  endsOnOwnerDeath?: true;
  /** A summon that ends on taking any damage (Phantom Steed) - api runtime/damage.ts applyDamageToCreature. */
  endsOnDamage?: true;
  /** Gone at its owner's next Long Rest (Druid Wild Companion's familiar). */
  endsOnLongRest?: true;
  /** World-clock second the summoning spell runs out (spellDurationSecs added to the cast time). Absent for a spell with no fixed duration. */
  expiresAtSecs?: number;
  /** Takes no turns of its own: it acts only when its owner commands it, as a Bonus Action, to move `commandMoveFt` (Unseen Servant). */
  commanded?: { moveFt: number };
  /** The spell ends if this creature is ever moved farther than this from its owner (Unseen Servant: 60 ft). */
  leashFt?: number;
  xp?: number;
  level?: number;
  creatureType?: CreatureType;
  /** Species or kind within its type ("Elf") for rules that name one (Sleep spares elves). Generated blocks rarely set it, so a species gate also matches a word of the creature's name. */
  /** The languages it speaks (shared rules/languages.ts) — unset: its type's and people's (defaultLanguages). */
  languages?: string[];
  species?: string;
  /** A person's lineage (shared faceLineages: "Drow", or a dragonborn's dragon colour), written by the dungeon builder. */
  subspecies?: string;
  /** A person's gender, written by the dungeon builder — with species, picks a friendly NPC's face (api npcFaces.ts). */
  gender?: "Male" | "Female";
  /** Senses that see past Invisible (Blindsight, Truesight) and how far; absent = none. A Darkvision entry does nothing here. */
  senses?: Sense[];
  /** Light it sheds, in feet from its centre (a fire elemental, a will-o'-wisp). Absent or 0 = none. Follows its token — see shared lights.ts emitters(). */
  emission?: number;
  /** Its printed size — the space it takes on the map (SIZE_CELLS) and the scale the DM tells it at. Always set; an old save without one loads as Medium (Creature.from). */
  size: CreatureSize;
  /** "<type>/<size>/<slug>" of the creature-catalogue template this block was built from (see
   * api/dungeon/creatureCatalogue.ts) — the instance keeps its own display name and tweaked numbers,
   * but shares the template's portrait. Absent for nemeses and pre-catalogue saved blocks. */
  templateKey?: string;
  isBoss?: boolean;
  /** Who it fights for, named when it was generated ("The Ashcult"): creatures with the same name share a side, and every side is hostile to every other. "party" fights alongside the players. Absent on older blocks — the Combat Sides classifier decides those as they join. */
  side?: string;
  /** How it can be talked out of a fight, each 0-1, written at generation (see api/combat/parley.ts). Absent on older blocks — parley fills defaults from type and INT. */
  temperament?: Temperament;
  /** How it meets the party, chosen by the builder (dungeon generation): "attacks" on sight — absent means this, as
   * every creature did before — or "talks": it holds and speaks first, and turns on them only when the talk gives it
   * cause (the Director's STANCE hostile, which clears this). The Pale Count talks; a mindless horror attacks. */
  meets?: "attacks" | "talks";
  /** How it feels about the party when they first meet, 0-100 (50 neutral) — seeded into its relationships.md for
   * each PC when a conversation with it starts, then moved by NPC_REL like any NPC's. */
  regard?: number;
  role?: EnemyRole;
  actions?: EnemyAction[];
  /** Multiattack: how many attacks[] swings one Attack action makes. Absent = 1. */
  multiattack?: number;
  /** Its anatomy's shape. Absent = guessed from creatureType (api/combat/bodyParts.ts bodyPlanFor). */
  bodyPlan?: BodyPlan;
  /** Boss only: parts added to its anatomy (an eye stalk) or overriding one by name, with the abilities they carry. */
  parts?: BodyPartSpec[];
  /** Boss only: its telegraphed set pieces, cycled through. A part may hold one by name. */
  battlefieldActions?: BattlefieldAction[];
  /** Boss only: its phase changes, in order — how many fire depends on its CR (api/combat/setback.ts). */
  setbacks?: Setback[];
  /** Boss only: the kinds of fighter it is (2-3 role templates) — what its setbacks are grown from. Its own role stays Boss. */
  templates?: EnemyRole[];
  /** Boss only: how it fights after each setback, in order — the first after the first setback, and so on. */
  movesets?: Moveset[];
  /** Boss only: the weapon its killer takes from it. */
  loot?: BossLoot;
  /** Boss only: what the party can learn to exploit. */
  weakness?: BossWeakness;
  /** Boss only: "concept" while only its lore, body, weakness and behaviour are written (no party yet to buy for);
   * "built" once its numbers and moves are bought (api/dungeon/bossBudget.ts) — refitted at each milestone after
   * (api/dungeon/bossBuild.ts). Absent: built the old way, in one go — treated as built. */
  kitStage?: "concept" | "built";
  /** Boss only: what it was bought with and for whom. Absent on a boss built before point-buy. */
  build?: BossBuild;
  /** Boss only: who it is, as its concept stage wrote it — what its build stage's calls are told. */
  lore?: string;
  /** Boss only: false when the dungeon it's met in isn't its home (a raider, a visitor) — fought there, it has no lair
   * actions and their points buy more of its own threat (api/dungeon/bossBuild.ts). Absent: it lairs where it's met. */
  lairsHere?: boolean;
  /** Boss only: how it fights, thinks and acts, in prose written with its concept — what its moves are made from. */
  behaviour?: string;
  /** Boss only: legendary action points a round (api/combat/legendary.ts) — spent after other creatures' turns on what it
   * already has: a move without Opportunity Attacks, one of its attacks, one of its actions. Each once between its turns. */
  legendaryActions?: number;
  /** Boss only: times a fight it can turn a failed save into a success — spent only on a save that would lay a condition. */
  legendaryResistance?: number;
  /** Boss only: what its room does at the top of each round, cycled (api/combat/legendary.ts) — set pieces of the room's
   * own things, landing at once. */
  lairActions?: BattlefieldAction[];
  /** Combat behaviour — the same Manoeuvre trees party allies use, copied from the role's template (combat/ai/roleTemplates.json) at creation and freely editable per creature. Absent on old saved blocks; Creature fills it from the role. */
  tactics?: Manoeuvre[];
  /** The player who controls this ally on the map (Find Familiar/Unseen Servant's summoner) — omitted for GM-recruited party allies, which stay GM-controlled. Same idea as "the telepathic link," simplified to full token control instead of a separate see/hear/command mechanic. */
  ownerId?: string;
  // Combat-scoped, like the rest of a creature's live state — not persisted beyond the fight
  // (Encounter.toJSON() only ever serialized stat blocks, same fidelity as HP/resources).
  conditions?: ActiveCondition[] | undefined;
  // Innate damage-type modifiers, e.g. ["Fire"] or ["Bludgeoning, Piercing, and Slashing"] as
  // printed on the stat block. Registered as endOfCombat DamageResistanceHooks at combat start
  // — same application path a spell-granted one (Absorb Elements) uses, just a longer duration.
  damageResistances?: string[];
  damageVulnerabilities?: string[];
  damageImmunities?: string[];
  /** 1-2 sentence physical description. For a catalogue-built block this is the TEMPLATE's generic appearance (what the shared portrait was drawn from), not the instance's flavour. */
  appearance?: string;
  /** A boss's name in the heat of a fight ("the Golem", or its own name without its title) — what combat lines call it;
   * `name` stays for introductions. Absent: combat uses `name`. */
  shortName?: string;
  /** Deterministic path to this creature's token portrait — the catalogue template's (per genre bucket) or, for a nemesis, one keyed by its own name. Set before the file necessarily exists; the client falls back to the plain colored-token look if it 404s. */
  portraitSrc?: string;
}

export interface TurnOrderEntry {
  id: string;
  name: string;
  initiative: number;
  initiativeRoll?: RollBreakdown | undefined;
  isPlayer: boolean;
  teamId: string;
  /** See EnemyStatBlock.ownerId. */
  ownerId?: string;
}

export interface TokenPosition {
  tokenId: string;
  gx: number;
  gy: number;
  /** Arrived without crossing the cells between (stairs, a teleport): clients snap the token instead of walking it there. */
  teleport?: boolean;
}

/** One extra type of damage in a hit, rolled. */
export interface ExtraDamageRoll { damageType: string; formula: string; roll: number; critRolls?: number[] | undefined }

export interface AttackResult {
  /** Cover the target had against this attack (already in `ac`). Omitted = none. */
  cover?: CoverDegree | undefined;
  attackerName: string;
  /** The attacker's token id when it's a creature (tokens are keyed by id, not name) — omitted for players, whose token is their name. */
  attackerId?: string | undefined;
  targetName: string;
  targetId: string;
  /** The body part a targeted attack aimed at ("right arm") — absent = the body. */
  targetPart?: string | undefined;
  /** The part this very hit broke — its flavour line tells the break, not a plain hit. */
  partBroken?: string | undefined;
  weaponName: string;
  isMelee: boolean;
  d20: number;
  breakdown: RollBreakdown;
  attackBonus: number;
  statName: string;
  total: number;
  ac: number;
  hit: boolean;
  isCrit: boolean;
  damage?: number | undefined;
  /** Raw weapon/attack-die roll only, excluding damageStatBonus and any bonusDamage — the first line of the log's damage breakdown. */
  damageRoll?: number | undefined;
  damageType?: string | undefined;
  damageFormula?: string | undefined;
  /** The hit's other types of damage as rolled (a creature attack's `extra`) — `damageRoll` is its own type's alone. */
  extraDamage?: ExtraDamageRoll[] | undefined;
  /** What landed of each type, after resistances, when the hit had more than one — `damage` is their sum. */
  dealt?: { damageType?: string | undefined; amount: number }[] | undefined;
  remainingHp?: number | undefined;
  targetDead: boolean;
  /**
   * The ability modifier actually folded into `damage` on top of damageRoll — NOT the same
   * thing as the ability line in `breakdown`, which is the attack roll's to-hit bonus (for a
   * player weapon attack these happen to be the same ability mod, but a monster's flat to-hit
   * bonus is unrelated to its damage, which is already fully baked into damageFormula/damageRoll —
   * so this stays undefined for monster and creature-reactor opportunity attacks rather than
   * reusing the to-hit bonus and fabricating a damage line that doesn't actually exist).
   */
  damageStatBonus?: number | undefined;
  // Present when a pending on-hit spell buff (e.g. Divine Smite) triggered on this attack.
  bonusSpellName?: string | undefined;
  bonusDamage?: number | undefined;
  bonusDamageType?: string | undefined;
  /** A crit's two passes of the damage dice (flat bonus excluded) — damageRoll is their sum plus any flat part. */
  critRolls?: number[] | undefined;
  /** See DamageContext.resistances — `damage` is already the amount after them. */
  resistances?: { label: string; before: number; after: number }[] | undefined;
}

export interface CombatVictory {
  xpPerPlayer: number;
  totalXp: number;
  kills: string[];
}

export interface SpellAttackResult {
  /** Cover the target had against this attack (already in `ac`). Omitted = none. */
  cover?: CoverDegree | undefined;
  attackerName: string;
  targetName: string;
  targetId: string;
  /** As AttackResult.targetPart. */
  targetPart?: string | undefined;
  /** As AttackResult.partBroken. */
  partBroken?: string | undefined;
  spellName: string;
  d20: number;
  /** Absent for a free redirect (Witch Bolt) — no attack roll was made. */
  breakdown?: RollBreakdown | undefined;
  attackBonus: number;
  statName: string;
  total: number;
  ac: number;
  hit: boolean;
  isCrit: boolean;
  damage?: number | undefined;
  damageRoll?: number | undefined;
  damageType?: string | undefined;
  damageFormula?: string | undefined;
  remainingHp?: number | undefined;
  targetDead: boolean;
  // Present when a pending on-hit hook (Hex's necrotic curse damage, ...) triggered on this
  // attack — same shape as AttackResult's equivalent fields, above.
  bonusSpellName?: string | undefined;
  bonusDamage?: number | undefined;
  bonusDamageType?: string | undefined;
  /** A crit's two passes of the damage dice (flat bonus excluded) — damageRoll is their sum plus any flat part. */
  critRolls?: number[] | undefined;
  /** See DamageContext.resistances — `damage` is already the amount after them. */
  resistances?: { label: string; before: number; after: number }[] | undefined;
}

export interface SpellSaveOutcome {
  targetId: string;
  targetName: string;
  isPC: boolean;
  roll: number;
  /** Absent only when the target had no stats to roll with (auto-success). */
  breakdown?: RollBreakdown | undefined;
  total: number;
  dc: number;
  saved: boolean;
  damage?: number | undefined;
  damageType?: string | undefined;
  /** See DamageContext.resistances — `damage` is already the amount after them. */
  resistances?: { label: string; before: number; after: number }[] | undefined;
  conditionsApplied?: string[] | undefined;
  remainingHp?: number | undefined;
  targetDead: boolean;
}

export interface SpellSaveResult {
  casterName: string;
  spellName: string;
  dc: number;
  saveAbility: AbilityKey;
  slotLevel: number;
  outcomes: SpellSaveOutcome[];
}
