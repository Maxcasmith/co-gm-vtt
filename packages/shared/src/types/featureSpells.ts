import type { AbilityKey } from "./character.ts";
import { classLevel, draconicDamageType, type Character } from "./character.ts";
import type { Spell } from "./spells.ts";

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
  ability: AbilityKey;
  owns(character: Character): boolean;
  /** The spell for this character; `sent` is the client's copy, read only for its pick (Breath Weapon's shape). */
  build(character: Character, sent?: Spell): Spell | undefined;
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
const clericChannel = (character: Character) => classLevel(character, "Cleric") >= 2;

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
  // takes damage, or if the caster is Incapacitated. Sear Undead (Cleric 5) adds damage — not this level.
  "Turn Undead": {
    name: "Turn Undead", poolLabel: "Channel Divinity", resourceKey: "channelDivinityCleric", ability: "wis", owns: clericChannel,
    build: () => ({
      ...base("Turn Undead", "Cleric", "Self", "Channel Divinity. Each hostile Undead within 30 feet makes a Wisdom save or is Frightened and Incapacitated for 1 minute, fleeing you. It ends on a creature that takes damage."),
      combat: {
        resolution: "save", save: { ability: "wis", halfOnSave: false }, excludesAllies: true, affectsOnly: ["Undead"],
        area: { shape: "sphere", size: 30, origin: "self" },
        hooks: [
          { type: "recurringDamage", conditionNames: ["Frightened", "Incapacitated"], endsIfDamaged: true, endsIfCasterIncapacitated: true, duration: { until: "rounds", rounds: 10 } },
          { type: "forcedTurn", forcedMove: "awayFromCaster", everyTurn: true, duration: { until: "rounds", rounds: 10 } },
        ],
      },
    }),
  },
};

export function featureSpellFor(name: string): FeatureSpell | undefined {
  return FEATURE_SPELLS[name];
}

/** The feature spells this character can use, built for them — the HUD's hotbar adds these to its spell zone. */
export function ownedFeatureSpells(character: Character): Spell[] {
  return Object.values(FEATURE_SPELLS).filter(f => f.owns(character) && f.name !== "Breath Weapon").flatMap(f => f.build(character) ?? []);
}
