// Heroic Inspiration's grants and the rolls moved onto the roll stages for it: a Human's Long Rest and Musician fill the
// Resolve meter; a failed death save, Thieves' Tools check and spell attack on an object are each offered the reroll.
//   LLM_STUB=1 npx vitest run src/combat/heroicInspiration.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, ReactionOfferOption } from 'shared';
import { RESOLVE_MAX } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { resolveRest } from '@/socketHandlers/rest.ts';
import { runDeathSave } from '@/combat/runtime/deathSaves.ts';
import { resolveLockpickAttempt, resolveTrapDisarmAttempt } from '@/dungeon/runtime.ts';
import { SLUG, aria, bootFixture, castAttack, check, dungeon, fight, idOf, prop, setLevel, shutdownFixture, sleep } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const resolveOf = async (id = ARIA) => (await getCharacter(SLUG, id))!.resolve ?? 0;
const setResolve = (resolve: number, id = ARIA, extra: Partial<Character> = {}) => updateCharacter(SLUG, id, c => ({ ...c, resolve, ...extra }));
/** Math.random answers `values` in turn, then 0.5. */
const seq = async <T>(values: number[], fn: () => Promise<T>) => { let i = 0; const real = Math.random; Math.random = () => values[i++] ?? 0.5; try { return await fn(); } finally { Math.random = real; } };
/** Answers each reaction offer with `answer`, keeping what was offered. */
function answering(answer: string | null) {
  const offers: ReactionOfferOption[][] = [];
  const fn = (o: { requestId: string; options: ReactionOfferOption[] }) => { offers.push(o.options); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: answer }); };
  aria.on('combat:reaction:offer', fn);
  return { offers: () => offers.flat().filter(o => o.kind === 'heroicReroll'), stop: () => aria.off('combat:reaction:offer', fn) };
}

