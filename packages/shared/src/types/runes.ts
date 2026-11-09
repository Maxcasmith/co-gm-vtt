// Runes (Max, 2026-10-31): set into a weapon's rune slots — one per Weapon Legend milestone (rules/weaponLegend.ts), so
// a +0 weapon has none and a +3 has three. Each rune is offensive or defensive (2026-11-06): weapons take offensive runes,
// body armor and shields (rules/armorLegend.ts, same slot per milestone) take defensive ones. A Mystic sets one for a fee
// and takes one out safely for a fee; a holder can pry one out themself on an Arcana check, and a failure breaks it (it
// stays, broken and useless). Runes are homebrew, not SRD. The server side is api/weaponRunes.ts.
// Since 2026-11-09 a rune is a magic item design (types/magicItems.ts, rune base): its parts are what it does — a Fire
// Rune is +1d4 fire on each hit, a Fire Ward cuts 1d4 off fire damage taken — so runes are crafted, priced and played like
// any magic item, and a set rune keeps its own charges. The built-in ten are RUNE_DESIGNS; a weapon or armor saved before
// holds their keys, and a loose rune from then its `rune` key — both read as these designs.
import { legendTier, weaponLegend } from "../rules/weaponLegend.ts";
import { armorLegend, armorLegendTier } from "../rules/armorLegend.ts";
import { itemFromDesign } from "../rules/magicItemPoints.ts";
import { flattenInventory, isArmor, isContainer, isWeapon, type Armor, type Item, type Weapon } from "./items.ts";
import { RUNE_DESIGNS, RUNE_KEYS, runeDesignOf, type RuneEntry, type RuneItem, type RuneKey, type RuneTag } from "./runeDesigns.ts";
export * from "./runeDesigns.ts";

/** A built-in rune, ready to set. */
export const runeItem = (key: RuneKey, id: string): RuneItem => itemFromDesign(RUNE_DESIGNS[key], id) as RuneItem;

/** A set rune as an item — a saved key becomes its built-in rune. */
export const runeItemOf = (entry: RuneEntry, id = typeof entry === "string" ? `rune-${entry}` : entry.id): RuneItem =>
  typeof entry === "string" ? runeItem(entry, id) : entry.design?.base.kind === "rune" ? (entry as RuneItem) : runeItem(entry.rune ?? "fire", id);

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

/** What's left of a rune a failed prying broke — kept, worth nothing, sets into nothing. */
export function brokenRuneItem(rune: Item, id: string): Item {
  const { rune: _key, design: _design, charges: _charges, ...rest } = runeItemOf(rune, id);
  return { ...rest, id, quantity: 1, name: `Broken ${rest.name}`, description: "Cracked through. Its power is gone.", cost: 0, runeBroken: true };
}

/** `runeItemId` (a whole rune from the inventory, one off its stack) set into `itemId`'s next free slot. Returns the
 * new inventory, or why it can't be done. The rune can be anywhere, a container (the Component Pouch) included; the
 * weapon or armor is top-level, as equipped and carried ones are. */
export function implantRune(inventory: Item[], itemId: string, runeItemId: string): Item[] | string {
  const holder = inventory.find(i => i.id === itemId);
  const rune = flattenInventory(inventory).find(i => i.id === runeItemId);
  if (!holder || !isRuneHolder(holder)) return "No such weapon or armor.";
  if (rune?.runeBroken) return `The ${rune.name} is broken. It won't take.`;
  const design = rune && runeDesignOf(rune);
  if (!rune || !design) return "No such rune.";
  if (design.base.tag !== runeTagFor(holder))
    return isWeapon(holder) ? `A ${rune.name} is a ward. It only sets into armor or a shield.` : `A ${rune.name} is for weapons. Armor takes wards.`;
  if ((holder.runes ?? []).length >= runeSlots(holder)) return `${holder.name} has no free rune slot.`;
  const take = (items: Item[]): Item[] =>
    items.flatMap(i => {
      if (i.id === runeItemId) return i.quantity > 1 ? [{ ...i, quantity: i.quantity - 1 }] : [];
      return isContainer(i) ? [{ ...i, contents: take(i.contents) }] : [i];
    });
  // Its own id in the slot (`holder~rune`), so a stack left in the pack is never mistaken for it.
  const taken = new Set((holder.runes ?? []).map(r => (typeof r === "string" ? r : r.id)));
  let id = `${holder.id}~${runeItemId}`;
  for (let n = 2; taken.has(id); n++) id = `${holder.id}~${runeItemId}~${n}`;
  const set: Item = { ...runeItemOf(rune), id, quantity: 1 };
  return take(inventory).map(i => (i.id === itemId ? { ...i, runes: [...(holder.runes ?? []), set] } : i));
}

/** The rune in `itemId`'s slot `index` taken out — back into the inventory as `newItemId`, whole (charges and all) or
 * broken. Returns the new inventory, or why it can't be done. */
export function extractRune(inventory: Item[], itemId: string, index: number, newItemId: string, intact: boolean): Item[] | string {
  const holder = inventory.find(i => i.id === itemId);
  if (!holder || !isRuneHolder(holder)) return "No such weapon or armor.";
  const entry = holder.runes?.[index];
  if (!entry) return `${holder.name} has no rune there.`;
  const runes = holder.runes!.filter((_, n) => n !== index); // entry found above
  const rune = { ...runeItemOf(entry), id: newItemId };
  return [...inventory.map(i => (i.id === itemId ? { ...i, runes } : i)), intact ? rune : brokenRuneItem(rune, newItemId)];
}
