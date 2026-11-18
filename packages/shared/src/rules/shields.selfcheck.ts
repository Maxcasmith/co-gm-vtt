// Standalone check for shields and armor wear — `tsx src/rules/shields.selfcheck.ts` from packages/shared.
// Asserts: each tier's AC lands in calcAC; an old +2 "Shield" reads as a Round Shield; a Strapped Buckler on the arm counts
// and makes the off-hand weapon Cumbersome (no Light, no Finesse, Heavy — so no two-weapon bonus attack); Shield Bash is
// the shield's AC as flat damage with Push, and only on shields that have it; armor under its Strength minimum is −10 ft;
// Stealth Disadvantage comes from body armor or a shield.
import type { Character } from "../types/character.ts";
import { calcAC } from "../types/characterTraits.ts";
import { offhandAttackFor } from "../types/character.ts";
import { Armor, Weapon } from "../types/items.ts";
import { SRD_ARMOR } from "../types/armorCatalog.ts";
import { SRD_WEAPONS } from "../types/itemCatalog.ts";
import { equippedShield, pickStrappedShield, shieldBashFor, shieldHas, shieldSpec, strappedShield } from "./shields.ts";
import { armorSpeedPenaltyFt, stealthDisadvantageFrom } from "./armorWear.ts";
import { speedFt } from "./exhaustion.ts";

// No node:assert here — shared has no Node types (see armorLegend.selfcheck.ts).
const assert = { equal(actual: unknown, expected: unknown, what = ""): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
} };

const shield = (name: string) => new Armor({ ...SRD_ARMOR[name]!, id: name });
const fighter = (inventory: (Armor | Weapon)[], equipment: Character["equipment"], str = 16): Character => ({
  name: "T", class: "Fighter", level: 1, speed: 30, stats: { str, dex: 10, con: 12, int: 10, wis: 10, cha: 10 }, inventory, equipment,
} as unknown as Character);

// AC per tier: unarmored 10 + shield.
for (const [name, ac] of [["Buckler", 11], ["Round Shield", 12], ["Heater Shield", 12], ["Kite Shield", 13], ["Tower Shield", 13]] as const)
  assert.equal(calcAC(fighter([shield(name)], { offHand: name })), ac, name);

// An old +2 "Shield" (before variants): a Round Shield, same AC.
const legacy = new Armor({ id: "old", name: "Shield", description: "+2 AC bonus.", quantity: 1, armorType: "none", acBonus: 2, isShield: true });
assert.equal(shieldSpec(legacy), shieldSpec({ name: "Round Shield" }));
assert.equal(calcAC(fighter([legacy], { offHand: "old" })), 12);

// Strapped Buckler on the arm: worn, and the off-hand Dagger is Cumbersome.
const dagger = (id: string) => new Weapon({ ...SRD_WEAPONS.Dagger!, id });
const strapped = strappedShield("Buckler", "sb")!;
const twoDaggers = fighter([strapped, dagger("d1"), dagger("d2")], { shieldArm: "sb", mainHand: "d1", offHand: "d2" });
assert.equal(equippedShield(twoDaggers)?.name, "Strapped Buckler");
assert.equal(calcAC(twoDaggers), 11);
assert.equal(offhandAttackFor(twoDaggers), undefined, "a Cumbersome off-hand dagger isn't Light: no two-weapon bonus attack");
assert.equal(offhandAttackFor(fighter([dagger("d1"), dagger("d2")], { mainHand: "d1", offHand: "d2" }))?.isOffhand, true, "without the buckler it is");

// Strapped: any Light or Medium shield, never a Heavy one; only Strapped ones are Free Handed.
assert.equal(strappedShield("Tower Shield", "x"), undefined, "a Heavy shield can't be Strapped");
assert.equal(strappedShield("Kite Shield", "x"), undefined);
assert.equal(shieldHas(strappedShield("Round Shield", "x")!, "Free Handed"), true);
assert.equal(shieldHas(shield("Round Shield"), "Free Handed"), false);
assert.equal(shieldHas({ name: "Tower Shield", strapped: true }, "Free Handed"), false, "a hand-made strapped Heavy still isn't");
for (const roll of [0, 0.3, 0.6, 0.999]) assert.equal(shieldSpec(pickStrappedShield(roll, "x")).tier !== "heavy", true, `roll ${roll}`);

// Bash: flat damage = the shield's AC, Push. A Heater Shield can't Bash.
const bash = shieldBashFor(fighter([shield("Tower Shield")], { offHand: "Tower Shield" }));
assert.equal(bash?.damage, "3");
assert.equal(bash?.mastery, "Push");
assert.equal(shieldBashFor(fighter([shield("Heater Shield")], { offHand: "Heater Shield" })), undefined);

// Strength minimums: Tower Shield 15, Plate 15; Kite has none. −10 ft once, however many pieces.
assert.equal(armorSpeedPenaltyFt(fighter([shield("Tower Shield")], { offHand: "Tower Shield" }, 14)), -10);
assert.equal(armorSpeedPenaltyFt(fighter([shield("Tower Shield")], { offHand: "Tower Shield" }, 15)), 0);
assert.equal(armorSpeedPenaltyFt(fighter([shield("Kite Shield")], { offHand: "Kite Shield" }, 8)), 0);
const plate = new Armor({ ...SRD_ARMOR["Plate Armour"]!, id: "p" });
assert.equal(speedFt(fighter([plate, shield("Tower Shield")], { body: "p", offHand: "Tower Shield" }, 13)), 20);
// An old Plate saved before the field: read off the catalog by name.
const oldPlate = new Armor({ ...SRD_ARMOR["Plate Armour"]!, id: "p", strength: undefined, stealthDisadvantage: undefined });
assert.equal(speedFt(fighter([oldPlate], { body: "p" }, 13)), 20);

// Stealth.
assert.equal(stealthDisadvantageFrom(fighter([shield("Kite Shield")], { offHand: "Kite Shield" }))?.name, "Kite Shield");
assert.equal(stealthDisadvantageFrom(fighter([oldPlate], { body: "p" }))?.name, "Plate Armour");
assert.equal(stealthDisadvantageFrom(fighter([shield("Round Shield")], { offHand: "Round Shield" })), undefined);

console.log("shields selfcheck ok");