describe('Heroic Inspiration', () => {
  beforeAll(async () => { await bootFixture('heroic-inspiration'); });
  afterAll(shutdownFixture);

  // ── Grants ──
  check('Human Resourceful: a Long Rest fills the meter; a Short Rest does not, nor a Long Rest for another species', async () => {
    await setResolve(40); await setResolve(0, BEX, { species: 'Elf' });
    await resolveRest(SLUG, new Map([[ARIA, { resting: true, restType: 'short', hitDiceSpent: 0 }]]));
    await sleep(200);
    assert.strictEqual(await resolveOf(), 40, 'a Short Rest gives nothing');
    await resolveRest(SLUG, new Map([[ARIA, { resting: true, restType: 'long', hitDiceSpent: 0 }]]));
    await sleep(200);
    assert.strictEqual(await resolveOf(), RESOLVE_MAX, 'the Human is full');
    assert.strictEqual(await resolveOf(BEX), 0, 'the Elf (resting offline alongside) is not');
    await updateCharacter(SLUG, BEX, c => ({ ...c, species: 'Human' }));
  });

  check('Musician: a Short Rest performance fills the other party members\' meters, not the player\'s own', async () => {
    await setResolve(0, ARIA, { background: 'Entertainer' }); await setResolve(100, BEX); // Entertainer's Origin feat is Musician
    await resolveRest(SLUG, new Map([[ARIA, { resting: true, restType: 'short', hitDiceSpent: 0, grantInspiration: true }]]));
    await sleep(200);
    assert.strictEqual(await resolveOf(BEX), RESOLVE_MAX, 'Bex hears it');
    assert.strictEqual(await resolveOf(), 0, 'the Musician plays for the others');
    await updateCharacter(SLUG, ARIA, c => ({ ...c, background: 'Sage' }));
  });

  // ── Rolls moved onto the roll stages ──
  check('a failed death save is offered the reroll; taken, a 20 brings them back at 1 HP', async () => {
    await setResolve(RESOLVE_MAX);
    const f = fight({ z1: { gx: 10, gy: 5 } });
    f.aria.currentHp = 0;
    const ans = answering('Heroic Inspiration');
    await seq([0.2, 0.95], () => runDeathSave(SLUG, f.aria)); // 5, rerolled to 20
    ans.stop();
    assert.strictEqual(ans.offers().length, 1, 'offered');
    assert.strictEqual(f.aria.currentHp, 1, 'the natural 20 stands');
    assert.strictEqual(await resolveOf(), 0);
    f.teardown();
  });

  check('a death save that succeeds is not offered', async () => {
    await setResolve(RESOLVE_MAX);
    const f = fight({ z1: { gx: 10, gy: 5 } });
    f.aria.currentHp = 0;
    const ans = answering('Heroic Inspiration');
    await seq([0.6], () => runDeathSave(SLUG, f.aria)); // 13
    ans.stop();
    assert.strictEqual(ans.offers().length, 0);
    assert.strictEqual(await resolveOf(), RESOLVE_MAX);
    f.teardown();
  });

  check('Thieves\' Tools: a failed lockpick is offered the reroll and the new roll opens the door; nothing to pick, no roll', async () => {
    await setResolve(RESOLVE_MAX);
    const saved = dungeon.entities;
    dungeon.positions = { ...dungeon.positions, Aria: { gx: 2, gy: 5 } };
    dungeon.entities = [{ id: 'd1', type: 'door', name: 'Door', x: 3, y: 5, width: 1, height: 1, discovered: true, doorState: 'locked', lockpickDC: 15 }] as never;
    try {
      const ans = answering('Heroic Inspiration');
      await seq([0.2, 0.95], () => resolveLockpickAttempt(SLUG, ARIA, 'Aria')); // 5, rerolled to 20
      ans.stop();
      assert.strictEqual(ans.offers().length, 1, 'offered');
      assert.notStrictEqual(dungeon.entities.find(e => e.id === 'd1')?.doorState, 'locked', 'the reroll picked it');
      assert.strictEqual(await resolveOf(), 0);
      dungeon.entities = [];
      await setResolve(RESOLVE_MAX);
      const none = answering('Heroic Inspiration');
      await seq([0.2], () => resolveLockpickAttempt(SLUG, ARIA, 'Aria'));
      none.stop();
      assert.strictEqual(none.offers().length, 0, 'no lock, no roll');
      assert.strictEqual(await resolveOf(), RESOLVE_MAX);
    } finally { dungeon.entities = saved; }
  });

  check('Thieves\' Tools: a failed disarm is offered the reroll and the new roll removes the trap', async () => {
    await setResolve(RESOLVE_MAX);
    const saved = dungeon.entities;
    dungeon.positions = { ...dungeon.positions, Aria: { gx: 2, gy: 5 } };
    dungeon.entities = [{ id: 't1', type: 'trap', name: 'Needle', x: 3, y: 5, width: 1, height: 1, discovered: true, trap: { disarmDC: 13 } }] as never;
    try {
      const ans = answering('Heroic Inspiration');
      await seq([0.2, 0.95], () => resolveTrapDisarmAttempt(SLUG, ARIA, 'Aria'));
      ans.stop();
      assert.strictEqual(ans.offers().length, 1, 'offered');
      assert.ok(!dungeon.entities.some(e => e.id === 't1'), 'disarmed');
      assert.strictEqual(await resolveOf(), 0);
    } finally { dungeon.entities = saved; }
  });

  check('a spell attack on an object that misses is offered the reroll; taken, the 20 hits', async () => {
    await setLevel(1);
    await setResolve(RESOLVE_MAX);
    const f = fight({});
    dungeon.entities = [prop('crate1', 'Pine Crate', 5, 5)];
    const ans = answering('Heroic Inspiration');
    await seq([0, 0.95], () => castAttack('Fire Bolt', ['crate1'])); // a natural 1, rerolled to 20
    ans.stop();
    assert.strictEqual(ans.offers().length, 1, 'offered');
    const crate = dungeon.entities.find(e => e.id === 'crate1');
    assert.ok(!crate || (crate.hp ?? 10) < 10, 'the reroll hit');
    assert.strictEqual(await resolveOf(), 0);
    dungeon.entities = [];
    f.teardown();
    await setLevel(5);
  });
});
