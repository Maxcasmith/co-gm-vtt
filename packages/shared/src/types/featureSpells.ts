import type { AbilityKey } from "./character.ts";
import { classLevel, draconicDamageType, statMod, type Character } from "./character.ts";
import type { Spell } from "./spells.ts";
import { hasFeature } from "../rules/features.ts";
import { ENEMY_SKILL_SPELL_PREFIX, enemySkillSpell, enemySkillSpellName, hasEnemySkill } from "../rules/enemySkill.ts";

/**
 * A class or species feature that plays out exactly like a spell — a save, damage, a heal, an area — so it rides the
 * ordinary spell-cast pipeline as a synthetic Spell instead of a parallel one. It spends `resourceKey` instead of a
 * slot, and casts with `ability` (DC, heal and damage modifiers) whatever the character's classes. The server never
 * trusts the client's copy: it rebuilds the spell from the character, taking only `build`'s pick from what was sent.
 */
export interface FeatureSpell {
  name: string;
  /** The pool's name in a refusal ("No uses of Channel Divinity left"). */
  poolLabel: string;
  resourceKey: string;
  /** Spent instead when `resourceKey` is empty (Intimidating Presence: a Rage use). */
  altResourceKey?: string;
  ability: AbilityKey;
  owns(character: Character): boolean;
  /** The spell for this character; `sent` is the client's copy, read only for its pick (Breath Weapon's shape). */
  build(character: Character, sent?: Spell): Spell | undefined;
  /** Costs no pool use: it can be used as often as its source allows (Dragon's Breath's exhale, while the spell lasts). */
  free?: boolean;
}

const base = (name: string, source: string, range: string, text: string): Omit<Spell, "combat"> => ({
  name, source, level: 0, levelLabel: "Cantrip", castingTime: "Action", duration: "Instantaneous", school: "Evocation",
  range, components: "", classes: [], atHigherLevels: "", isRitual: false, text,
});

/** 2024 PHB Divine Spark: 1d8, one more d8 at Cleric 7, 13 and 18 — by Cleric level, not character level. */
function divineSparkDice(character: Character): string {
  const l = classLevel(character, "Cleric");
  return `${l >= 18 ? 4 : l >= 13 ? 3 : l >= 7 ? 2 : 1}d8`;
}
/** Land's Aid: 2d6, 3d6 at Druid 10, 4d6 at 14. */
function landsAidDice(character: Character): string {
  const l = classLevel(character, "Druid");
  return `${l >= 14 ? 4 : l >= 10 ? 3 : 2}d6`;
}
/** Sear Undead: d8s equal to the Wisdom modifier, at least one. */
const searUndeadDice = (character: Character) => `${Math.max(1, statMod(character.stats.wis))}d8`;
const clericChannel = (character: Character) => classLevel(character, "Cleric") >= 2;
/** Channel Divinity uses with a subclass feature behind them (Preserve Life) — feature-keyed, so any subclass listing it gets it. */
const channelFeature = (feature: string) => (character: Character) => clericChannel(character) && hasFeature(character, feature);

