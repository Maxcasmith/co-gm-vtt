// Rank (Max, 2026-10-31): a weapon's, armor's or cored wand's +N is its Rank, shown on its own ("Windbreaker", Rank +2), never in
// its name. A weapon's is its Weapon Legend tier (weaponLegend.ts), armor's its Armor Legend tier (armorLegend.ts), a wand's its respect tier (wandCores.ts) — -1, or
// dead. Read off the item every time, never stored.
import { isArmor, isContainer, isWeapon, type Item } from "../types/items.ts";
import { armorLegend, armorLegendTier } from "./armorLegend.ts";
import { wandRespect, wandTierStep } from "../types/wandCores.ts";
import { legendTier, weaponLegend } from "./weaponLegend.ts";

/** The item's Rank: 0..3 for a weapon or armor, -1..3 for a cored wand, null for a dead wand; undefined if it has none. */
export function itemRank(item: Item): number | null | undefined {
  if (isWeapon(item)) return legendTier(weaponLegend(item));
  if (isArmor(item)) return armorLegendTier(armorLegend(item));
  if (item.wandCore) return wandTierStep(wandRespect(item));
  return undefined;
}

/** The Rank as it's shown: "+2", "−1", "Dead"; undefined for +0 and for items without one. */
export function rankLabel(item: Item): string | undefined {
  const rank = itemRank(item);
  if (rank === undefined || rank === 0) return undefined;
  return rank === null ? "Dead" : rank > 0 ? `+${rank}` : `−${-rank}`;
}

const WEAPON_RANK = /^\+(\d)\s+(?=\S)/;
const WAND_RANK = /^(?:[+\-−]\d|Dead)\s+(?=\S)/;

/** Takes the +N off the front of weapons' and cored wands' names ("+1 Longsword", "Dead Dragon Horn Wand"), from before
 * Rank was its own thing. A weapon whose name claimed more than its +N keeps the name's. Mutates the items (containers'
 * contents too); read-time repair (api storage.ts), like refreshWandText. */
export function stripRankFromNames(items: Item[] | undefined): void {
  const walk = (list: Item[]) => list.forEach(i => {
    if (isWeapon(i)) {
      const m = WEAPON_RANK.exec(i.name);
      if (m) {
        i.name = i.name.slice(m[0].length);
        if (i.legend === undefined) i.attackBonus = Math.max(i.attackBonus ?? 0, Math.min(3, Number(m[1])));
      }
    } else if (i.wandCore) {
      i.name = i.name.replace(WAND_RANK, "");
    }
    if (isContainer(i)) walk(i.contents);
  });
  walk(items ?? []);
}
