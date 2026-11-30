import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { endBrokenGrapples } from '@/combat/runtime/grapple.ts';
import { SLUG, aria, bootFixture, castAt, check, concentrationOf, dungeon, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, sleep, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const HAND = "Bigby's Hand";

describe('Level 5 evocation', () => {
  beforeAll(async () => {
    await bootFixture('level5-evocation');
    await setLevel(9);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const hand = () => dungeon.entities.find(e => e.name === HAND);
  const moveHand = async (gx: number, gy: number) => { aria.emit('combat:hazard:move', { hazardId: hand()!.id, gx, gy }); await sleep(1200); };
  const grappled = (f: ReturnType<typeof fight>, id: string) => f.z[id]!.creature!.conditions.find(c => c.name === 'Grappled');

  check('Bigby’s Hand (Clenched Fist): the hand appears and strikes a foe within 5 ft — her melee spell attack, 5d8 Force (no modifier); a Bonus Action moves it 60 ft to strike again', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 8 } }); startRound(f);
    await withDice(0.9, () => castAt(HAND, [], 5, { originGx: 7, originGy: 5, chosenMode: 'Clenched Fist' })); // d20 19, d8 8
    assert.strictEqual((await concentrationOf())?.spellName, HAND);
    assert.strictEqual(hpOf(f, 'z1'), 60, '5d8 at 8s');
    f.aria.refillResources();
    await withDice(0.9, () => moveHand(11, 8));
    assert.strictEqual(hpOf(f, 'z2'), 60, 'moved and struck again');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!hand(), 'gone with her concentration');
    f.teardown();
  });

  check('Bigby’s Hand (Forceful Hand): a foe within 5 ft fails its Str save and is pushed 5 ft + 5 × her modifier away from the hand', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt(HAND, [], 5, { originGx: 7, originGy: 5, chosenMode: 'Forceful Hand' }));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 12, gy: 5 }, '5 + 15 = 20 ft');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'no damage');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Bigby’s Hand (Grasping Hand): a foe within 5 ft fails its Dex save and is Grappled by the hand at her DC; the hold lasts though she is far off, and ends with the spell', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 12, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt(HAND, [], 5, { originGx: 11, originGy: 5, chosenMode: 'Grasping Hand' }));
    assert.ok(grappled(f, 'z1')?.escapeDc, 'Grappled, with an escape DC');
    await endBrokenGrapples(SLUG, f.enc);
    assert.ok(grappled(f, 'z1'), 'the hand holds it, not her');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!grappled(f, 'z1'), 'free when the spell ends');
    f.teardown();
  });

  check('Cone of Cold: a 60-ft cone from her — each creature in it saves (Con), 8d8 Cold, half on a success', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Cone of Cold', ['z1', 'z2'], 5, { aimGx: 9, aimGy: 5.5 })); // 8d8 at 1s
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [92, 92]);
    f.teardown();
  });

  check('Cone of Cold: one more d8 per slot level above 5th', async () => {
    await resetSlots(); await setLevel(11);
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Cone of Cold', ['z1'], 6, { aimGx: 9, aimGy: 5.5 }));
    assert.strictEqual(hpOf(f, 'z1'), 91, '9d8 at 1s');
    await setLevel(9);
    f.teardown();
  });

  check('Flame Strike: a 10-ft-radius column on a point — each creature in it saves (Dex), 5d6 Fire and 5d6 Radiant, half on a success', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Flame Strike', ['z1', 'z2'], 5, { originGx: 8, originGy: 5 })); // 10d6 at 1s
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [90, 90]);
    f.teardown();
  });

  const wallCells = () => [2, 3, 4, 5, 6, 7, 8, 9].map(y => dungeon.cells![y]![6]);

  for (const spell of ['Wall of Force', 'Wall of Stone']) {
    check(`${spell}: a line of wall from the point she picks toward her aim — nothing walks through; a creature in its path keeps its space; it goes when her concentration ends`, async () => {
      await resetSlots(); dungeon.entities = [];
      const f = fight({ z1: { gx: 6, gy: 6 } }); startRound(f);
      await castAt(spell, [], 5, { originGx: 6, originGy: 2, aimGx: 6, aimGy: 9 });
      assert.strictEqual((await concentrationOf())?.spellName, spell);
      assert.deepStrictEqual(wallCells(), [0, 0, 0, 0, 1, 0, 0, 0], 'a wall from row 2 down, open where z1 stands');
      await breakConcentration(SLUG, ARIA);
      assert.deepStrictEqual(wallCells(), [1, 1, 1, 1, 1, 1, 1, 1], 'the floor back');
      f.teardown();
    });
  }
});
