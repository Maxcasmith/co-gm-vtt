import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { bootFixture, castAt, check, conditionsOf, endTurn, fight, hpOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

describe('Level 8 evocation', () => {
  beforeAll(async () => {
    await bootFixture('level8-evocation');
    await setLevel(15);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Sunburst: a 60-ft-radius sphere — Con save: 12d6 Radiant and Blinded on a failure (re-saved at its turn ends), half on a success', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 9 } }); startRound(f);
    await withDice(0, () => castAt('Sunburst', ['z1', 'z2'], 8, { originGx: 10, originGy: 7 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [88, 88]);
    assert.ok(conditionsOf(f, 'z1').includes('Blinded'));
    await withDice(0.999, () => endTurn('z1', 2));
    assert.ok(!conditionsOf(f, 'z1').includes('Blinded'), 'saved: sight back');
    f.teardown();
  });
});
