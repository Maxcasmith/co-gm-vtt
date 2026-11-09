// The rune data (types/runes.ts), kept free of the item-building rules (and through them rules/srd.ts) so the stat
// functions (rules/magicItemEffects.ts, read by characterTraits) can see what a set rune does.
import type { Item } from "./items.ts";
import type { ItemDesign } from "./magicItems.ts";

export type RuneKey = "fire" | "cold" | "lightning" | "acid" | "thunder" | "fireWard" | "coldWard" | "lightningWard" | "acidWard" | "thunderWard";

/** Offensive runes go in weapons, defensive ones (wards) in armor and shields. */
export type RuneTag = "offensive" | "defensive";

/** A set rune: the rune item itself, or a built-in rune's key (saved before runes were designs). */
export type RuneEntry = RuneKey | Item;
/** A rune item — its design has a rune base. */
export type RuneItem = Item & { design: ItemDesign & { base: { kind: "rune" } } };

const elemental = (name: string, damageType: string): ItemDesign =>
  ({ name: `${name} Rune`, base: { kind: "rune", tag: "offensive" }, parts: [{ kind: "onHit", dice: "1d4", damageType }] });
const ward = (name: string, damageType: string): ItemDesign =>
  ({ name: `${name} Ward`, base: { kind: "rune", tag: "defensive" }, parts: [{ kind: "ward", dice: "1d4", damageType }] });

/** The built-in runes: what loot and a Mystic's shelf carry. */
export const RUNE_DESIGNS: Record<RuneKey, ItemDesign> = {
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

export const RUNE_KEYS = Object.keys(RUNE_DESIGNS) as RuneKey[];

/** The rune design an item is, or undefined: a design with a rune base, or a loose rune saved as a key. */
export function runeDesignOf(item: Item): (ItemDesign & { base: { kind: "rune" } }) | undefined {
  if (item.design?.base.kind === "rune") return item.design as ItemDesign & { base: { kind: "rune" } };
  return item.rune ? (RUNE_DESIGNS[item.rune] as ItemDesign & { base: { kind: "rune" } }) : undefined;
}
export const isRuneItem = (item: Item): boolean => !!runeDesignOf(item);

/** What a set rune does — a saved key is its built-in design. */
export const entryDesign = (entry: RuneEntry): ItemDesign | undefined => (typeof entry === "string" ? RUNE_DESIGNS[entry] : runeDesignOf(entry));
