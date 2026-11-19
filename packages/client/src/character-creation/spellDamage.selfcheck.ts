// Run: npx tsx src/character-creation/spellDamage.selfcheck.ts (API on :3001) — prints every level 0–1 spell's damage lines.
import assert from "node:assert";
import type { Spell } from "shared";
import { diceRange, spellDamageLines, spellDamageTiers } from "./spellDamage.ts";

assert.deepEqual(diceRange("3d6"), [3, 18]);
assert.deepEqual(diceRange("2d8+3d6"), [5, 34]);
assert.deepEqual(diceRange("1d1+4"), [5, 5]);
assert.deepEqual(diceRange("0d1+0"), [0, 0]);
assert.deepEqual(diceRange("2d4-1"), [1, 7]);

const spells: Spell[] = await (await fetch("http://localhost:3001/api/spells?level=0&level=1")).json();
const lines = (name: string) => spellDamageLines(spells.find(s => s.name === name)!);
assert.deepEqual(lines("Magic Missile").map(l => [l.dice, l.min, l.max]), [["3 × (1d4 + 1)", 6, 15]]);
assert.deepEqual(lines("Ice Knife").map(l => [l.dice, l.min, l.max, !!l.extra]), [["1d10", 1, 10, false], ["2d6", 2, 12, false]]);

const spell = (name: string) => spells.find(s => s.name === name)!;
assert.deepEqual(spellDamageTiers(spell("Chill Touch")), [5, 11, 17]);
assert.deepEqual(spellDamageLines(spell("Chill Touch"), 5).map(l => [l.min, l.max, l.avg]), [[2, 20, 11]]);
assert.deepEqual(spellDamageTiers(spell("Eldritch Blast")), [5, 11, 17]);
assert.deepEqual(spellDamageLines(spell("Eldritch Blast"), 11).map(l => [l.dice, l.max]), [["3 × 1d10", 30]]);
assert.deepEqual(spellDamageTiers(spell("Burning Hands")), [2, 3, 4, 5, 6, 7, 8, 9]);
assert.deepEqual(spellDamageLines(spell("Magic Missile"), 3).map(l => [l.dice, l.min, l.max]), [["5 × (1d4 + 1)", 10, 25]]);

const vals = (name: string, lv?: number) => spellDamageLines(spell(name), lv).map(l => [l.kind, l.dice, l.min, l.max]);
assert.deepEqual(vals("Cure Wounds"), [["heal", "2d8", 2, 16]]);
assert.deepEqual(vals("Cure Wounds", 3), [["heal", "6d8", 6, 48]]);
assert.deepEqual(vals("False Life"), [["tempHp", "2d4 + 4", 6, 12]]);
assert.deepEqual(vals("Healing Word", 2), [["heal", "4d4", 4, 16]]);
assert.ok(spellDamageTiers(spell("False Life")).length > 0);
assert.ok(spellDamageLines(spell("Heroism")).some(l => l.kind === "tempHp"));

for (const s of spells) {
  const lines = spellDamageLines(s);
  if (lines.length) console.log(s.name.padEnd(24), lines.map(l => `${l.kind === "damage" ? "" : l.kind + " "}${l.dice}${l.plusMod ? "+mod" : ""} [${l.types.join("/")}] ${l.min}-${l.max}${l.note ? ` (${l.note})` : ""}`).join(" | "));
}
