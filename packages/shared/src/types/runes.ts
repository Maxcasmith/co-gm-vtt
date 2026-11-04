// Runes (Max, 2026-10-31): set into a weapon's rune slots — one per Weapon Legend milestone (rules/weaponLegend.ts), so
// a +0 weapon has none and a +3 has three. Each rune works on its own: a Fire Rune is +1d4 fire on every hit the weapon
// lands, two are +2d4. Hits only — a staff's runes never touch its spells. A Mystic sets one for a fee and takes one out
// safely for a fee; a holder can pry one out themself on an Arcana check, and a failure breaks it (it stays, broken and
// useless). Runes are homebrew, not SRD. The server side is api/weaponRunes.ts.
import { legendTier, weaponLegend } from "../rules/weaponLegend.ts";
import { flattenInventory, isContainer, isWeapon, type Item, type Weapon } from "./items.ts";

export type RuneKey = "fire" | "cold" | "lightning" | "acid" | "thunder";

export interface Rune {
  name: string;
  /** Rolled on every hit the weapon lands, in `damageType`. */
  damage: string;
  damageType: string;
  /** What a Mystic sells it for, in gp. */
  cost: number;
  /** Our own material — a rune is never SRD. */
  source: "homebrew";
}

const elemental = (name: string, damageType: string): Rune => ({ name: `${name} Rune`, damage: "1d4", damageType, cost: 50, source: "homebrew" });

export const RUNES: Record<RuneKey, Rune> = {
  fire: elemental("Fire", "Fire"),
  cold: elemental("Frost", "Cold"),
  lightning: elemental("Storm", "Lightning"),
  acid: elemental("Acid", "Acid"),
  thunder: elemental("Thunder", "Thunder"),
};

export const RUNE_KEYS = Object.keys(RUNES) as RuneKey[];

/** What a player asks of a weapon's runes: set one from the pack (a Mystic's service), or take slot `index`'s out —
 * `safe` by a Mystic for a fee, else pried out on an Arcana check. */
export type RuneRequest =
  | { kind: "implant"; weaponId: string; runeItemId: string }
  | { kind: "remove"; weaponId: string; index: number; safe: boolean };

/** How often an ordinary dungeon chest holds a rune; every boss's remains hold one. */
export const RUNE_CHEST_CHANCE = 0.15;

/** A random kind of rune, for loot: `r` in [0, 1). */
export const pickRune = (r: number): RuneKey => RUNE_KEYS[Math.min(RUNE_KEYS.length - 1, Math.floor(r * RUNE_KEYS.length))]!; // index clamped in range

/** A Mystic's fees in gp, paid in gold: setting a rune, and taking one out intact. */
export const RUNE_FEES = { implant: 25, removal: 25 } as const;

/** Prying a rune out yourself: an Arcana check against this. */
export const RUNE_REMOVE_DC = 15;

/** How many runes the weapon can hold: its legend tier. */
export const runeSlots = (w: Pick<Weapon, "legend" | "attackBonus">): number => legendTier(weaponLegend(w));

/** A loose rune, ready to set. */
export function runeItem(key: RuneKey, id: string): Item {
  const r = RUNES[key];
  return { id, type: "item", name: r.name, description: `Set into a weapon's rune slot: +${r.damage} ${r.damageType.toLowerCase()} damage on every hit it lands.`, quantity: 1, cost: r.cost, weight: 0, rune: key };
}

/** What's left of a rune a failed prying broke — kept, worth nothing, sets into nothing. */
export function brokenRuneItem(key: RuneKey, id: string): Item {
  return { id, type: "item", name: `Broken ${RUNES[key].name}`, description: "Cracked through. Its power is gone.", quantity: 1, cost: 0, weight: 0, rune: key, runeBroken: true };
}

/** `runeItemId` (a whole rune from the inventory, one off its stack) set into `weaponId`'s next free slot. Returns the
 * new inventory, or why it can't be done. The rune can be anywhere, a container (the Component Pouch) included; the
 * weapon is top-level, as equipped and carried weapons are. */
export function implantRune(inventory: Item[], weaponId: string, runeItemId: string): Item[] | string {
  const weapon = inventory.find(i => i.id === weaponId);
  const rune = flattenInventory(inventory).find(i => i.id === runeItemId);
  if (!weapon || !isWeapon(weapon)) return "No such weapon.";
  if (!rune?.rune) return "No such rune.";
  if (rune.runeBroken) return `The ${rune.name} is broken. It won't take.`;
  if ((weapon.runes ?? []).length >= runeSlots(weapon)) return `${weapon.name} has no free rune slot.`;
  const take = (items: Item[]): Item[] =>
    items.flatMap(i => {
      if (i.id === runeItemId) return i.quantity > 1 ? [{ ...i, quantity: i.quantity - 1 }] : [];
      return isContainer(i) ? [{ ...i, contents: take(i.contents) }] : [i];
    });
  return take(inventory).map(i => (i.id === weaponId ? { ...i, runes: [...(weapon.runes ?? []), rune.rune!] } : i)); // rune.rune checked above
}

/** The rune in `weaponId`'s slot `index` taken out — back into the inventory as `newItemId`, whole or broken. Returns
 * the new inventory, or why it can't be done. */
export function extractRune(inventory: Item[], weaponId: string, index: number, newItemId: string, intact: boolean): Item[] | string {
  const weapon = inventory.find(i => i.id === weaponId);
  if (!weapon || !isWeapon(weapon)) return "No such weapon.";
  const key = weapon.runes?.[index];
  if (!key) return `${weapon.name} has no rune there.`;
  const runes = weapon.runes!.filter((_, n) => n !== index); // key found above
  return [
    ...inventory.map(i => (i.id === weaponId ? { ...i, runes } : i)),
    intact ? runeItem(key, newItemId) : brokenRuneItem(key, newItemId),
  ];
}
