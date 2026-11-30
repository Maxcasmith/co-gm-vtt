import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { checkModeOf } from '@/spells/level4/helpers.ts';
import { SLUG, attackAt, bootFixture, castAt, chats, check, concentrationOf, endTurn, fight, hasCondition, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria'), BEX = idOf('Bex');

describe('Level 4 illusion', () => {
  beforeAll(async () => {
    await bootFixture('level4-illusion');
    await setLevel(7);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Greater Invisibility: the creature touched is Invisible while she concentrates — attacking or casting does not end it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 } }, true); startRound(f);
    await castAt('Greater Invisibility', [ARIA], 4);
    assert.ok(await hasCondition(ARIA, 'Invisible'));
    f.aria.refillResources();
    await withDice(0.9, () => attackAt('Fire Bolt', ['z1'], 0));
    assert.ok(await hasCondition(ARIA, 'Invisible'), 'still Invisible after attacking');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(await hasCondition(ARIA, 'Invisible')));
    f.teardown();
  });

  check('Hallucinatory Terrain: the DM is told what the 150 ft of terrain now looks like — out of a fight only', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Hallucinatory Terrain', [], 4, { question: 'a bog where the road runs' });
    assert.ok(chats.some(c => /a bog where the road runs/.test(c) && /DM:/.test(c)), chats.join(' | '));
  });

  check('Phantasmal Killer: a failed Wis save — 4d10 Psychic and Disadvantage on its checks and attacks; at the end of each turn it saves: a fail is the damage again, a success ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.5, () => castAt('Phantasmal Killer', ['z1'], 4)); // 4d10 at 6s = 24
    assert.strictEqual(hpOf(f, 'z1'), 76);
    assert.strictEqual(await checkModeOf('z1', 'Athletics'), 'disadvantage');
    await withDice(0, () => endTurn('z1', 2));
    assert.strictEqual(hpOf(f, 'z1'), 76 - 4, 'failed: 4d10 again (1s)');
    await withDice(0.999, () => endTurn('z1', 3));
    assert.strictEqual(hpOf(f, 'z1'), 72, 'saved: no damage, and it ends');
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Phantasmal Killer'));
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
});
