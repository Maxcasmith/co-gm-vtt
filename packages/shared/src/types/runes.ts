// Runes (Max, 2026-10-31): set into a weapon's rune slots — one per Weapon Legend milestone (rules/weaponLegend.ts), so
// a +0 weapon has none and a +3 has three. Each rune works on its own: a Fire Rune is +1d4 fire on every hit the weapon
// lands, two are +2d4. Hits only — a staff's runes never touch its spells. Each rune is offensive or defensive
// (2026-11-06): weapons take offensive runes, body armor and shields (rules/armorLegend.ts, same slot per milestone)
// take defensive ones — wards, each cutting 1d4 off any damage of its type the wearer takes (WardHook). A Mystic sets one for a fee and takes one out
// safely for a fee; a holder can pry one out themself on an Arcana check, and a failure breaks it (it stays, broken and
// useless). Runes are homebrew, not SRD. The server side is api/weaponRunes.ts.
import { legendTier, weaponLegend } from "../rules/weaponLegend.ts";
import { armorLegend, armorLegendTier } from "../rules/armorLegend.ts";
import { flattenInventory, isArmor, isContainer, isWeapon, type Armor, type Item, type Weapon } from "./items.ts";

export type RuneKey = "fire" | "cold" | "lightning" | "acid" | "thunder" | "fireWard" | "coldWard" | "lightningWard" | "acidWard" | "thunderWard";

/** Offensive runes go in weapons, defensive ones (wards) in armor and shields. */
export type RuneTag = "offensive" | "defensive";

export interface Rune {
  name: string;
  tag: RuneTag;
  /** Offensive: rolled on every hit the weapon lands, in `damageType`. Defensive: cut from any `damageType` damage the wearer takes. */
  damage: string;
  damageType: string;
  /** What a Mystic sells it for, in gp. */
  cost: number;
  /** Our own material — a rune is never SRD. */
  source: "homebrew";
}

const elemental = (name: string, damageType: string): Rune => ({ name: `${name} Rune`, tag: "offensive", damage: "1d4", damageType, cost: 50, source: "homebrew" });
const ward = (name: string, damageType: string): Rune => ({ name: `${name} Ward`, tag: "defensive", damage: "1d4", damageType, cost: 50, source: "homebrew" });

export const RUNES: Record<RuneKey, Rune> = {
  fire: elemental("Fire", "Fire"),
  cold: elemental("Frost", "Cold"),
  lightning: elemental("Storm", "Lightning"),
  acid: elemental("Acid", "Acid"),
  thunder: elemental("Thunder", "Thunder"),
  fireWard: ward("Fire", "Fire"),
  coldWard: ward("Frost", "Cold"),
  lightningWard: ward("Storm", "Lightning"),
  acidWard: ward("Acid", "Acid"),
  thunderWard: ward("Thunder", "Thunder"),
};

export const RUNE_KEYS = Object.keys(RUNES) as RuneKey[];

/** What a player asks of a weapon's or armor's runes: set one from the pack (a Mystic's service), or take slot `index`'s
 * out — `safe` by a Mystic for a fee, else pried out on an Arcana check. */
export type RuneRequest =
  | { kind: "implant"; itemId: string; runeItemId: string }
  | { kind: "remove"; itemId: string; index: number; safe: boolean };

/** How often an ordinary dungeon chest holds a rune; every boss's remains hold one. */
export const RUNE_CHEST_CHANCE = 0.15;

/** A random kind of rune, for loot: `r` in [0, 1). */
export const pickRune = (r: number): RuneKey => RUNE_KEYS[Math.min(RUNE_KEYS.length - 1, Math.floor(r * RUNE_KEYS.length))]!; // index clamped in range

/** A Mystic's fees in gp, paid in gold: setting a rune, and taking one out intact. */
export const RUNE_FEES = { implant: 25, removal: 25 } as const;

/** Prying a rune out yourself: an Arcana check against this. */
export const RUNE_REMOVE_DC = 15;

