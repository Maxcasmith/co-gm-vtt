import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, beginTurn, bootFixture, castAt, check, conditionsOf, fight, hasCondition, hpOf, idOf, resetSlots, setLevel, shutdownFixture, sleep, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 7 transmutation', () => {
  beforeAll(async () => {
    await bootFixture('level7-transmutation');
    await setLevel(13);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Regenerate: the creature touched regains 4d8 + 15 at once, then 1 Hit Point at the start of each of its turns for an hour', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }, false, {}, { allies: ['z1'] }); startRound(f); // within touch
    f.z.z1!.creature!.currentHp = 20;
    await withDice(0, () => castAt('Regenerate', ['z1'], 7)); // 4 + 15
    assert.strictEqual(hpOf(f, 'z1'), 39);
    await beginTurn('z1', 2);
    assert.strictEqual(hpOf(f, 'z1'), 40, '+1 at its turn start');
    f.teardown();
  });

  check('Reverse Gravity: a creature in the cylinder failing its Dex save falls up and hangs there; when the spell ends it falls, taking damage', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Reverse Gravity', ['z1'], 7, { originGx: 8, originGy: 5 }));
    assert.ok(f.z.z1!.elevationFt > 0, 'aloft');
    await withDice(0.5, () => breakConcentration(SLUG, ARIA));
    assert.strictEqual(f.z.z1!.elevationFt, 0, 'down');
    assert.ok(hpOf(f, 'z1') < 100, 'and it hurt');
    f.teardown();
  });

  check('Sequester: the willing creature touched is Invisible and Unconscious, hidden from Divination; damage ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Sequester', [BEX], 7);
    assert.ok(await hasCondition(BEX, 'Invisible') && await hasCondition(BEX, 'Unconscious'));
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(BEX, 'nondetection'), 'hidden from Divination');
    await dealDamage(SLUG, 'z1', 'Slam', f.bex!, 1, 'Bludgeoning'); await sleep(300);
    assert.ok(!(await hasCondition(BEX, 'Unconscious')), 'woken by the hurt');
    f.bex!.currentHp = 40;
    f.teardown();
  });
});
