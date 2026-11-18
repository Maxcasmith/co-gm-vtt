// Shields (Max, 2026-11-18): Light / Medium / Heavy, each variant with its own abilities (SHIELD_VARIANTS, armorCatalog.ts).
// Block: an Action, the shield's AC again until the start of your next turn. Bash: a melee attack with the shield — its AC
// + Strength, Push on a hit. Cover: a Bonus Action to plant it — Three-Quarters Cover through its cell, Speed 0 until a
// Bonus Action picks it up. Free Handed, on a Strapped shield (a rare find in chests, never a Heavy one): worn on the arm
// (equipment.shieldArm), leaving the off hand free; a weapon in that hand is Cumbersome — no Light or Finesse, and Heavy.
import type { Character } from "../types/character.ts";
import { Armor, isArmor, type Weapon } from "../types/items.ts";
import { SHIELD_VARIANTS, SRD_ARMOR, type ShieldAbility, type ShieldSpec } from "../types/armorCatalog.ts";

/** Its variant's spec. A shield from before variants (the old +2 "Shield"), or a crafted one named something else, is a Round Shield. */
export const shieldSpec = (shield: Pick<Armor, "variant" | "name">): ShieldSpec =>
  SHIELD_VARIANTS[shield.variant ?? shield.name] ?? SHIELD_VARIANTS["Round Shield"]!;

export const shieldHas = (shield: Pick<Armor, "variant" | "name" | "strapped">, ability: ShieldAbility): boolean =>
  ability === "Free Handed" ? !!shield.strapped && shieldSpec(shield).tier !== "heavy" : shieldSpec(shield).abilities.includes(ability);

/** The chance a chest holds a Strapped shield (api dungeon/placer.ts) — never in a shop. */
export const STRAPPED_CHEST_CHANCE = 0.05;

/** The variants a Strapped one can be: anything but Heavy. */
export const STRAPPABLE_SHIELDS = Object.keys(SHIELD_VARIANTS).filter(name => SHIELD_VARIANTS[name]!.tier !== "heavy");

/** A Strapped shield of `variant` ("Strapped Round Shield") — undefined for a Heavy one, which can't be. */
export function strappedShield(variant: string, id: string): Armor | undefined {
  const base = SRD_ARMOR[variant];
  if (!base?.isShield || SHIELD_VARIANTS[variant]?.tier === "heavy") return undefined;
  return new Armor({ ...base, id, name: `Strapped ${variant}`, variant, strapped: true, description: `${base.description} Strapped: Free Handed.` });
}

/** A Strapped shield for a chest, its variant picked by `roll` (0..1). */
export const pickStrappedShield = (roll: number, id: string): Armor =>
  strappedShield(STRAPPABLE_SHIELDS[Math.min(STRAPPABLE_SHIELDS.length - 1, Math.floor(roll * STRAPPABLE_SHIELDS.length))]!, id)!;

/** The shield `character` has equipped — strapped to the arm, or in the off hand. */
export function equippedShield(character: Pick<Partial<Character>, "inventory" | "equipment">): Armor | undefined {
  for (const id of [character.equipment?.shieldArm, character.equipment?.offHand]) {
    const item = id ? character.inventory?.find(i => i.id === id) : undefined;
    if (item && isArmor(item) && item.isShield) return item;
  }
  return undefined;
}

/** A weapon held in the hand a Free Handed shield is strapped to: no Light or Finesse, and Heavy. */
export function cumbersome(weapon: Weapon): Weapon {
  const properties = [...weapon.properties.filter(p => p !== "light" && p !== "finesse"), ...(weapon.properties.includes("heavy") ? [] : ["heavy"])];
  return { ...weapon, properties, isFinesse: false };
}

/** The off-hand weapon as it fights: Cumbersome while a Free Handed shield is strapped to that arm. */
export function offHandAsWielded<W extends Weapon>(character: Pick<Partial<Character>, "inventory" | "equipment">, weapon: W): W {
  return character.equipment?.shieldArm && character.equipment.offHand === weapon.id ? cumbersome(weapon) as W : weapon;
}

/** Shield Bash as a weapon: flat damage equal to the shield's AC rating (Strength is added as any melee swing's), Bludgeoning, Push on a hit. */
export function shieldBashFor(character: Pick<Partial<Character>, "inventory" | "equipment">): Weapon | undefined {
  const shield = equippedShield(character);
  if (!shield || !shieldHas(shield, "Bash")) return undefined;
  return {
    id: "shield-bash", name: `Shield Bash (${shield.name})`, description: `${shield.acBonus} bludgeoning + Strength. Push.`,
    quantity: 1, type: "weapon", damage: String(shield.acBonus), damageType: "bludgeoning", attackBonus: 0, range: 5,
    properties: ["simple"], isFinesse: false, mastery: "Push",
  };
}

export const SHIELD_BASH_ID = "shield-bash";

/** A planted shield's prop id (api combat/runtime/shields.ts) — the client finds its owner's Pick Up by it. */
export const plantedShieldId = (ownerId: string): string => `planted-shield:${ownerId}`;
