import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { applyHealingToCreature } from '@/combat/runtime/damage.ts';
import { spellRangeFeet } from 'shared';
import { SLUG, bootFixture, cast, castAttack, check, fight, idOf, setLevel, shutdownFixture, spellOf, spent, withDice } from '@/spells/fixture.ts';

describe('Cantrips: necromancy', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-necromancy');
  });
  afterAll(shutdownFixture);
  check('Chill Touch: a hit stops the target regaining Hit Points', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => castAttack('Chill Touch', ['z1']));
    const creature = f.z.z1!.creature!;
    assert.ok(creature.currentHp < 100, 'necrotic damage landed');
    const hp = creature.currentHp;
    applyHealingToCreature(SLUG, 'z1', 10);
    assert.strictEqual(creature.currentHp, hp, 'a healing spell does nothing');
    getStateEngine(SLUG).unregisterBySource('z1', 'Chill Touch');
    applyHealingToCreature(SLUG, 'z1', 10);
    assert.strictEqual(creature.currentHp, hp + 10, 'and works again once Chill Touch ends');
    f.teardown();
  });


  check('Sapping Sting: a failed Con save knocks the target Prone', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Sapping Sting', ['z1']));
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'));
    f.teardown();
  });


  check('Toll the Dead: a target already missing Hit Points takes the d12, a healthy one the d8', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 } });
    f.z.z1!.creature!.currentHp = 90; // wounded
    await withDice(0.5, () => cast('Toll the Dead', ['z1', 'z2']));
    assert.strictEqual(100 - f.z.z2!.creature!.currentHp, 10, '2d8 at a pinned 5 each');
    assert.strictEqual(90 - f.z.z1!.creature!.currentHp, 14, '2d12 at a pinned 7 each');
    f.teardown();
  });


  check('Spare the Dying: stabilizes a dying ally; refused (nothing spent) on one who is standing', async () => {
    const f = fight({}, true);
    f.aria.refillResources();
    await cast('Spare the Dying', [idOf('Bex')]);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'a standing ally is refused before the action is spent');
    f.bex!.currentHp = 0;
    await cast('Spare the Dying', [idOf('Bex')]);
    assert.strictEqual(f.bex!.deathSaves.stable, true);
    assert.strictEqual(f.aria.actionsRemaining, 0);
    f.teardown();
  });


  check('Spare the Dying: the range doubles at levels 5, 11 and 17', async () => {
    const s = spellOf('Spare the Dying');
    assert.deepStrictEqual([1, 4, 5, 10, 11, 17].map(l => spellRangeFeet(s, l)), [15, 15, 30, 30, 60, 120]);
  });


});
