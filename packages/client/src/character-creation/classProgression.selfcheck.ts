// Invariants for the 2024 class tables (classProgression.ts) — no test framework in this repo, so
// this is the one runnable check: `npx tsx src/character-creation/classProgression.selfcheck.ts`
// from packages/client.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  CLASS_PROGRESSION, SUBCLASSES, classLabel, columnChanges, invocationPicks, levelGains, maxSpellLevel, spellPicks,
} from "./classProgression.ts";

const csv = readFileSync(new URL("../../../api/storage/spells/Spells.csv", import.meta.url), "utf8");
const SPELL_NAMES = new Set([...csv.matchAll(/^"([^"]+)"/gm)].map(m => m[1]));
assert.ok(SPELL_NAMES.size > 300, "Spells.csv should parse");

const ASI_LEVELS: Record<string, number[]> = { Fighter: [4, 6, 8, 12, 14, 16], Rogue: [4, 8, 10, 12, 16] };

for (const [cls, p] of Object.entries(CLASS_PROGRESSION)) {
  for (let level = 1; level <= 20; level++) assert.ok(p.levels[level], `${cls} is missing level ${level}`);

  const featLevels = Object.entries(p.levels).filter(([, l]) => l.choices?.some(c => c.kind === "feat")).map(([lvl]) => Number(lvl));
  assert.deepStrictEqual(featLevels, [...(ASI_LEVELS[cls] ?? [4, 8, 12, 16]), 19], `${cls} ASI/Epic Boon levels`);

  // Subclass pick at 3 — skipped (not blocking) while a class has no subclass (Artificer).
  const at3 = levelGains(cls, 3).choices.some(c => c.kind === "subclass");
  assert.strictEqual(at3, (SUBCLASSES[cls] ?? []).length > 0, `${cls} subclass pick at 3`);

  for (const col of [p.cantrips, p.prepared, p.invocations, ...(p.columns ?? []).map(c => c.values)]) {
    if (col) assert.strictEqual(col.length, 20, `${cls} column length`);
  }
  for (const col of [p.cantrips, p.prepared, p.invocations]) {
    if (col) col.forEach((n, i) => assert.ok(i === 0 || n >= col[i - 1]!, `${cls} column never shrinks`));
  }

  for (const sub of SUBCLASSES[cls] ?? []) {
    assert.strictEqual(sub.class, cls);
    assert.ok(sub.srd, `${sub.name} — only SRD 5.2.1 subclasses so far`);
    for (let level = 1; level <= 20; level++) {
      for (const s of levelGains(cls, level, sub.name, { Land: ["Arid"] }).spells) assert.ok(SPELL_NAMES.has(s.name), `${sub.name} grants unknown spell ${s.name}`);
    }
  }
  for (let level = 1; level <= 20; level++) {
    for (const s of levelGains(cls, level).spells) assert.ok(SPELL_NAMES.has(s.name), `${cls} grants unknown spell ${s.name}`);
  }
}

// Every land's circle spells exist, and each is granted exactly once across levels 3-9.
for (const land of ["Arid", "Polar", "Temperate", "Tropical"]) {
  const all = [3, 5, 7, 9].flatMap(l => levelGains("Druid", l, "Circle of the Land", { Land: [land] }).spells.map(s => s.name));
  assert.strictEqual(new Set(all).size, all.length, `${land} spells granted once`);
  for (const s of all) assert.ok(SPELL_NAMES.has(s), `${land} circle spell ${s}`);
}

// Spell picks: level-1 totals match creation, then the table deltas.
assert.deepStrictEqual(spellPicks("Wizard", 0, 1), { cantrips: 3, spells: 6 });
assert.deepStrictEqual(spellPicks("Wizard", 4, 5), { cantrips: 0, spells: 2 });
assert.deepStrictEqual(spellPicks("Cleric", 0, 1), { cantrips: 3, spells: 4 });
assert.deepStrictEqual(spellPicks("Bard", 3, 4), { cantrips: 1, spells: 1 });
assert.deepStrictEqual(spellPicks("Sorcerer", 1, 2), { cantrips: 0, spells: 2 });
assert.deepStrictEqual(spellPicks("Paladin", 0, 1), { cantrips: 0, spells: 2 });
assert.deepStrictEqual(spellPicks("Fighter", 4, 5), { cantrips: 0, spells: 0 });
assert.strictEqual(invocationPicks("Warlock", 1, 2), 2);
assert.strictEqual(invocationPicks("Warlock", 0, 1), 1);
assert.strictEqual(invocationPicks("Wizard", 1, 2), 0);

// Highest preparable level follows the class's own table, even multiclassed.
assert.strictEqual(maxSpellLevel("Wizard", 1), 1);
assert.strictEqual(maxSpellLevel("Wizard", 17), 9);
assert.strictEqual(maxSpellLevel("Paladin", 5), 2);
assert.strictEqual(maxSpellLevel("Ranger", 17), 5);
assert.strictEqual(maxSpellLevel("Warlock", 9), 5);
assert.strictEqual(maxSpellLevel("Fighter", 20), 0);

// Scaling columns.
assert.deepStrictEqual(columnChanges("Barbarian", 8, 9), [{ label: "Rage Damage", from: "+2", to: "+3" }]);
assert.deepStrictEqual(columnChanges("Rogue", 2, 3), [{ label: "Sneak Attack", from: "1d6", to: "2d6" }]);
assert.deepStrictEqual(columnChanges("Rogue", 0, 1), []);

// Sheet label.
assert.strictEqual(
  classLabel({ class: "Fighter", level: 6, classes: [{ class: "Fighter", level: 3, subclass: "Champion" }, { class: "Rogue", level: 3, subclass: "Thief" }] }),
  "Level 3 Champion Fighter | Level 3 Thief Rogue",
);
assert.strictEqual(classLabel({ class: "Wizard", level: 2 }), "Level 2 Wizard");

console.log("classProgression.selfcheck: all assertions passed");
