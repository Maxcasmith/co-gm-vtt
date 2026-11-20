// npx tsx src/rules/enemySkill.selfcheck.ts — Hunter's Echo's DC/chance math, the opt-in gate, and learning into slots.
// shared has no node types — a tiny assert, as preparation.selfcheck does.
const assert = {
  equal(actual: unknown, expected: unknown) { if (actual !== expected) throw new Error(`${String(actual)} !== ${String(expected)}`); },
  deepEqual(actual: unknown, expected: unknown) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`); },
};
import type { Character } from "../types/character.ts";
import type { EnemyMove, EnemySkill } from "../types/combat.ts";
import { enemySkillSlots, hasEnemySkill, learnEnemySkill, learnableMoves, studyBonus, studyChance, studyDc } from "./enemySkill.ts";

const bite: EnemyMove = { kind: "attack", name: "Bite", bonus: 4, damage: "2d4+2" };
const breath: EnemyMove = { id: "fire-breath", kind: "aoe", name: "Fire Breath", range: 60, radius: 30, damage: "18d6", damageType: "Fire", saveAbility: "dex", saveDC: 21, recharge: 5 };

// DCs: 8 + Proficiency Bonus + CR (under 1 counts 0); specials and recharges +2.
assert.equal(studyDc(0.25, bite, 3), 10);
assert.equal(studyDc(1, bite, 3), 11);
assert.equal(studyDc(1, bite, 9), 13); // Proficiency Bonus grows with level
assert.equal(studyDc(17, breath, 13), 32);

// The sanity table: CR 1 bite at Ranger 3 INT 10 is 55%; an adult red dragon's breath stays at the 5% floor until late.
const ranger = (level: number, int: number, choice?: string): Character => ({
  class: "Ranger", level, classes: [{ class: "Ranger", level, subclass: "Hunter" }], stats: { str: 10, dex: 16, con: 12, int, wis: 14, cha: 8 },
  ...(choice ? { featureChoices: { "Hunter's Echo": [choice] } } : {}),
} as unknown as Character);
assert.equal(studyBonus(ranger(3, 10)), 1);
assert.equal(studyChance(studyDc(1, bite, 3), studyBonus(ranger(3, 10))), 0.55);
assert.equal(studyChance(studyDc(17, breath, 13), studyBonus(ranger(13, 12))), 0.05);
assert.equal(studyChance(studyDc(17, breath, 20), studyBonus(ranger(20, 16))), 0.05);
assert.equal(studyChance(1, 30), 0.95);

// The gate: Hunter 3+ that picked Enable; Decline, no pick, or below 3 don't have it.
assert.equal(hasEnemySkill(ranger(3, 10, "Enable")), true);
assert.equal(hasEnemySkill(ranger(3, 10, "Decline")), false);
assert.equal(hasEnemySkill(ranger(3, 10)), false);
assert.equal(hasEnemySkill(ranger(2, 10, "Enable")), false);
assert.equal(enemySkillSlots(ranger(5, 10, "Enable")), 3);
assert.equal(enemySkillSlots(ranger(5, 10)), 0);

// Learnable moves: attacks and actions, never a summon.
const moves = learnableMoves({ attacks: [{ name: "Bite", bonus: 4, damage: "2d4+2" }], actions: [breath, { id: "s", kind: "summon", name: "Call Kin", templateRole: "Brute", count: 2, triggerRoundsUnchallenged: 2 }] });
assert.deepEqual(moves.map(m => m.name), ["Bite", "Fire Breath"]);

// Learning: fills a free slot; full slots need a replacement; a known move isn't learned twice.
const skill = (name: string): EnemySkill => ({ id: `attack:${name}`, name, from: "Wolf", cr: 0.25, move: { kind: "attack", name, bonus: 4, damage: "1d6" } });
const two = [skill("Bite"), skill("Claw")];
assert.deepEqual(learnEnemySkill([skill("Bite")], skill("Claw"), 2)?.map(s => s.name), ["Bite", "Claw"]);
assert.equal(learnEnemySkill(two, skill("Gore"), 2), null);
assert.deepEqual(learnEnemySkill(two, skill("Gore"), 2, "attack:Bite")?.map(s => s.name), ["Gore", "Claw"]);
assert.equal(learnEnemySkill(two, skill("Bite"), 3), null);
console.log("enemySkill.selfcheck: all assertions passed");
