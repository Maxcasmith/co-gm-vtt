import assert from 'node:assert';
import { describe, beforeAll, afterAll } from 'vitest';
import { applyCondition, clearCondition } from '@/combat/runtime/statusEffects.ts';
import { SLUG, bootFixture, check, fight, idOf, invisibleEvents, resetSlots, setLevel, shutdownFixture, sleep } from '@/spells/fixture.ts';

describe('Conditions the client draws', () => {
  beforeAll(async () => {
    await bootFixture('conditions');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Invisible: gaining or losing it tells the client (a creature by id and name, a player by name), and nothing else does', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    invisibleEvents.length = 0;
    await applyCondition(SLUG, 'z1', 'Invisible');
    await sleep(300);
    assert.deepStrictEqual(invisibleEvents.at(-1), { targetId: 'z1', targetName: 'z1', active: true });
    await applyCondition(SLUG, idOf('Aria'), 'Invisible');
    await sleep(300);
    assert.deepStrictEqual(invisibleEvents.at(-1), { targetId: idOf('Aria'), targetName: 'Aria', active: true }, 'you too: the client draws your own token faint');
    const seen = invisibleEvents.length;
    await applyCondition(SLUG, 'z1', 'Blinded');
    await sleep(300);
    assert.strictEqual(invisibleEvents.length, seen, 'another condition says nothing');
    await clearCondition(SLUG, 'z1', 'Invisible');
    await clearCondition(SLUG, idOf('Aria'), 'Invisible');
    await sleep(300);
    assert.deepStrictEqual(invisibleEvents.slice(-2).map(e => [e.targetName, e.active]), [['z1', false], ['Aria', false]]);
    f.teardown();
  });
});
