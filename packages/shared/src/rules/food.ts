// Food (Max, 2026-11-07): a Long Rest needs a food pot of foodPerHead (house rule, default 20) per resting hero. Everyone
// puts in what they like from their pack; at or over target it's all eaten and the rest is fed, under it nothing is
// eaten and every rester gains an Exhaustion level instead of losing one. Food is any item worth points — no flags.
import type { ItemProps } from "../types/items.ts";

/** Every food a shop sells. Points track price; a day's Rations feeds one head. */
export const FOOD_ITEMS: readonly ItemProps[] = [
  { id: "rations", name: "Rations (1 day)", description: "Hardtack, jerky and dried fruit wrapped in waxed cloth.", quantity: 1, type: "food", cost: 0.5, weight: 2, foodPoints: 20 },
  { id: "bread", name: "Bread", description: "A round loaf, good for a day or two.", quantity: 1, type: "food", cost: 0.02, weight: 0.5, foodPoints: 3 },
  { id: "cheese", name: "Cheese", description: "A wedge of hard cheese.", quantity: 1, type: "food", cost: 0.1, weight: 0.5, foodPoints: 5 },
  { id: "salted-meat", name: "Salted Meat", description: "A slab of salt-cured meat that keeps for weeks.", quantity: 1, type: "food", cost: 0.2, weight: 1, foodPoints: 10 },
  { id: "dried-fruit", name: "Dried Fruit", description: "A twist of dried apples and figs.", quantity: 1, type: "food", cost: 0.05, weight: 0.25, foodPoints: 4 },
  { id: "meat-pie", name: "Meat Pie", description: "A hand pie of meat and gravy in a thick crust.", quantity: 1, type: "food", cost: 0.05, weight: 0.5, foodPoints: 6 },
  { id: "smoked-fish", name: "Smoked Fish", description: "A whole fish, smoked hard.", quantity: 1, type: "food", cost: 0.15, weight: 1, foodPoints: 8 },
];

/** A fresh copy of the catalog food with this id. Throws on an id the catalog lacks — only code names ids here. */
export function foodItem(id: string): ItemProps {
  const food = FOOD_ITEMS.find(f => f.id === id);
  if (!food) throw new Error(`No food "${id}"`);
  return { ...food };
}

const BY_NAME = new Map(FOOD_ITEMS.map(f => [f.name.toLowerCase(), f.foodPoints ?? 0]));
// Saves and DM grants name food loosely ("Rations", "Ration") — every one of those is a day's rations.
const RATIONS = /^rations?\b/i;

/** Points one of this item puts in the pot: its own, else the catalog's by name, else 0. */
export function foodPointsOf(item: { name: string; foodPoints?: number | undefined }): number {
  if (item.foodPoints !== undefined) return item.foodPoints;
  const name = item.name.trim();
  return BY_NAME.get(name.toLowerCase()) ?? (RATIONS.test(name) ? 20 : 0);
}

/** Total food points a pack carries. */
export const foodPoints = (c: { inventory?: Array<{ name: string; quantity?: number | undefined; foodPoints?: number | undefined }> | undefined }): number =>
  (c.inventory ?? []).reduce((n, i) => n + foodPointsOf(i) * (i.quantity ?? 1), 0);

/** Enough units of `stock` to reach `target`, smallest-value units first so the big ones keep — null if all of it
 * falls short. ponytail: greedy, may overshoot more than a best fit would; fine for a few items a day. */
export function pickFood<T extends { item: { name: string; quantity?: number | undefined; foodPoints?: number | undefined } }>(stock: T[], target: number): Array<{ entry: T; qty: number }> | null {
  const sorted = stock.filter(s => foodPointsOf(s.item) > 0).sort((a, b) => foodPointsOf(a.item) - foodPointsOf(b.item));
  const out: Array<{ entry: T; qty: number }> = [];
  let total = 0;
  for (const entry of sorted) {
    if (total >= target) break;
    const each = foodPointsOf(entry.item);
    const qty = Math.min(entry.item.quantity ?? 1, Math.ceil((target - total) / each));
    out.push({ entry, qty });
    total += qty * each;
  }
  return total >= target ? out : null;
}

/** `inventory` with `picks` eaten — a stack drops by what was eaten, gone at none. */
export function eatFood<T extends { id: string; quantity: number }>(inventory: T[], picks: Array<{ itemId: string; qty: number }>): T[] {
  return inventory.flatMap(i => {
    const qty = i.quantity - picks.filter(p => p.itemId === i.id).reduce((n, p) => n + p.qty, 0);
    return qty === i.quantity ? [i] : qty > 0 ? [{ ...i, quantity: qty }] : [];
  });
}
