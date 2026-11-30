import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, bootFixture, castAt, chats, check, concentrationOf, conditionsOf, dungeon, endTurn, fight, hasCondition, hpOf, idOf, resetSlots, setLevel, shutdownFixture, speedOf, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 6 transmutation', () => {
  beforeAll(async () => {
    await bootFixture('level6-transmutation');
    await setLevel(11);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Disintegrate: a failed Dex save is 10d6 + 40 Force; a made one, nothing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 } }); startRound(f);
    await withDice(0, () => castAt('Disintegrate', ['z1'], 6)); // 10 + 40
    assert.strictEqual(hpOf(f, 'z1'), 50);
    f.aria.refillResources(); await resetSlots();
    await withDice(0.999, () => castAt('Disintegrate', ['z2'], 6));
    assert.strictEqual(hpOf(f, 'z2'), 100, 'no half on a save');
    f.teardown();
  });

  check('Disintegrate: aimed at a Wall of Force, it destroys the wall', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Wall of Force', [], 5, { originGx: 6, originGy: 2, aimGx: 6, aimGy: 9 });
    assert.strictEqual(dungeon.cells![4]![6], 0, 'the wall is up');
    f.aria.refillResources(); await resetSlots();
    await castAt('Disintegrate', [], 6, { originGx: 6, originGy: 4 });
    assert.deepStrictEqual([2, 3, 4, 5, 6].map(y => dungeon.cells![y]![6]), [1, 1, 1, 1, 1], 'gone');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Disintegrate: a hero it drops to 0 Hit Points is turned to dust — beyond Revivify', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }, true); startRound(f);
    f.bex!.currentHp = 30;
    await withDice(0, () => castAt('Disintegrate', [BEX], 6));
    assert.strictEqual((await getCharacter(SLUG, BEX))?.deathState, 'permadead', 'gray dust');
    await updateCharacter(SLUG, BEX, ({ deathState: _d, ...c }) => ({ ...c, currentHp: 40 }) as never);
    f.bex!.currentHp = 40;
    f.teardown();
  });

  check('Flesh to Stone: a failed Con save Restrains it; three more failures at its turn ends and it is Petrified', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Flesh to Stone', ['z1'], 6));
    assert.ok(conditionsOf(f, 'z1').includes('Restrained'));
    for (const r of [2, 3]) await withDice(0, () => endTurn('z1', r));
    assert.ok(!conditionsOf(f, 'z1').includes('Petrified'), 'two failures: not yet');
    await withDice(0, () => endTurn('z1', 4));
    assert.ok(conditionsOf(f, 'z1').includes('Petrified'), 'the third: stone');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!conditionsOf(f, 'z1').includes('Petrified'), 'flesh again when the spell ends early');
    f.teardown();
  });

  check('Flesh to Stone: three successes end it; a made first save only stops it to the start of her next turn; a Construct always succeeds', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 }, z3: { gx: 8, gy: 5 } }, false, {}, { types: { z3: 'Construct' } }); startRound(f);
    await withDice(0, () => castAt('Flesh to Stone', ['z1'], 6));
    for (const r of [2, 3, 4]) await withDice(0.999, () => endTurn('z1', r));
    assert.ok(!conditionsOf(f, 'z1').includes('Restrained') && !getStateEngine(SLUG).hasHookFromSource('z1', 'Flesh to Stone'), 'three successes: over');
    f.aria.refillResources(); await resetSlots();
    await withDice(0.999, () => castAt('Flesh to Stone', ['z2'], 6));
    assert.ok(!conditionsOf(f, 'z2').includes('Restrained'));
    assert.strictEqual(await speedOf('z2'), 0, 'Speed 0 for now');
    f.aria.refillResources(); await resetSlots();
    await withDice(0, () => castAt('Flesh to Stone', ['z3'], 6));
    assert.ok(!conditionsOf(f, 'z3').includes('Restrained'), 'a Construct');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Move Earth: the DM is told how she reshapes the ground, while she concentrates', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Move Earth', [], 6, { question: 'a 20-ft trench across the road' });
    assert.ok(chats.some(c => /a 20-ft trench across the road/.test(c) && /DM:/.test(c)), chats.join(' | '));
    assert.strictEqual((await concentrationOf())?.spellName, 'Move Earth');
    await breakConcentration(SLUG, ARIA);
  });

  check('Wind Walk: out of a fight, she and willing companions become cloud — flying, Resistance to Bludgeoning/Piercing/Slashing, no Prone, no attacks — for 8 hours', async () => {
    await resetSlots();
    await castAt('Wind Walk', [ARIA, BEX], 6);
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    assert.ok(await hasCondition(BEX, 'Flying'), 'flying');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(BEX, 'noAttacks'), 'only Dash or Magic');
    const hp = f.bex!.currentHp;
    await dealDamage(SLUG, 'z1', 'Slam', f.bex!, 10, 'Slashing');
    assert.strictEqual(hp - f.bex!.currentHp, 5, 'Slashing halved');
    f.bex!.currentHp = 40;
    f.teardown();
  });
});
