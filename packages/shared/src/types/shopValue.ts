// Shop prices and haggling (Max, 2026-11-04). All money here is copper pieces. An item's price is its RAW cost, plus
// its Rank at the 2024 DMG's rarity price (+1 Uncommon, +2 Rare, +3 Very Rare; body armor one rarity up) and every rune set in it, moved by the
// shop's lifestyle (Squalid −50% … Aristocratic +100%). A shop buys at half its own price.
//
// Haggling is a trade proposal: what the player gives (items, coin) against what they take. The gap is what the
// shopkeeper loses on it; past HAGGLE.maxGapPct of their side they won't hear it, under that a Charisma check against
// a DC that grows with the gap (and falls the better the shopkeeper likes the speaker) decides it, and a failure
// comes back as a counter-offer that closes some of the gap.
import { itemRank } from "../rules/itemRank.ts";
import { isArmor, isWeapon, type Item } from "./items.ts";
import { runeItemOf } from "./runes.ts";

/** 2024 DMG magic item price by rarity: none, Uncommon, Rare, Very Rare, Legendary. */
const RARITY_GP = [0, 400, 4000, 40000, 200000] as const;

/** `maxTries`: failed haggles in a day before the shopkeeper stops hearing them (their last counter-offer stands). */
export const HAGGLE = { maxGapPct: 0.3, buybackPct: 0.5, retryDc: 2, maxTries: 3 } as const;
export type HaggleSkill = "Persuasion" | "Deception" | "Intimidation";
export const HAGGLE_SKILLS: readonly HaggleSkill[] = ["Persuasion", "Deception", "Intimidation"];

/** What the item is worth in gp before the shop's markup. */
export function itemWorthGp(item: Item): number {
  const rank = itemRank(item) ?? 0;
  const runes = isWeapon(item) || isArmor(item) ? (item.runes ?? []).reduce((n, r) => n + (runeItemOf(r).cost ?? 0), 0) : 0;
  // Armor +N sits a rarity above a weapon's or shield's +N (2024 DMG: Armor +1 is Rare, Shield +1 Uncommon).
  const rarity = rank && rank > 0 ? rank + (isArmor(item) && !item.isShield ? 1 : 0) : 0;
  return (item.cost ?? 0) + RARITY_GP[rarity]! + runes;
}

/** One of `item` bought from a shop whose prices sit `priceModPct` off RAW, in cp. Never under 1 cp. */
export const sellPriceCp = (item: Item, priceModPct: number): number =>
  Math.max(1, Math.round(itemWorthGp(item) * 100 * (1 + priceModPct / 100)));

/** What the shop pays for one of `item`, in cp. */
export const buyPriceCp = (item: Item, priceModPct: number): number =>
  Math.floor(sellPriceCp(item, priceModPct) * HAGGLE.buybackPct);

/** The shopkeeper's side of it: the bits of a temperament (api recruit.ts) haggling reads, 0..1, and their feelings for the
 * speaker, 0..100 with 50 neutral (relationships.md). */
export interface HaggleTemper { greed: number; bargaining: number; relationship: number }

/** Gap as a share of what the shopkeeper hands over: null when they won't haggle that far, 0 when the deal is fair,
 * else the DC. */
export function haggleDc(gapCp: number, theirSideCp: number, t: HaggleTemper, retries: number): { gapPct: number; dc: number | null } {
  const gapPct = theirSideCp > 0 ? Math.max(0, gapCp) / theirSideCp : 0;
  if (gapPct > HAGGLE.maxGapPct) return { gapPct, dc: null };
  if (gapPct === 0) return { gapPct, dc: 0 };
  // Feelings as recruiting weighs them: 10 points either side of neutral is 1 off or on the DC, 5 at most.
  const feelings = Math.max(-5, Math.min(5, Math.round((t.relationship - 50) / 10)));
  const dc = 10 + Math.round(gapPct * 50) + Math.round((t.greed - 0.5) * 4) - Math.round((t.bargaining - 0.5) * 4) - feelings + HAGGLE.retryDc * retries;
  return { gapPct, dc: Math.max(5, dc) };
}

/** After a failed check by `failBy`: the coin the player would still have to add, in cp — a near miss asks a little,
 * a miss by 10 or more asks the whole gap. */
export const counterOfferCp = (gapCp: number, failBy: number): number =>
  Math.ceil(gapCp * Math.min(1, Math.max(1, failBy) / 10));
