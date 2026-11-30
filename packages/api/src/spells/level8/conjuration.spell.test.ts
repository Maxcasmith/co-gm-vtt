import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { isVanished } from '@/combat/runtime/vanish.ts';
import { SLUG, beginTurn, bootFixture, castAt, chats, check, dungeon, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 8 conjuration', () => {
  beforeAll(async () => {
    await bootFixture('level8-conjuration');
    await setLevel(15);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Incendiary Cloud: a 20-ft sphere of embers — each creature in it saves (Dex), 10d8 Fire, half on a success; it Heavily Obscures and drifts 10 ft at the start of her turns', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Incendiary Cloud', [], 8, { originGx: 8, originGy: 5 }));
    assert.strictEqual(hpOf(f, 'z1'), 90);
    const cloud = () => dungeon.entities.find(e => e.name === 'Incendiary Cloud');
    assert.ok((dungeon.hazardCells ?? []).some(h => h.spell?.name === 'Incendiary Cloud' && h.obscures));
    await withDice(0.999, () => beginTurn(ARIA, 2, true));
    assert.strictEqual(cloud()?.x, 10, 'drifted');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Maze: the creature she sees is banished into a labyrinth — off the battlefield — and comes back when the spell ends', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await castAt('Maze', ['z1'], 8);
    assert.ok(isVanished(SLUG, 'z1'));
    await breakConcentration(SLUG, ARIA);
    assert.ok(!isVanished(SLUG, 'z1'), 'back');
    f.teardown();
  });

  for (const [spell, ask, re] of [
    ['Demiplane', 'a stone room behind the cellar door', /stone room behind the cellar door/],
    ['Tsunami', 'a wall of water across the harbour mouth', /across the harbour mouth/],
  ] as const) {
    check(`${spell}: the DM is told what she makes`, async () => {
      await resetSlots(); chats.length = 0;
      await castAt(spell, [], 8, { question: ask });
      assert.ok(chats.some(c => re.test(c) && /DM:/.test(c)), chats.join(' | '));
      await breakConcentration(SLUG, ARIA);
    });
  }
});
