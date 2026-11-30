import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, beginTurn, blocked, bootFixture, castAt, check, concentrationOf, conditionsOf, dungeon, endTurn, fight, idOf, resetSlots, setLevel, shutdownFixture, sleep, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 4 enchantment', () => {
  beforeAll(async () => {
    await bootFixture('level4-enchantment');
    await setLevel(7);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Charm Monster: any creature (not only a Humanoid) fails its Wis save and is Charmed for an hour; her damaging it ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 } }, false, {}, { types: { z1: 'Monstrosity' } }); startRound(f);
    await withDice(0, () => castAt('Charm Monster', ['z1'], 4));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed'));
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: ARIA });
    await sleep(200);
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed'), 'hurt by her: it ends');
    f.teardown();
  });

  check('Compulsion: each creature picked fails a Wis save and is Charmed; on its turn it moves as far as it can (away from her), then saves again — a success ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Compulsion', ['z1'], 4));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed'));
    assert.strictEqual((await concentrationOf())?.spellName, 'Compulsion');
    await beginTurn('z1', 2);
    assert.ok(dungeon.positions!.z1!.gx > 4, 'it moved');
    await withDice(0.999, () => endTurn('z1', 2));
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed'), 'saved after moving');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Confusion: each creature in the 10 ft sphere fails a Wis save — no Bonus Actions or Reactions; its d10 at the start of each turn sets what it does (2-6: nothing); it saves at the end of each turn', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Confusion', ['z1', 'z2'], 4, { originGx: 8.5, originGy: 5.5 }));
    const z1 = f.z.z1!;
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'reactionLock'), 'no Reactions');
    z1.refillResources();
    await withDice(0.4, () => beginTurn('z1', 2)); // d10 = 5: it does nothing
    assert.deepStrictEqual([z1.actionsRemaining, z1.bonusActionsRemaining], [0, 0]);
    z1.refillResources();
    await withDice(0.95, () => beginTurn('z1', 3)); // d10 = 10: its own choice, but no Bonus Action
    assert.deepStrictEqual([z1.actionsRemaining, z1.bonusActionsRemaining], [1, 0]);
    await withDice(0.999, () => endTurn('z1', 3));
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Confusion'), 'a made save ends it');
    assert.ok(getStateEngine(SLUG).hasHookFromSource('z2', 'Confusion'));
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Dominate Beast: a Beast fails its Wis save and is Charmed while she concentrates; each time it takes damage it saves again; anything but a Beast is refused', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 5, gy: 6 } }, false, {}, { types: { z1: 'Beast', z2: 'Humanoid' } }); startRound(f);
    blocked.length = 0;
    await castAt('Dominate Beast', ['z2'], 4);
    assert.ok(blocked.length > 0, 'not a Beast');
    f.aria.refillResources();
    await withDice(0, () => castAt('Dominate Beast', ['z1'], 4));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed'));
    await withDice(0, () => endTurn('z1', 2));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed'), 'no save at the end of its turn');
    await withDice(0.999, async () => { await dealDamage(SLUG, 'z2', 'Bite', f.z.z1!, 1, 'Piercing'); await sleep(300); }); // the resave rolls after the damage
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed'), 'hurt: it saved and broke free');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
});
