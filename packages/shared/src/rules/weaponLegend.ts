// Weapon Legend (Max, 2026-10-31): every weapon's own meter, on the item (so it travels with the weapon), 0..1000.
// Each 250 is +1 to hit and damage and one rune slot (runes.ts), up to +3 at 750. A kill with it is +1, a won fight
// +1 for each weapon its wielder had equipped; nothing takes legend away. A mage staff (a Staff focus that is also a
// weapon) also counts its wielder's spell kills. The meter is stored as `legend`; `attackBonus` is always its tier, so
// every reader of the +N works as is. A weapon from before the meter (or a +N from loot) starts at its +N's milestone.
// Wands have their own gauge (wandCores.ts).
import type { Character } from "../types/character.ts";
import { isWeapon, type Item, type Weapon } from "../types/items.ts";

export const WEAPON_LEGEND = { max: 1000, perTier: 250, maxTier: 3, kill: 1, win: 1 } as const;

const clampLegend = (n: number): number => Math.max(0, Math.min(WEAPON_LEGEND.max, Math.round(n)));

/** The weapon's meter — unset reads as the milestone of the +N it already has. */
export const weaponLegend = (w: Pick<Weapon, "legend" | "attackBonus">): number =>
  w.legend ?? clampLegend((w.attackBonus ?? 0) * WEAPON_LEGEND.perTier);

/** The +N a meter reading earns: 0..3. */
export const legendTier = (legend: number): number =>
  Math.min(WEAPON_LEGEND.maxTier, Math.floor(clampLegend(legend) / WEAPON_LEGEND.perTier));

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
