// Poisons on weapons and ammunition (Max, 2026-11-11; 2024 Basic Poison): any Alchemy potion whose drink harms — damage,
// or a condition — can coat a weapon or up to three pieces of ammunition instead of being drunk, as a Bonus Action. The
// first hit with it lands the poison on the creature hit (api CoatingHook); unused, it keeps for a minute.
import type { Item } from "../types/items.ts";
import { isAmmunition, isWeapon } from "../types/items.ts";
import type { Coating, ItemDesign } from "../types/magicItems.ts";
import { POTION_DURATION_SECS } from "../types/magicItems.ts";

export const COATING_SECS = 60;
/** 2024 Basic Poison: one dose coats a weapon or up to three pieces of ammunition. */
export const COATED_AMMO = 3;

/** The coating this potion makes, or null — a potion with no harmful drink can't coat anything. */
export function poisonCoating(design: ItemDesign | undefined, nowSecs: number): Coating | null {
  if (design?.base.kind !== "potion") return null;
  const harm = design.parts.find(p => p.kind === "drink" && (p.effect.damage || p.effect.condition));
  if (harm?.kind !== "drink") return null;
  // Cast at the creature hit (api landCoating) — any range, since the arrow already got there; its condition lasts the
  // potion's duration in rounds (an elixir's as a long rest's 8 hours).
  const d = design.duration ?? "1h";
  const rounds = Math.ceil((d === "longRest" ? 8 * 3600 : POTION_DURATION_SECS[d]) / 6);
  return {
    name: design.name, dc: design.dc ?? 13, expiresAtSecs: nowSecs + COATING_SECS,
    effect: { ...harm.effect, target: "ranged", rangeFt: 600, ...(harm.effect.condition ? { rounds } : {}) },
  };
}

/** Whether a poison can go on this item: a weapon, or ammunition. */
export const coatable = (item: Item) => isWeapon(item) || isAmmunition(item);

/** Its coating while it still keeps, else undefined. */
export const liveCoating = (item: Pick<Item, "coating"> | undefined, nowSecs: number): Coating | undefined =>
  item?.coating && item.coating.expiresAtSecs > nowSecs ? item.coating : undefined;

const coatedId = (baseId: string, poison: string) => `${baseId}~${poison.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
const baseIdOf = (id: string) => id.split("~")[0]!;

/** The pack with `targetId` coated: a weapon carries the coating itself; ammunition splits off up to three pieces as a
 * stack of its own ("Arrow (Wyvern Poison)") placed before the rest, so it's fired first. The same poison on the same
 * ammunition again adds to that stack and freshens its minute. */
export function coatInInventory(inv: Item[], targetId: string, coating: Coating): Item[] {
  const target = inv.find(i => i.id === targetId);
  if (!target || !coatable(target)) return inv;
  if (!isAmmunition(target) || target.coating) return inv.map(i => i.id === targetId ? { ...i, coating } : i);
  const n = Math.min(COATED_AMMO, target.quantity);
  const id = coatedId(target.id, coating.name);
  const already = inv.find(i => i.id === id);
  const rest = inv.flatMap(i => i.id === id ? [] : i.id !== targetId ? [i] : i.quantity > n ? [{ ...i, quantity: i.quantity - n }] : []);
  const coated: Item = { ...target, id, name: `${target.name} (${coating.name})`, quantity: n + (already?.quantity ?? 0), coating };
  const at = Math.max(0, rest.findIndex(i => i.id === targetId));
  return [...rest.slice(0, at), coated, ...rest.slice(at)];
}

/** The pack with `itemId`'s coating gone — spent on a hit or run out. A weapon just loses it; coated ammunition goes back
 * into its plain stack (or becomes it again). */
export function uncoatInInventory(inv: Item[], itemId: string): Item[] {
  const item = inv.find(i => i.id === itemId);
  if (!item?.coating) return inv;
  const { coating, ...plain } = item;
  if (!isAmmunition(item) || !itemId.includes("~")) return inv.map(i => i.id === itemId ? plain : i);
  const baseId = baseIdOf(itemId);
  const name = item.name.replace(` (${coating.name})`, "");
  const base = inv.find(i => i.id === baseId);
  if (base) return inv.filter(i => i.id !== itemId).map(i => i.id === baseId ? { ...i, quantity: i.quantity + item.quantity } : i);
  return inv.map(i => i.id === itemId ? { ...plain, id: baseId, name } : i);
}
