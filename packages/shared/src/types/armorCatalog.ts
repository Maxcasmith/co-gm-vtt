// Every SRD armour (2024 PHB / SRD 5.2.1 Armor table): AC, cost in gp, weight in lb, Strength minimum and Stealth
// Disadvantage. The catalog's armour classes (itemCatalog.ts) and the Armourer's stock (shopGoods.ts) both read it.
// Shields are our own (Max, 2026-11-18): three tiers, each variant with its own abilities (rules/shields.ts).
import type { Armor } from "./items.ts";

type ArmorProps = ConstructorParameters<typeof Armor>[0];

const ARMOR_TABLE: [name: string, armorType: "light" | "medium" | "heavy", ac: number, cost: number, weight: number, strength?: number, stealthDisadvantage?: boolean][] = [
  ["Padded Armour", "light", 11, 5, 8, undefined, true],
  ["Leather Armour", "light", 11, 10, 10],
  ["Studded Leather Armour", "light", 12, 45, 13],
  ["Hide Armour", "medium", 12, 10, 12],
  ["Chain Shirt", "medium", 13, 50, 20],
  ["Scale Mail", "medium", 14, 50, 45, undefined, true],
  ["Breastplate", "medium", 14, 400, 20],
  ["Half Plate Armour", "medium", 15, 750, 40, undefined, true],
  ["Ring Mail", "heavy", 14, 30, 40, undefined, true],
  ["Chain Mail", "heavy", 16, 75, 55, 13, true],
  ["Splint Armour", "heavy", 17, 200, 60, 15, true],
  ["Plate Armour", "heavy", 18, 1500, 65, 15, true],
];

export type ShieldTier = "light" | "medium" | "heavy";
export type ShieldAbility = "Block" | "Bash" | "Cover" | "Free Handed";

export interface ShieldSpec {
  tier: ShieldTier;
  /** Its AC rating: added to AC while worn, added again by Block, and Bash's damage. */
  ac: number;
  abilities: ShieldAbility[];
  /** Extra AC Block adds on top of the rating (the Heater Shield's +1). */
  blockBonus?: number;
  /** Strength minimum — below it, Speed −10 ft (as Heavy armor). */
  strength?: number;
  stealthDisadvantage?: boolean;
  cost: number;
  weight: number;
}

/** Every shield variant, by name. Every shield can Block. Free Handed isn't any variant's own — it comes with a Strapped
 * one, a rare find (rules/shields.ts strappedShield), never a Heavy one. */
export const SHIELD_VARIANTS: Record<string, ShieldSpec> = {
  "Buckler": { tier: "light", ac: 1, abilities: ["Block", "Bash"], cost: 5, weight: 3 },
  "Round Shield": { tier: "medium", ac: 2, abilities: ["Block", "Bash"], cost: 10, weight: 6 },
  "Heater Shield": { tier: "medium", ac: 2, abilities: ["Block"], blockBonus: 1, cost: 12, weight: 6 },
  "Kite Shield": { tier: "heavy", ac: 3, abilities: ["Block", "Bash"], stealthDisadvantage: true, cost: 20, weight: 12 },
  "Tower Shield": { tier: "heavy", ac: 3, abilities: ["Block", "Bash", "Cover"], strength: 15, stealthDisadvantage: true, cost: 30, weight: 20 },
};

const TIER_LABEL: Record<ShieldTier, string> = { light: "Light", medium: "Medium", heavy: "Heavy" };

const describe = (type: "light" | "medium" | "heavy", ac: number) =>
  type === "light" ? `AC ${ac} + DEX modifier. Light armor.`
    : type === "medium" ? `AC ${ac} + DEX modifier (max 2). Medium armor.`
    : `AC ${ac}. Heavy armor.`;

/** Every SRD armour's stats keyed by name ("Plate Armour"), plus every shield variant ("Tower Shield"). */
export const SRD_ARMOR: Record<string, ArmorProps> = {
  ...Object.fromEntries(ARMOR_TABLE.map(([name, armorType, acBonus, cost, weight, strength, stealthDisadvantage]) => [name, {
    id: name.toLowerCase().replace(/ /g, "-"), name, description: describe(armorType, acBonus),
    quantity: 1, cost, weight, armorType, acBonus, isShield: false, slot: "body" as const,
    ...(strength ? { strength } : {}), ...(stealthDisadvantage ? { stealthDisadvantage } : {}),
  }])),
  ...Object.fromEntries(Object.entries(SHIELD_VARIANTS).map(([name, s]) => [name, {
    id: name.toLowerCase().replace(/ /g, "-"), name, variant: name,
    description: `+${s.ac} AC. ${TIER_LABEL[s.tier]} shield: ${s.abilities.join(", ")}.`,
    quantity: 1, cost: s.cost, weight: s.weight, armorType: "none" as const, acBonus: s.ac, isShield: true,
    ...(s.strength ? { strength: s.strength } : {}), ...(s.stealthDisadvantage ? { stealthDisadvantage: true } : {}),
  }])),
};

/** An SRD armour or shield by name — callers name one from ARMOR_TABLE or SHIELD_VARIANTS. */
export const srdArmor = (name: string): ArmorProps => SRD_ARMOR[name]!;
