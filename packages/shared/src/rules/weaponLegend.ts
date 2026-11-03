// Weapon Legend (Max, 2026-10-31): every weapon's own meter, on the item (so it travels with the weapon), 0..1000.
// Milestones 250/600/1000 grant +1/+2/+3 to hit and damage and one rune slot each (runes.ts). A kill with it is +1, a won fight
// +1 for each weapon its wielder had equipped; nothing takes legend away. A mage staff (a Staff focus that is also a
// weapon) also counts its wielder's spell kills. The meter is stored as `legend`; `attackBonus` is always its tier, so
// every reader of the +N works as is. A weapon from before the meter (or a +N from loot) starts at its +N's milestone.
// Wands have their own gauge (wandCores.ts).
import type { Character } from "../types/character.ts";
import { flattenInventory, isWeapon, type Item, type Weapon } from "../types/items.ts";

export const WEAPON_LEGEND = { max: 1000, milestones: [0, 250, 600, 1000], maxTier: 3, kill: 1, win: 1 } as const;

const clampLegend = (n: number): number => Math.max(0, Math.min(WEAPON_LEGEND.max, Math.round(n)));

/** The weapon's meter — unset reads as the milestone of the +N it already has. */
export const weaponLegend = (w: Pick<Weapon, "legend" | "attackBonus">): number =>
  clampLegend(w.legend ?? WEAPON_LEGEND.milestones[Math.max(0, Math.min(3, w.attackBonus ?? 0))]!);

/** The +N a meter reading earns: 0..3. */
export const legendTier = (legend: number): number =>
  WEAPON_LEGEND.milestones.filter(n => n <= clampLegend(legend)).length - 1;

/** The weapon with its meter moved by `delta` (held to max) and its +N set to match. */
export function withLegend<T extends Weapon>(w: T, delta: number): T {
  const legend = clampLegend(weaponLegend(w) + delta);
  return { ...w, legend, attackBonus: legendTier(legend) };
}

/** A staff that is both a weapon and a spellcasting focus — its wielder's spell kills count toward its legend. Read off
 * its kind, never its name: a renamed staff is still a staff. */
export const isMageStaff = (item: Item): item is Weapon =>
  isWeapon(item) && !!item.spellcastingFocus && /staff/i.test(item.baseWeapon ?? "");

/** The weapons in `character`'s hands. */
export function equippedWeapons(character: Pick<Character, "inventory" | "equipment">): Weapon[] {
  const held = [character.equipment?.mainHand, character.equipment?.offHand];
  return (character.inventory ?? []).filter((i): i is Weapon => held.includes(i.id) && isWeapon(i));
}

/** Preserve already-earned ranks and rune slots when loading weapons from the former curve. */
export function refreshWeaponLegend(items: Item[] | undefined): void {
  for (const item of flattenInventory(items ?? [])) {
    if (!isWeapon(item)) continue;
    item.legend = Math.max(weaponLegend(item), WEAPON_LEGEND.milestones[Math.max(0, Math.min(3, item.attackBonus ?? 0))]!);
    item.attackBonus = legendTier(item.legend);
  }
}