export const FEATURE_SPELLS: Record<string, FeatureSpell> = {
  // 2024 PHB Dragonborn. DC 8 + Con + PB; 1d10, 2d10 at 5, 3d10 at 11, 4d10 at 17 (character level).
  // ponytail: a full Action, not "replace one attack of the Attack action" — revisit if Extra Attack needs to mix them.
  "Breath Weapon": {
    name: "Breath Weapon", poolLabel: "Breath Weapon", resourceKey: "breathWeapon", ability: "con",
    owns: c => !!draconicDamageType(c),
    build: (c, sent) => {
      const damageType = draconicDamageType(c);
      if (!damageType) return undefined;
      const shape = sent?.combat?.area?.shape === "line" ? "line" : "cone";
      return {
        ...base("Breath Weapon", "Dragonborn", "Self", `Exhale ${damageType.toLowerCase()} energy in a ${shape === "cone" ? "15-foot cone" : "30-foot line"}. Dexterity save, half damage on a success.`),
        combat: {
          resolution: "save",
          save: { ability: "dex", halfOnSave: true },
          area: shape === "cone" ? { shape: "cone", size: 15, origin: "self" } : { shape: "line", size: 30, width: 5, origin: "self" },
          onHit: [{ type: "damage", damageType, scaling: { mode: "cantrip", base: "1d10", tiers: [{ atLevel: 5, value: "2d10" }, { atLevel: 11, value: "3d10" }, { atLevel: 17, value: "4d10" }] } }],
        },
      };
    },
  },
  // 2024 PHB Dragon's Breath, from the creature it was cast on: a Magic action, as often as it likes while the spell lasts. A
  // 15-foot Cone, Dex save at the caster's DC, the grant's dice of the type the caster picked, half on a success.
  "Dragon's Breath (exhale)": {
    name: "Dragon's Breath (exhale)", poolLabel: "Dragon's Breath", resourceKey: "dragonsBreath", ability: "con", free: true,
    owns: c => !!c.breathGrant,
    build: c => {
      const g = c.breathGrant;
      if (!g) return undefined;
      return {
        ...base("Dragon's Breath (exhale)", "Dragon's Breath", "Self", `Exhale ${g.damageType.toLowerCase()} in a 15-foot cone: ${g.dice}, Dexterity save (DC ${g.dc}) for half.`),
        combat: {
          resolution: "save", save: { ability: "dex", halfOnSave: true }, fixedDc: g.dc,
          area: { shape: "cone", size: 15, origin: "self" },
          onHit: [{ type: "damage", damageType: g.damageType, scaling: { mode: "spell-slot", base: g.dice, tiers: [] } }],
        },
      };
    },
  },
  // 2024 PHB Cleric 2 Channel Divinity — Divine Spark, the harming half: another creature within 30 ft, Con save,
  // Necrotic or Radiant (the caster's pick), half on a success. ponytail: no Holy Symbol check.
  "Divine Spark": {
    name: "Divine Spark", poolLabel: "Channel Divinity", resourceKey: "channelDivinityCleric", ability: "wis", owns: clericChannel,
    build: c => ({
      ...base("Divine Spark", "Cleric", "30 feet", `Channel Divinity. ${divineSparkDice(c)} + your Wisdom modifier Necrotic or Radiant damage to another creature within 30 feet; Constitution save for half.`),
      combat: {
        resolution: "save", save: { ability: "con", halfOnSave: true }, targetsMin: 1, targetsMax: 1, excludesCaster: true,
        onHit: [{ type: "damage", damageType: "Radiant", damageTypeOptions: ["Necrotic", "Radiant"], scaling: { mode: "cantrip-plus-ability-mod", base: divineSparkDice(c), tiers: [] } }],
      },
    }),
  },
  // …and the healing half: the same roll restores Hit Points to another creature within 30 ft.
  "Divine Spark: Heal": {
    name: "Divine Spark: Heal", poolLabel: "Channel Divinity", resourceKey: "channelDivinityCleric", ability: "wis", owns: clericChannel,
    build: c => ({
      ...base("Divine Spark: Heal", "Cleric", "30 feet", `Channel Divinity. Another creature within 30 feet regains ${divineSparkDice(c)} + your Wisdom modifier Hit Points.`),
      combat: { resolution: "none", targetsMin: 1, targetsMax: 1, excludesCaster: true, onHit: [{ type: "heal", scaling: { mode: "cantrip", base: divineSparkDice(c), tiers: [] } }] },
    }),
  },
  // 2024 PHB Cleric 2 Channel Divinity — Turn Undead: each Undead (of the caster's choice: hostile ones) within 30 ft
  // saves (Wis) or is Frightened and Incapacitated for 1 minute, fleeing the caster every turn; ends early on it if it
  // takes damage, or if the caster is Incapacitated. Sear Undead (Cleric 5): Wisdom modifier d8s (min 1) of Radiant to each
  // Undead that fails — rolled once for them all, and part of the Turn, so it doesn't end it.
  "Turn Undead": {
    name: "Turn Undead", poolLabel: "Channel Divinity", resourceKey: "channelDivinityCleric", ability: "wis", owns: clericChannel,
    build: c => ({
      ...base("Turn Undead", "Cleric", "Self", `Channel Divinity. Each hostile Undead within 30 feet makes a Wisdom save or is Frightened and Incapacitated for 1 minute, fleeing you. It ends on a creature that takes damage.${hasFeature(c, "Sear Undead") ? ` Sear Undead: each that fails takes ${searUndeadDice(c)} Radiant damage.` : ""}`),
      combat: {
        resolution: "save", save: { ability: "wis", halfOnSave: false }, excludesAllies: true, affectsOnly: ["Undead"],
        area: { shape: "sphere", size: 30, origin: "self" },
        ...(hasFeature(c, "Sear Undead") ? { onHit: [{ type: "damage" as const, damageType: "Radiant", scaling: { mode: "cantrip" as const, base: searUndeadDice(c), tiers: [] } }] } : {}),
        hooks: [
          { type: "recurringDamage", conditionNames: ["Frightened", "Incapacitated"], endsIfDamaged: true, endsIfCasterIncapacitated: true, duration: { until: "rounds", rounds: 10 } },
          { type: "forcedTurn", forcedMove: "awayFromCaster", everyTurn: true, duration: { until: "rounds", rounds: 10 } },
        ],
      },
    }),
  },
  // 2024 PHB Life Domain 3 — Preserve Life: Magic action, a Channel Divinity use — 5 × Cleric level Hit Points divided
  // among Bloodied creatures within 30 feet (you included), none above half its Hit Point maximum.
  "Preserve Life": {
    name: "Preserve Life", poolLabel: "Channel Divinity", resourceKey: "channelDivinityCleric", ability: "wis", owns: channelFeature("Preserve Life"),
    build: c => ({
      ...base("Preserve Life", "Life Domain", "30 feet", `Channel Divinity. Divide ${5 * classLevel(c, "Cleric")} Hit Points among Bloodied creatures within 30 feet (you can include yourself); none is restored above half its Hit Point maximum.`),
      combat: { resolution: "none", targetsMin: 1, targetsMax: 12, healPool: 5 * classLevel(c, "Cleric") },
    }),
  },
  // 2024 PHB Circle of the Land 3 — Land's Aid: Magic action, a Wild Shape use — a 10-foot-radius Sphere within 60 feet:
  // each creature of your choice in it makes a Con save, 2d6 Necrotic on a fail, half on a success; one creature of
  // your choice in it regains 2d6 Hit Points. 3d6 at Druid 10, 4d6 at 14 (both halves).
  "Land's Aid": {
    name: "Land's Aid", poolLabel: "Wild Shape", resourceKey: "wildShape", ability: "wis", owns: c => hasFeature(c, "Land's Aid"),
    build: c => {
      const dice = landsAidDice(c);
      return {
        ...base("Land's Aid", "Circle of the Land", "60 feet", `Wild Shape use. Each enemy in a 10-foot-radius Sphere makes a Constitution save: ${dice} Necrotic damage, half on a success. One ally in it regains ${dice} Hit Points.`),
        combat: {
          resolution: "save", save: { ability: "con", halfOnSave: true }, excludesAllies: true,
          area: { shape: "sphere", size: 10, origin: "point" },
          onHit: [{ type: "damage", damageType: "Necrotic", scaling: { mode: "cantrip", base: dice, tiers: [] } }],
          areaHeal: dice,
        },
      };
    },
  },
  // 2024 PHB Berserker 14 — Intimidating Presence: Bonus Action; creatures of your choice in a 30-foot Emanation make a
  // Wisdom save (DC 8 + Strength modifier + Proficiency Bonus) or are Frightened for 1 minute, repeating the save at the end
  // of each of their turns. Once per Long Rest, or expend a Rage use. ponytail: "out of line of sight and 60 feet away, it
  // ends" isn't checked.
  "Intimidating Presence": {
    name: "Intimidating Presence", poolLabel: "Intimidating Presence", resourceKey: "intimidatingPresence", altResourceKey: "rage", ability: "str", owns: c => hasFeature(c, "Intimidating Presence"),
    build: () => ({
      ...base("Intimidating Presence", "Path of the Berserker", "Self", "Each enemy in a 30-foot Emanation makes a Wisdom save or is Frightened of you for 1 minute, repeating the save at the end of each of its turns. Once per Long Rest, or by expending a Rage use."),
      castingTime: "Bonus Action", duration: "1 minute", school: "Enchantment",
      combat: {
        resolution: "save", save: { ability: "wis", halfOnSave: false }, excludesAllies: true,
        area: { shape: "sphere", size: 30, origin: "self" },
        hooks: [{ type: "recurringDamage", conditionName: "Frightened", saveToEnd: { ability: "wis" }, recurringStage: "afterTurn", duration: { until: "rounds", rounds: 10 } }],
      },
    }),
  },
  // 2024 PHB Paladin 9 Channel Divinity — Abjure Foes: Magic action; up to the Charisma modifier (at least one) of creatures
  // within 60 feet make a Wisdom save or are Frightened for 1 minute, ending early if it takes damage; while Frightened it
  // can take only one of an action or a Bonus Action on each of its turns (linkedActionEconomy). ponytail: RAW also counts
  // moving as the one thing it does — movement isn't limited here.
  "Abjure Foes": {
    name: "Abjure Foes", poolLabel: "Channel Divinity", resourceKey: "channelDivinityPaladin", ability: "cha", owns: c => hasFeature(c, "Abjure Foes"),
    build: c => {
      const n = Math.max(1, statMod(c.stats.cha));
      return {
        ...base("Abjure Foes", "Paladin", "60 feet", `Channel Divinity. Up to ${n} creature${n === 1 ? "" : "s"} within 60 feet make a Wisdom save or are Frightened for 1 minute (until it takes damage), and can take only an action or a Bonus Action on each of their turns, not both.`),
        combat: {
          resolution: "save", save: { ability: "wis", halfOnSave: false }, excludesAllies: true, targetsMax: n,
          hooks: [
            { type: "recurringDamage", conditionNames: ["Frightened"], endsIfDamaged: true, duration: { until: "rounds", rounds: 10 } },
            { type: "linkedActionEconomy", everyTurn: true, duration: { until: "rounds", rounds: 10 } },
          ],
        },
      };
    },
  },
  // 2024 PHB Paladin 3 Channel Divinity — Divine Sense: a Bonus Action; for 10 minutes you know where every Celestial,
  // Fiend and Undead within 60 feet is, and its type. ponytail: one reading at the use (senses.ts, as Detect Evil and
  // Good) — not re-read as anyone moves; consecrated/desecrated places aren't modelled.
  "Divine Sense": {
    name: "Divine Sense", poolLabel: "Channel Divinity", resourceKey: "channelDivinityPaladin", ability: "cha", owns: c => classLevel(c, "Paladin") >= 3,
    build: () => ({
      ...base("Divine Sense", "Paladin", "Self", "Channel Divinity. You learn the location and type of every Celestial, Fiend and Undead within 60 feet."),
      castingTime: "Bonus Action", duration: "10 minutes", school: "Divination",
      combat: { resolution: "none", explorationCastable: true, senses: { rangeFt: 60, creatureTypes: ["Celestial", "Fiend", "Undead"] } },
    }),
  },
};

export function featureSpellFor(name: string): FeatureSpell | undefined {
  return FEATURE_SPELLS[name] ?? (name.startsWith(ENEMY_SKILL_SPELL_PREFIX) ? enemySkillFeature(name) : undefined);
}

/** A learned Hunter's Echo move (homebrew Hunter) as a feature spell: a Favored Enemy use, cast with Wisdom, built off the
 * caster's own enemySkills — the server rebuilds it, so a client can't send a move it never learned. */
function enemySkillFeature(name: string): FeatureSpell {
  const skillOf = (c: Character) => (hasEnemySkill(c) ? c.enemySkills?.find(s => enemySkillSpellName(s) === name) : undefined);
  return {
    name, poolLabel: "Favored Enemy", resourceKey: "favoredEnemy", ability: "wis",
    owns: c => !!skillOf(c),
    build: c => { const skill = skillOf(c); return skill && enemySkillSpell(skill); },
  };
}

/** The feature spells this character can use, built for them — the HUD's hotbar adds these to its spell zone. */
export function ownedFeatureSpells(character: Character): Spell[] {
  return Object.values(FEATURE_SPELLS).filter(f => f.owns(character) && f.name !== "Breath Weapon").flatMap(f => f.build(character) ?? []);
}
