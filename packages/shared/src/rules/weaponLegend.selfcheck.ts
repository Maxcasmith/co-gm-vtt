// Standalone check for Weapon Legend — `tsx src/rules/weaponLegend.selfcheck.ts` from packages/shared.
// Asserts: tier bands at 250/600/1000 capped at +3, an unset meter starts at its +N's milestone, the meter holds to
// 1000 with attackBonus following it, and a mage staff is read off its kind and focus, not its name.
import type { Weapon } from "../types/items.ts";
import { equippedWeapons, isMageStaff, legendTier, weaponLegend, withLegend, refreshWeaponLegend } from "./weaponLegend.ts";

const sword: Weapon = { id: "w", type: "weapon", name: "Dragonsbane", description: "", quantity: 1, damage: "1d8", damageType: "slashing", attackBonus: 0, range: 5, properties: [], isFinesse: false, baseWeapon: "Longsword" };

const bands: [number, number][] = [[0, 0], [249, 0], [250, 1], [599, 1], [600, 2], [999, 2], [1000, 3], [1200, 3]];
for (const [legend, tier] of bands) if (legendTier(legend) !== tier) throw new Error(`legend ${legend} should be +${tier}, got +${legendTier(legend)}`);

if (weaponLegend(sword) !== 0) throw new Error("a plain weapon starts at 0");
if (weaponLegend({ ...sword, attackBonus: 1 }) !== 250) throw new Error("a +1 weapon starts at 250");
if (weaponLegend({ ...sword, attackBonus: 9 }) !== 1000) throw new Error("a seed past the top holds at 1000");

const up = withLegend({ ...sword, legend: 249 }, 1);
if (up.legend !== 250 || up.attackBonus !== 1) throw new Error(`a kill at 249 should make +1: ${JSON.stringify(up)}`);
const won = withLegend({ ...sword, attackBonus: 2 }, 1);
if (won.legend !== 601 || won.attackBonus !== 2) throw new Error(`a win on a fresh +2 should make 601/+2: ${JSON.stringify(won)}`);
if (withLegend({ ...sword, legend: 999 }, 5).legend !== 1000) throw new Error("the meter tops out at 1000");

if (weaponLegend({ ...sword, legend: 1000 }) !== 1000) throw new Error("a full meter reads as 1000");
if (withLegend({ ...sword, legend: 999 }, 1).attackBonus !== 3) throw new Error("reaching the cap grants +3");

const staff: Weapon = { ...sword, id: "s", name: "Whisperwood", baseWeapon: "Quarterstaff", spellcastingFocus: true };
if (!isMageStaff(staff)) throw new Error("a Quarterstaff focus is a mage staff whatever it's called");
if (isMageStaff({ ...staff, spellcastingFocus: false })) throw new Error("a plain Quarterstaff isn't a mage staff");
if (isMageStaff({ ...sword, spellcastingFocus: true })) throw new Error("a focus that isn't a staff isn't a mage staff");
if (isMageStaff({ id: "orb", type: "item", name: "Staff Orb", description: "", quantity: 1, spellcastingFocus: true })) throw new Error("a focus alone isn't a mage staff");

const wand = { id: "wand", type: "item", name: "Wand", description: "", quantity: 1, wandCore: "dragonHorn" } as never;
const held = equippedWeapons({ inventory: [sword, staff, wand], equipment: { mainHand: "w", offHand: "wand" } });
if (held.length !== 1 || held[0]!.id !== "w") throw new Error(`only the held weapon counts, never a wand: ${JSON.stringify(held.map(w => w.id))}`);

console.log("weaponLegend selfcheck ok");

const legacy = { ...sword, legend: 750, attackBonus: 3 };
refreshWeaponLegend([legacy]);
if (legacy.legend !== 1000 || legacy.attackBonus !== 3) throw new Error('old ranks must survive the new curve');
