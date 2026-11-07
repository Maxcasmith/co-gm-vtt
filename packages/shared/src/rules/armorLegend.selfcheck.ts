// Standalone check for Armor Legend — `tsx src/rules/armorLegend.selfcheck.ts` from packages/shared.
// Asserts: tier bands at 750/1800/3000 capped at +3, the meter holds to 3000, the +N lands in AC on body armor and on a
// trained Shield only, and the Rank shows it.
import type { Character } from "../types/character.ts";
import { calcAC } from "../types/characterTraits.ts";
import { ChainMail, Shield } from "../types/itemCatalog.ts";
import { armorLegendTier, equippedArmor, withArmorLegend } from "./armorLegend.ts";
import { rankLabel } from "./itemRank.ts";

const bands: [number, number][] = [[0, 0], [749, 0], [750, 1], [1799, 1], [1800, 2], [2999, 2], [3000, 3], [4000, 3]];
for (const [legend, tier] of bands) if (armorLegendTier(legend) !== tier) throw new Error(`legend ${legend} should be +${tier}`);
if (withArmorLegend({ ...new ChainMail(), legend: 2999 }, 5).legend !== 3000) throw new Error("the meter tops out at 3000");

const mail = { ...new ChainMail(), id: "m", legend: 1800 };
const shield = { ...new Shield(), id: "s", legend: 750 };
const hero = (cls: string): Character => ({
  name: "T", class: cls, level: 1, stats: { str: 14, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
  inventory: [mail, shield], equipment: { body: "m", offHand: "s" },
} as unknown as Character);
if (calcAC(hero("Fighter")) !== 21) throw new Error(`Fighter: chain mail 16+2, shield 2+1 → 21, got ${calcAC(hero("Fighter"))}`);
if (calcAC(hero("Wizard")) !== 18) throw new Error(`Wizard: untrained shield gives nothing, +N included → 18, got ${calcAC(hero("Wizard"))}`);
if (equippedArmor(hero("Fighter")).length !== 2) throw new Error("body armor and the shield in hand are both worn");
if (rankLabel(mail) !== "+2" || rankLabel(shield) !== "+1") throw new Error("armor shows its Rank");

console.log("armorLegend selfcheck ok");
