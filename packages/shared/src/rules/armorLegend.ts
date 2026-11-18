// Armor Legend (Max, 2026-11-06): Weapon Legend (weaponLegend.ts) for body armor and shields — the meter on the item,
// milestones grant +1/+2/+3 AC (2024 DMG Armor/Shield +1..+3) and one rune slot each, for defensive runes (wards,
// runes.ts). Instead of a kill, every attack that hits the wearer is +1 on each piece worn, whatever the damage; a won
// fight is +1 for each, as with weapons. Hits come faster than kills, so the curve is three times as long — at the same
// proportions (25% / 60% / 100%), so the meter's ticks sit where a weapon's do. The +N is read off the meter every time.
import type { Character } from "../types/character.ts";
import { isArmor, type Armor } from "../types/items.ts";

export const ARMOR_LEGEND = { max: 3000, milestones: [0, 750, 1800, 3000], maxTier: 3, hit: 1, win: 1 } as const;

const clamp = (n: number): number => Math.max(0, Math.min(ARMOR_LEGEND.max, Math.round(n)));

/** The piece's meter; unset reads as 0. */
export const armorLegend = (a: Pick<Armor, "legend">): number => clamp(a.legend ?? 0);

/** The +N to AC a meter reading earns: 0..3. */
export const armorLegendTier = (legend: number): number =>
  ARMOR_LEGEND.milestones.filter(n => n <= clamp(legend)).length - 1;

/** The armor with its meter moved by `delta` (held to max). */
export const withArmorLegend = <T extends Armor>(a: T, delta: number): T => ({ ...a, legend: clamp(armorLegend(a) + delta) });

/** What `character` wears: the body armor and the shield (in the off hand, or strapped to the arm). */
export function equippedArmor(character: Pick<Partial<Character>, "inventory" | "equipment">): Armor[] {
  const worn = [character.equipment?.body, character.equipment?.offHand, character.equipment?.shieldArm];
  return (character.inventory ?? []).filter((i): i is Armor => worn.includes(i.id) && isArmor(i));
}