/** A weapon or a piece of armor — the items that hold runes. */
export type RuneHolder = Weapon | Armor;
export const isRuneHolder = (item: Item): item is RuneHolder => isWeapon(item) || isArmor(item);

/** How many runes it can hold: its legend tier. */
export const runeSlots = (item: RuneHolder): number =>
  isWeapon(item) ? legendTier(weaponLegend(item)) : armorLegendTier(armorLegend(item));

/** The kind of rune the item takes: offensive in a weapon, defensive in armor. */
export const runeTagFor = (item: RuneHolder): RuneTag => (isWeapon(item) ? "offensive" : "defensive");

/** What a rune does, in a line. */
export const runeEffect = (key: RuneKey): string => {
  const r = RUNES[key];
  const type = r.damageType.toLowerCase();
  return r.tag === "offensive" ? `+${r.damage} ${type} damage on every hit it lands` : `${r.damage} less ${type} damage taken`;
};

/** A loose rune, ready to set. */
export function runeItem(key: RuneKey, id: string): Item {
  const r = RUNES[key];
  const into = r.tag === "offensive" ? "a weapon's" : "armor's or a shield's";
  return { id, type: "item", name: r.name, description: `Set into ${into} rune slot: ${runeEffect(key)}.`, quantity: 1, cost: r.cost, weight: 0, rune: key };
}

/** What's left of a rune a failed prying broke — kept, worth nothing, sets into nothing. */
export function brokenRuneItem(key: RuneKey, id: string): Item {
  return { id, type: "item", name: `Broken ${RUNES[key].name}`, description: "Cracked through. Its power is gone.", quantity: 1, cost: 0, weight: 0, rune: key, runeBroken: true };
}

/** `runeItemId` (a whole rune from the inventory, one off its stack) set into `itemId`'s next free slot. Returns the
 * new inventory, or why it can't be done. The rune can be anywhere, a container (the Component Pouch) included; the
 * weapon or armor is top-level, as equipped and carried ones are. */
export function implantRune(inventory: Item[], itemId: string, runeItemId: string): Item[] | string {
  const holder = inventory.find(i => i.id === itemId);
  const rune = flattenInventory(inventory).find(i => i.id === runeItemId);
  if (!holder || !isRuneHolder(holder)) return "No such weapon or armor.";
  if (!rune?.rune) return "No such rune.";
  if (rune.runeBroken) return `The ${rune.name} is broken. It won't take.`;
  if (RUNES[rune.rune].tag !== runeTagFor(holder))
    return isWeapon(holder) ? `A ${rune.name} is a ward. It only sets into armor or a shield.` : `A ${rune.name} is for weapons. Armor takes wards.`;
  if ((holder.runes ?? []).length >= runeSlots(holder)) return `${holder.name} has no free rune slot.`;
  const take = (items: Item[]): Item[] =>
    items.flatMap(i => {
      if (i.id === runeItemId) return i.quantity > 1 ? [{ ...i, quantity: i.quantity - 1 }] : [];
      return isContainer(i) ? [{ ...i, contents: take(i.contents) }] : [i];
    });
  return take(inventory).map(i => (i.id === itemId ? { ...i, runes: [...(holder.runes ?? []), rune.rune!] } : i)); // rune.rune checked above
}

/** The rune in `itemId`'s slot `index` taken out — back into the inventory as `newItemId`, whole or broken. Returns
 * the new inventory, or why it can't be done. */
export function extractRune(inventory: Item[], itemId: string, index: number, newItemId: string, intact: boolean): Item[] | string {
  const holder = inventory.find(i => i.id === itemId);
  if (!holder || !isRuneHolder(holder)) return "No such weapon or armor.";
  const key = holder.runes?.[index];
  if (!key) return `${holder.name} has no rune there.`;
  const runes = holder.runes!.filter((_, n) => n !== index); // key found above
  return [
    ...inventory.map(i => (i.id === itemId ? { ...i, runes } : i)),
    intact ? runeItem(key, newItemId) : brokenRuneItem(key, newItemId),
  ];
}
