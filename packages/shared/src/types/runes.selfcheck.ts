// Standalone check for runes — `tsx src/types/runes.selfcheck.ts` from packages/shared.
// Asserts: slots follow the legend tier (none at +0), a rune sets only into a free slot and comes off its stack, a
// broken rune never sets, and taking one out returns it whole or broken while the weapon keeps the rest. Armor holds
// wards on its own (longer) curve, and neither kind of rune sets into the other's holder.
import { Container, type Armor, type Item, type Weapon } from "./items.ts";
import { ChainMail } from "./itemCatalog.ts";
import { brokenRuneItem, extractRune, implantRune, runeItem, runeSlots } from "./runes.ts";

const sword: Weapon = { id: "w", type: "weapon", name: "Longsword", description: "", quantity: 1, damage: "1d8", damageType: "slashing", attackBonus: 0, range: 5, properties: [], isFinesse: false, baseWeapon: "Longsword" };
const fire = { ...runeItem("fire", "r1"), quantity: 2 };
const weaponIn = (inv: Item[] | string) => {
  if (typeof inv === "string") throw new Error(`refused: ${inv}`);
  return inv.find(i => i.id === "w") as Weapon;
};

if (runeSlots(sword) !== 0 || runeSlots({ ...sword, legend: 250 }) !== 1 || runeSlots({ ...sword, legend: 1000 }) !== 3) throw new Error("one slot per legend tier, none at +0, three at the top");
if (typeof implantRune([sword, fire], "w", "r1") !== "string") throw new Error("a +0 weapon has no slot to set a rune in");

const plusOne = { ...sword, legend: 250 };
const once = implantRune([plusOne, fire], "w", "r1");
if (JSON.stringify(weaponIn(once).runes) !== '["fire"]') throw new Error(`the rune should be set: ${JSON.stringify(once)}`);
if ((once as Item[]).find(i => i.id === "r1")?.quantity !== 1) throw new Error("setting one rune takes one off the stack");
if (typeof implantRune(once as Item[], "w", "r1") !== "string") throw new Error("a full weapon takes no more runes");

const plusTwo = { ...sword, legend: 600, runes: ["fire" as const] };
const twice = implantRune([plusTwo, runeItem("fire", "r2")], "w", "r2");
if (JSON.stringify(weaponIn(twice).runes) !== '["fire","fire"]') throw new Error("two of the same rune both set");
if ((twice as Item[]).some(i => i.id === "r2")) throw new Error("the last rune of a stack leaves the pack");
if (typeof implantRune([plusTwo, brokenRuneItem("cold", "b")], "w", "b") !== "string") throw new Error("a broken rune never sets");

const pouch = new Container({ id: "p", name: "Component Pouch", description: "", contents: [runeItem("acid", "r3")], quantity: 1, maxWeight: 5 });
const fromPouch = implantRune([plusOne, pouch], "w", "r3") as Item[];
if (JSON.stringify(weaponIn(fromPouch).runes) !== '["acid"]') throw new Error("a rune in a container sets too");
if ((fromPouch.find(i => i.id === "p") as Container).contents.length !== 0) throw new Error("the rune leaves the container it came from");

const armed = { ...sword, legend: 600, runes: ["fire" as const, "cold" as const] };
const safe = extractRune([armed], "w", 1, "n", true);
if (JSON.stringify(weaponIn(safe).runes) !== '["fire"]') throw new Error("taking out slot 1 leaves slot 0's rune");
const back = (safe as Item[]).find(i => i.id === "n");
if (back?.rune !== "cold" || back.runeBroken) throw new Error(`a safe removal returns the rune whole: ${JSON.stringify(back)}`);
const broke = (extractRune([armed], "w", 0, "n", false) as Item[]).find(i => i.id === "n");
if (broke?.rune !== "fire" || !broke.runeBroken) throw new Error(`a failed prying returns it broken: ${JSON.stringify(broke)}`);
if (typeof extractRune([sword], "w", 0, "n", true) !== "string") throw new Error("an empty slot has nothing to take out");

const mail: Armor = { ...new ChainMail(), id: "a", legend: 750 };
const armorIn = (inv: Item[] | string) => {
  if (typeof inv === "string") throw new Error(`refused: ${inv}`);
  return inv.find(i => i.id === "a") as Armor;
};
if (runeSlots({ ...mail, legend: 749 }) !== 0 || runeSlots(mail) !== 1 || runeSlots({ ...mail, legend: 3000 }) !== 3) throw new Error("armor slots follow its own 750/1800/3000 curve");
if (typeof implantRune([mail, runeItem("fire", "r4")], "a", "r4") !== "string") throw new Error("an offensive rune never sets into armor");
if (typeof implantRune([plusOne, runeItem("fireWard", "r5")], "w", "r5") !== "string") throw new Error("a ward never sets into a weapon");
const warded = implantRune([mail, runeItem("coldWard", "r6")], "a", "r6");
if (JSON.stringify(armorIn(warded).runes) !== '["coldWard"]') throw new Error("a ward sets into armor");
const unwarded = extractRune(warded as Item[], "a", 0, "n", true) as Item[];
if (armorIn(unwarded).runes?.length || unwarded.find(i => i.id === "n")?.rune !== "coldWard") throw new Error("a ward comes out of armor whole");

console.log("runes selfcheck ok");
