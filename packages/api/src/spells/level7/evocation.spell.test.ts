import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { walkParticipant } from '@/combat/runtime/movement.ts';
import { SLUG, bootFixture, castAt, check, concentrationOf, conditionsOf, dungeon, endTurn, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice, withSeq } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 7 evocation', () => {
  beforeAll(async () => {
    await bootFixture('level7-evocation');
    await setLevel(13);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Arcane Sword: a spectral sword strikes a creature within 5 ft — her melee spell attack, 4d12 + her modifier Force', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.9, () => castAt("Mordenkainen's Sword", [], 7, { originGx: 7, originGy: 5 })); // d20 19, d12 11
    const mod = Math.floor(((await getCharacter(SLUG, ARIA))!.stats.int - 10) / 2);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 44 - mod);
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Delayed Blast Fireball: a bead on a point gains 1d6 each time her turn ends; when the spell ends it bursts — 20-ft sphere, Dex save, half on a success', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 9 } }); startRound(f);
    await castAt('Delayed Blast Fireball', [], 7, { originGx: 8, originGy: 5 });
    assert.strictEqual((await concentrationOf())?.spellName, 'Delayed Blast Fireball');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'nothing yet');
    await endTurn(ARIA, 1, true);
    await endTurn(ARIA, 2, true);
    await withDice(0, () => breakConcentration(SLUG, ARIA)); // 14d6 at 1s, z1 fails
    assert.strictEqual(hpOf(f, 'z1'), 86, '12d6 + 2d6');
    assert.strictEqual(hpOf(f, 'z2'), 100, 'z2 is outside the 20 ft');
    assert.ok(!dungeon.entities.some(e => e.name === 'Delayed Blast Fireball'), 'the bead is spent');
    f.teardown();
  });

  check('Divine Word: a failed Cha save by its current Hit Points — 20 or fewer dies, 21-30 Blinded/Deafened/Stunned, 31-40 Blinded/Deafened, 41-50 Deafened, more nothing; a Fiend is sent home', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 }, z3: { gx: 4, gy: 5 }, z4: { gx: 4, gy: 6 }, z5: { gx: 5, gy: 5 }, z6: { gx: 5, gy: 6 } }, false, {}, { types: { z6: 'Fiend' } }); startRound(f);
    const hp = { z1: 15, z2: 25, z3: 35, z4: 45, z5: 60 } as const;
    for (const [id, v] of Object.entries(hp)) f.z[id]!.creature!.currentHp = v;
    await withDice(0, () => castAt('Divine Word', ['z1', 'z2', 'z3', 'z4', 'z5', 'z6'], 7));
    assert.ok(f.z.z1!.isDead(), '15 HP: dies');
    assert.deepStrictEqual((['Blinded', 'Deafened', 'Stunned'] as const).map(c => conditionsOf(f, 'z2').includes(c)), [true, true, true], '25 HP');
    assert.deepStrictEqual((['Blinded', 'Deafened', 'Stunned'] as const).map(c => conditionsOf(f, 'z3').includes(c)), [true, true, false], '35 HP');
    assert.deepStrictEqual((['Blinded', 'Deafened'] as const).map(c => conditionsOf(f, 'z4').includes(c)), [false, true], '45 HP');
    assert.deepStrictEqual(conditionsOf(f, 'z5').filter(c => ['Blinded', 'Deafened', 'Stunned'].includes(c)), [], '60 HP: nothing');
    assert.ok(!f.enc.findParticipant('z6'), 'the Fiend is gone home');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    f.teardown();
  });

  check('Fire Storm: each creature in the storm saves (Dex), 7d10 Fire, half on a success', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Fire Storm', ['z1', 'z2'], 7, { originGx: 8, originGy: 5 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [93, 93]);
    f.teardown();
  });

  check('Forcecage: a 20-ft cage of force round the point — a creature inside can’t walk out; it ends with her concentration', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await castAt('Forcecage', [], 7, { originGx: 9, originGy: 5 });
    const stop = await walkParticipant(SLUG, f.z.z1!, { gx: 9, gy: 5 }, 'approach', { gx: 2, gy: 5 }, 60, 5, []);
    assert.ok(stop.gx >= 7, `held in the cage (${stop.gx},${stop.gy})`);
    await breakConcentration(SLUG, ARIA);
    const free = await walkParticipant(SLUG, f.z.z1!, stop, 'approach', { gx: 2, gy: 5 }, 60, 5, []);
    assert.ok(free.gx < 7, `free (${free.gx},${free.gy})`);
    f.teardown();
  });

  check('Prismatic Spray: each creature in the 60-ft cone saves (Dex) against the ray a d8 picks — red is 12d6 Fire; indigo Restrains toward stone; violet Blinds', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 6, gy: 5 }, z3: { gx: 8, gy: 5 } }); startRound(f);
    // per target: the ray's d8, then its Dex save's d20, then any damage dice
    await withSeq([0, 0, ...Array(12).fill(0), 0.7, 0, 0.8, 0], () => castAt('Prismatic Spray', ['z1', 'z2', 'z3'], 7, { aimGx: 12, aimGy: 5.5 }));
    assert.strictEqual(hpOf(f, 'z1'), 88, 'red: 12d6 Fire at 1s');
    assert.ok(conditionsOf(f, 'z2').includes('Restrained'), 'indigo');
    assert.ok(conditionsOf(f, 'z3').includes('Blinded'), 'violet');
    f.teardown();
  });
});
