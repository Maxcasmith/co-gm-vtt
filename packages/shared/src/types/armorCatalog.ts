// Every SRD armour (2024 PHB / SRD 5.2.1 Armor table): AC, cost in gp, weight in lb. The catalog's armour classes
// (itemCatalog.ts) and the Armourer's stock (shopGoods.ts) both read it. Strength minimums and Stealth Disadvantage aren't
// modelled by the engine, so they aren't carried here.
import type { Armor } from "./items.ts";

type ArmorProps = ConstructorParameters<typeof Armor>[0];

const ARMOR_TABLE: [name: string, armorType: "light" | "medium" | "heavy", ac: number, cost: number, weight: number][] = [
  ["Padded Armour", "light", 11, 5, 8],
  ["Leather Armour", "light", 11, 10, 10],
  ["Studded Leather Armour", "light", 12, 45, 13],
  ["Hide Armour", "medium", 12, 10, 12],
  ["Chain Shirt", "medium", 13, 50, 20],
  ["Scale Mail", "medium", 14, 50, 45],
  ["Breastplate", "medium", 14, 400, 20],
  ["Half Plate Armour", "medium", 15, 750, 40],
  ["Ring Mail", "heavy", 14, 30, 40],
  ["Chain Mail", "heavy", 16, 75, 55],
  ["Splint Armour", "heavy", 17, 200, 60],
  ["Plate Armour", "heavy", 18, 1500, 65],
];

const describe = (type: "light" | "medium" | "heavy", ac: number) =>
  type === "light" ? `AC ${ac} + DEX modifier. Light armor.`
    : type === "medium" ? `AC ${ac} + DEX modifier (max 2). Medium armor.`
    : `AC ${ac}. Heavy armor.`;

/** Every SRD armour's stats keyed by name ("Plate Armour"), plus the Shield. */
export const SRD_ARMOR: Record<string, ArmorProps> = {
  ...Object.fromEntries(ARMOR_TABLE.map(([name, armorType, acBonus, cost, weight]) => [name, {
    id: name.toLowerCase().replace(/ /g, "-"), name, description: describe(armorType, acBonus),
    quantity: 1, cost, weight, armorType, acBonus, isShield: false, slot: "body" as const,
  }])),
  Shield: { id: "shield", name: "Shield", description: "+2 AC bonus.", quantity: 1, cost: 10, weight: 6, armorType: "none", acBonus: 2, isShield: true },
};

/** An SRD armour by name — callers name one from ARMOR_TABLE or "Shield". */
export const srdArmor = (name: string): ArmorProps => SRD_ARMOR[name]!;
