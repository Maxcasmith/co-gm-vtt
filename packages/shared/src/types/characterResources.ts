import type { Weapon } from "./items.ts";
import { hasFeature } from "../rules/features.ts";
import { bard } from "../rules/classes/bard.ts";
import { draconicDamageType, statMod } from './characterTraits.ts';
import { type AbilityKey, type Character, characterClasses, classLevel, hasSpellSlots, FEAT_SPELL_GRANTS, hasOriginFeat } from './character.ts';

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
  /** Class or subclass feature that grants the pool (Open Hand's Wholeness of Body) — read through hasFeature, so any subclass listing it gets the pool. Replaces the `class` + `minLevel` gate when set; `class` stays for labelling and free-cast lookup. */
  feature?: string;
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

/** The Bard table's Bardic Die column (d6, d8 at 5, d10 at 10, d12 at 15) as a size — Bardic Inspiration and Cutting Words. */
export const bardicDie = (bardLevel: number): number =>
  parseInt(String(bard.columns!.find(c => c.label === "Bardic Die")!.values[Math.max(1, bardLevel) - 1]).slice(1));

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
  // 2024 PHB Druid 20 Archdruid — Nature Magician: Wild Shape uses into one spell slot, once per Long Rest.
  natureMagician: {
    key: "natureMagician",
    label: "Nature Magician",
    class: "Druid",
    feature: "Archdruid",
    max: () => 1,
    regain: { long: "full" },
  },
  // 2024 PHB Wizard 20 Signature Spells: each of the two picks once at level 3 without a slot, back on a Short or Long Rest
  // (featureChoices "Signature Spells", in pick order — freeCastKeyForSpell).
  ...Object.fromEntries([1, 2].map(n => [`signatureSpell${n}`, {
    key: `signatureSpell${n}`,
    label: `Signature Spell ${n}`,
    feature: "Signature Spells",
    max: () => 1,
    regain: { short: "full" as const, long: "full" as const },
  }])),
  // 2024 PHB Epic Boon of Recovery: Last Stand (once a Long Rest) and Recover Vitality's ten d10s.
  lastStand: {
    key: "lastStand",
    label: "Last Stand",
    feature: "Boon of Recovery",
    max: () => 1,
    regain: { long: "full" },
  },
  recoverVitality: {
    key: "recoverVitality",
    label: "Recover Vitality",
    feature: "Boon of Recovery",
    max: () => 10,
    regain: { long: "full" },
  },
  // 2024 PHB Draconic Sorcery 18 Dragon Companion: Summon Dragon once without a slot, back on a Long Rest (freeCastKeyForSpell).
  dragonCompanion: {
    key: "dragonCompanion",
    label: "Dragon Companion",
    class: "Sorcerer",
    feature: "Dragon Companion",
    max: () => 1,
    regain: { long: "full" },
  },
  // 2024 PHB Barbarian 15 Persistent Rage: regain every expended Rage use on rolling Initiative, once per Long Rest.
  persistentRage: {
    key: "persistentRage",
    label: "Persistent Rage",
    class: "Barbarian",
    feature: "Persistent Rage",
    max: () => 1,
    regain: { long: "full" },
  },
  intimidatingPresence: {
    key: "intimidatingPresence",
    label: "Intimidating Presence",
    class: "Barbarian",
    feature: "Intimidating Presence",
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
  // 2024 PHB Druid 5 Wild Resurgence: a Wild Shape use for a level 1 slot, once per Long Rest.
  wildResurgence: {
    key: "wildResurgence",
    label: "Wild Resurgence",
    class: "Druid",
    feature: "Wild Resurgence",
    max: () => 1,
    regain: { long: "full" },
  },
  // 2024 PHB Circle of the Land 6, Natural Recovery: two once-per-Long-Rest halves. This one is the free cast of a circle
  // spell (freeCastKeyForSpell: the "Circle of the Land" source spends it before a slot) ...
  naturalRecovery: {
    key: "naturalRecovery",
    label: "Natural Recovery",
    class: "Druid",
    feature: "Natural Recovery",
    max: () => 1,
    regain: { long: "full" },
  },
  // ... and this one the slots back on a Short Rest (restChoices.ts; applyShortRest when offline), like Arcane Recovery.
  naturalRecoverySlots: {
    key: "naturalRecoverySlots",
    label: "Natural Recovery (slots)",
    class: "Druid",
    feature: "Natural Recovery",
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
    feature: "Wholeness of Body",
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
    feature: "Holy Nimbus",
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
    feature: "Dragon Wings",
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
    feature: "Dark One's Own Luck",
    max: (c) => modUses(c, "cha"),
    regain: { long: "full" },
  },
  hurlThroughHell: {
    key: "hurlThroughHell",
    label: "Hurl Through Hell",
    class: "Warlock",
    feature: "Hurl Through Hell",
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
/** A spell source paid from a pool with another name (Wild Companion spends a Wild Shape use). */
const SOURCE_POOLS: Record<string, string> = { "Wild Companion": "wildShape", "Circle of the Land": "naturalRecovery" };

export function freeCastKeyForSpell(
  character: Character,
  spellName: string,
): string | undefined {
  const source = character.spellSources?.[spellName];
  const pool = source
    ? SOURCE_POOLS[source] ?? Object.values(RESOURCE_DEFS).find((d) => d.class && d.label === source)?.key
    : undefined;
  // Signature Spells (Wizard 20): each pick its own once-a-rest pool.
  const signature = character.featureChoices?.["Signature Spells"]?.indexOf(spellName) ?? -1;
  if (signature >= 0 && resourceCurrent(character, `signatureSpell${signature + 1}`) > 0) return `signatureSpell${signature + 1}`;
  // Dragon Companion (Draconic 18): Summon Dragon once a Long Rest without a slot.
  if (spellName === "Summon Dragon" && resourceCurrent(character, "dragonCompanion") > 0) return "dragonCompanion";
  // Divine Intervention's pick (Cleric 10) is paid from its pool, whatever source the spell has otherwise.
  if (character.divineIntervention === spellName && resourceCurrent(character, "divineIntervention") > 0) return "divineIntervention";
  return pool ?? magicInitiateKeyForSpell(character, spellName);
}

function ownsResource(character: Character, def: ResourceDef): boolean {
  if (def.feature) return hasFeature(character, def.feature);
  if (def.class) {
    const entry = characterClasses(character).find(
      (c) => c.class === def.class,
    );
    return (
      !!entry &&
      entry.level >= (def.minLevel ?? 1)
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
  const def = RESOURCE_DEFS[key];
  if (def && !ownsResource(character, def)) return 0; // a pool the sheet doesn't have (yet) — a stale count never spends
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

/** Cleric 20 Greater Divine Intervention: Long Rests left before Divine Intervention comes back after a Wish (2d4 when cast). Not a pool. */
export const GREATER_DI_LOCKOUT = "divineInterventionLockout";

/** Applies every RESOURCE_DEFS regain rule for one rest type, returning the character's next resourceUses map. */
/** Barbarian 11 Relentless Rage: how many times it's been used since the last rest (its DC is 10 + 5 each). Not a pool. */
export const RELENTLESS_RAGE_USES = "relentlessRageUses";

export function applyResourceRestRegain(
  character: Character,
  restType: "short" | "long",
): Record<string, number> {
  const next: Record<string, number> = { ...(character.resourceUses ?? {}) };
  delete next[RELENTLESS_RAGE_USES]; // a count, not a pool: any rest resets Relentless Rage's DC
  if (restType === "long") delete next.overchannelUses; // Evoker 14 Overchannel's count: a Long Rest only
  // Greater Divine Intervention's Wish: each Long Rest counts one off; until the last, Divine Intervention stays spent.
  const lockout = restType === "long" ? (next[GREATER_DI_LOCKOUT] ?? 0) - 1 : (next[GREATER_DI_LOCKOUT] ?? 0);
  if (lockout > 0) next[GREATER_DI_LOCKOUT] = lockout; else delete next[GREATER_DI_LOCKOUT];
  for (const def of Object.values(RESOURCE_DEFS)) {
    if (def.key === "divineIntervention" && lockout > 0) continue;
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
