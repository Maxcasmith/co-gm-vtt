// 2024 PHB Unarmed Strike's Grapple and Shove options, plus the Grappler feat — the pure rules;
// api/src/combat/runtime/grapple.ts applies them to a fight.
import type { ActiveCondition } from "./conditions.ts";
import type { AbilityKey, Character, CharacterStats } from "./character.ts";
import { statMod } from "./character.ts";
import type { CreatureSize, RollModeSource } from "./combat.ts";
import { CREATURE_SIZES } from "./combat.ts";
import { wildShapeForm } from "./wildShape.ts";

export type UnarmedMode = "damage" | "grapple" | "shovePush";

/** 2024 PHB species sizes — Halflings and Gnomes are Small, everyone else Medium (Human/Tiefling/Aasimar may pick Small, not tracked). */
export function characterSize(character: Pick<Character, "species"> & Partial<Pick<Character, "wildShape">>): CreatureSize {
  const form = wildShapeForm(character);
  if (form) return form.size;
  return character.species === "Halfling" || character.species === "Gnome" ? "Small" : "Medium";
}

/** Grapple and Shove only work on a target no more than one size larger than you. */
export function withinGrappleSize(attacker: CreatureSize, target: CreatureSize): boolean {
  return CREATURE_SIZES.indexOf(target) - CREATURE_SIZES.indexOf(attacker) <= 1;
}

/** The save DC for Grapple, Shove, and escaping a grapple: 8 + Strength modifier + Proficiency Bonus. */
export function unarmedSaveDc(character: Pick<Character, "stats" | "proficiencyBonus">): number {
  return 8 + statMod(character.stats.str) + (character.proficiencyBonus ?? 2);
}

/** The target picks Strength or Dexterity for the save — whichever modifier is higher. */
export function unarmedSaveAbility(stats: CharacterStats): AbilityKey {
  return statMod(stats.dex) > statMod(stats.str) ? "dex" : "str";
}

/** Grappling needs a free hand (RAW) — neither hand slot holding anything. Two-handed weapons fill both slots. */
export function hasFreeHand(character: Pick<Character, "equipment">): boolean {
  return !character.equipment?.mainHand || !character.equipment?.offHand;
}

export function hasFeat(character: Pick<Character, "feats">, feat: string): boolean {
  return !!character.feats?.includes(feat);
}

/** Who's grappling this creature, if anyone. */
export function grapplerOf(conditions: ActiveCondition[] | undefined): string | undefined {
  return conditions?.find(c => c.name === "Grappled")?.grappledBy;
}

/**
 * Roll-mode sources a grapple adds to an attack roll: the Grappled attacker has Disadvantage
 * against anyone but its grappler; a Grappler-feat attacker has Advantage on the creature it holds.
 */
export function grappleAttackSources(
  attacker: { id: string; conditions?: ActiveCondition[] | undefined; feats?: string[] | undefined },
  target: { id: string; conditions?: ActiveCondition[] | undefined },
): RollModeSource[] {
  const sources: RollModeSource[] = [];
  const heldBy = grapplerOf(attacker.conditions);
  if (heldBy && heldBy !== target.id) sources.push({ label: "Grappled", sign: -1 });
  if (hasFeat(attacker, "Grappler") && grapplerOf(target.conditions) === attacker.id) sources.push({ label: "Grappler", sign: 1 });
  return sources;
}

/**
 * Movement cost multiplier while dragging `targetSize`: 2 (1 extra foot per foot), except a Tiny
 * creature, or one your size or smaller with the Grappler feat (Fast Wrestler).
 */
export function dragCostMultiplier(grappler: Pick<Character, "species" | "feats">, targetSize: CreatureSize): number {
  if (targetSize === "Tiny") return 1;
  const own = characterSize(grappler);
  if (hasFeat(grappler, "Grappler") && CREATURE_SIZES.indexOf(targetSize) <= CREATURE_SIZES.indexOf(own)) return 1;
  return 2;
}
