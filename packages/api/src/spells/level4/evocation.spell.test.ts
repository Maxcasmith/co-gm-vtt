import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { triggerHazardsAtTurnEnd } from '@/combat/runtime/hazards.ts';
import { advanceClock } from '@/effects.ts';
import { SLUG, bootFixture, castAt, check, concentrationOf, creatureHit, dungeon, endTurn, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 4 evocation', () => {
  beforeAll(async () => {
    await bootFixture('level4-evocation');
    await setLevel(7);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Fire Shield (chill): Resistance to Fire, light around her, and a creature hitting her in melee takes 2d8 Cold; 10 minutes', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Fire Shield', [ARIA], 4, { chosenMode: 'Chill shield' });
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(ARIA, 'illuminationSource'), 'it sheds light');
    await dealDamage(SLUG, 'z1', 'Breath', f.aria, 10, 'Fire');
    assert.strictEqual(f.aria.currentHp, 35, 'Fire halved');
    f.aria.currentHp = 40;
    await withDice(0.5, () => creatureHit(f, 'z1')); // its Slam hits; 2d8 Cold back (5s)
    assert.strictEqual(hpOf(f, 'z1'), 100 - 10);
    await creatureHit(f, 'z1');
    assert.ok(hpOf(f, 'z1') < 90, 'every melee hit, not once');
    f.aria.currentHp = 40;
    f.teardown();
    await advanceClock(SLUG, 601);
    assert.ok(!getStateEngine(SLUG).hasHookFromSource(ARIA, 'Fire Shield'), 'gone after 10 minutes');
  });

  check('Ice Storm: a 20 ft radius of hail — 2d10 Bludgeoning and 4d6 Cold, Dex half; the ground is Difficult Terrain to the end of her next turn', async () => {
    await resetSlots(); dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.5, () => castAt('Ice Storm', ['z1'], 4, { originGx: 8.5, originGy: 5.5 })); // 2d10 (6s) 12 + 4d6 (4s) 16
    assert.strictEqual(hpOf(f, 'z1'), 100 - 28);
    assert.ok((dungeon.hazardCells ?? []).some(h => h.gx === 8 && h.gy === 5 && h.multiplier === 2), 'Difficult Terrain');
    f.teardown();
  });

  check('Vitriolic Sphere: 10d4 Acid in a 20 ft radius on a failed Dex save, and 5d4 more at the end of its next turn; a save halves the first and skips the second', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 5 } }); startRound(f);
    f.z.z2!.creature!.stats = { ...f.z.z2!.creature!.stats, dex: 30 };
    await withDice(0.5, () => castAt('Vitriolic Sphere', ['z1', 'z2'], 4, { originGx: 8.5, originGy: 5.5 })); // 10d4 at 3s = 30
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [70, 85]);
    await withDice(0.5, () => endTurn('z1', 2));
    await withDice(0.5, () => endTurn('z2', 2));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [70 - 15, 85], 'the acid keeps burning on the one that failed');
    await withDice(0.5, () => endTurn('z1', 3));
    assert.strictEqual(hpOf(f, 'z1'), 55, 'once only');
    f.teardown();
  });

  check('Wall of Fire: a 60 ft wall — 5d8 Fire as it rises (Dex half); one standing in it or within 10 ft of its burning side at the end of its turn takes 5d8, no save', async () => {
    await resetSlots(); dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 10, gy: 6 } }); startRound(f);
    await withDice(0.5, () => castAt('Wall of Fire', ['z1'], 4, { originGx: 8.5, originGy: 0.5, aimGx: 8.5, aimGy: 9.5 })); // 5d8 at 5s = 25
    assert.strictEqual(hpOf(f, 'z1'), 75);
    assert.strictEqual((await concentrationOf())?.spellName, 'Wall of Fire');
    f.z.z2!.creature!.stats = { ...f.z.z2!.creature!.stats, dex: 30 };
    f.z.z2!.refillResources();
    await withDice(0.5, () => triggerHazardsAtTurnEnd(SLUG, f.z.z2!));
    assert.strictEqual(hpOf(f, 'z2'), 75, '10 ft past the wall on its burning side: 5d8, no save');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(dungeon.hazardCells ?? []).some(h => h.spell?.name === 'Wall of Fire'), 'gone with her concentration');
    f.teardown();
  });
});
