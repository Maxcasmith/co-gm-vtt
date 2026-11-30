import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { triggerHazardsAtTurnEnd } from '@/combat/runtime/hazards.ts';
import { SLUG, beginTurn, blocked, bootFixture, castAt, check, concentrationOf, conditionsOf, dungeon, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 6 evocation', () => {
  beforeAll(async () => {
    await bootFixture('level6-evocation');
    await setLevel(11);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Blade Barrier: a 100-ft wall of blades — creatures in it save (Dex), 6d10 Force, half on a success; its space is Difficult Terrain; a turn ending in it is the save again', async () => {
    await resetSlots(); dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Blade Barrier', ['z1'], 6, { originGx: 6, originGy: 0, aimGx: 6, aimGy: 9 })); // 6d10 at 1s
    assert.strictEqual(hpOf(f, 'z1'), 94);
    const blades = (dungeon.hazardCells ?? []).filter(h => h.spell?.name === 'Blade Barrier');
    assert.ok(blades.some(h => h.multiplier === 2), 'Difficult Terrain');
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 88, 'ending its turn there');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(dungeon.hazardCells ?? []).some(h => h.spell?.name === 'Blade Barrier'));
    f.teardown();
  });

  check('Chain Lightning: the first target and up to three more within 30 ft of it each save (Dex), 10d8 Lightning, half on a success; one too far from the first is refused', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 10, gy: 5 }, z3: { gx: 13, gy: 5 }, z4: { gx: 3, gy: 5 }, z5: { gx: 0, gy: 0 } }); startRound(f);
    await withDice(0, () => castAt('Chain Lightning', ['z1', 'z2', 'z3', 'z4'], 6)); // z3 and z4 are 50 ft apart, but each within 30 ft of z1
    assert.deepStrictEqual(['z1', 'z2', 'z3', 'z4'].map(id => hpOf(f, id)), [90, 90, 90, 90], '10d8 at 1s each');
    f.aria.refillResources(); await resetSlots();
    await withDice(0, () => castAt('Chain Lightning', ['z1', 'z5'], 6));
    assert.strictEqual(hpOf(f, 'z5'), 100, 'z5 is too far from z1');
    assert.match(blocked.at(-1) ?? '', /30 feet/);
    f.teardown();
  });

  check('Freezing Sphere: a 60-ft-radius sphere on a point — each creature in it saves (Con), 10d6 Cold, half on a success', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 9 } }); startRound(f);
    await withDice(0, () => castAt("Otiluke's Freezing Sphere", ['z1', 'z2'], 6, { originGx: 10, originGy: 7 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [90, 90]);
    f.teardown();
  });

  check('Sunbeam: a 60-ft line from her — each creature in it saves (Con): a failure is 6d8 Radiant and Blinded until the start of her next turn; a Magic action later sends another, with no slot', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 5, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Sunbeam', ['z1'], 6, { aimGx: 9, aimGy: 5.5 })); // 6d8 at 1s
    assert.strictEqual(hpOf(f, 'z1'), 94);
    assert.ok(conditionsOf(f, 'z1').includes('Blinded'));
    assert.strictEqual((await concentrationOf())?.spellName, 'Sunbeam');
    await beginTurn(ARIA, 2, true);
    assert.ok(!conditionsOf(f, 'z1').includes('Blinded'), 'until the start of her next turn');
    f.aria.refillResources();
    await withDice(0, () => castAt('Sunbeam', ['z1'], 6, { aimGx: 9, aimGy: 5.5 }));
    assert.strictEqual(hpOf(f, 'z1'), 88, 'another line');
    assert.strictEqual((await (await import('@/storage.ts')).getCharacter(SLUG, ARIA))?.spellSlotsUsed?.[5], 1, 'no second slot');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Wall of Ice: a 100-ft wall of ice from the point toward her aim; a creature in its path saves (Dex), 10d6 Cold, half on a success, and keeps its space; it melts with her concentration', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 6, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Wall of Ice', ['z1'], 6, { originGx: 6, originGy: 2, aimGx: 6, aimGy: 9 }));
    assert.strictEqual(hpOf(f, 'z1'), 90, '10d6 at 1s');
    assert.deepStrictEqual([2, 3, 4, 5, 6, 7].map(y => dungeon.cells![y]![6]), [0, 0, 0, 0, 1, 0]);
    assert.ok(getStateEngine(SLUG));
    await breakConcentration(SLUG, ARIA);
    assert.deepStrictEqual([2, 3, 4, 5, 6, 7].map(y => dungeon.cells![y]![6]), [1, 1, 1, 1, 1, 1]);
    f.teardown();
  });
});
