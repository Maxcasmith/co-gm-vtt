import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration, startConcentrating } from '@/combat/runtime/concentration.ts';
import { triggerHazardsAtTurnEnd, triggerHazardsAtTurnStart } from '@/combat/runtime/hazards.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { getCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { advanceClock } from '@/effects.ts';
import { foodPoints } from 'shared';
import { SLUG, aria, blocked, sleep, dungeon, bootFixture, castAt, check, concentrationOf, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, slotsUsed, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 3 conjuration', () => {
  beforeAll(async () => {
    await bootFixture('level3-conjuration');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  // Call Lightning: z1 and z2 within 5 ft of (8,5); z3 well away at (12,8).
  const storm = () => { const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 5 }, z3: { gx: 12, gy: 8 } }); startRound(f); return f; };
  // The client picks who stands in a point's area (targetsInArea trusts it — Laterbase): here, whoever is within 5 ft.
  const bolt = (at: { gx: number; gy: number }, slot: number, dice = 0.5) => {
    const near = (['z1', 'z2', 'z3'] as const).filter(id => { const p = dungeon.positions![id]!; return Math.max(Math.abs(p.gx - at.gx), Math.abs(p.gy - at.gy)) <= 1; });
    return withDice(dice, () => castAt('Call Lightning', [...near], slot, { originGx: at.gx + 0.5, originGy: at.gy + 0.5 }));
  };

  check('Call Lightning: a bolt at a point — each creature within 5 ft makes a Dex save against 3d10 Lightning (half on a save); held on her concentration', async () => {
    await resetSlots();
    const f = storm();
    await bolt({ gx: 8, gy: 5 }, 3); // d10s 6s: 18; their weak Dex fails DC 14
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => hpOf(f, id)), [82, 82, 100]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Call Lightning');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    f.z.z1!.creature!.stats = { ...f.z.z1!.creature!.stats, dex: 30 }; // +10: it saves next time
    f.aria.refillResources();
    await bolt({ gx: 8, gy: 5 }, 3);
    assert.strictEqual(hpOf(f, 'z1'), 82 - 9, 'a save halves it');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Call Lightning: while she concentrates, an Action calls it down again at a new point — no slot; once it ends, casting again costs one', async () => {
    await resetSlots();
    const f = storm();
    await bolt({ gx: 8, gy: 5 }, 3);
    f.aria.refillResources();
    await bolt({ gx: 12, gy: 8 }, 3);
    assert.strictEqual(hpOf(f, 'z3'), 82, 'the new point');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1], 'no second slot');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'it took her Action');
    await breakConcentration(SLUG, ARIA);
    f.aria.refillResources();
    await bolt({ gx: 12, gy: 8 }, 3);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 2], 'a fresh casting');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Call Lightning: a 4th-level slot adds 1d10', async () => {
    await resetSlots(); await setLevel(7);
    const f = storm();
    await bolt({ gx: 8, gy: 5 }, 4);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 24, '4d10 (6s)');
    await breakConcentration(SLUG, ARIA); await setLevel(5);
    f.teardown();
  });
  const pack = () => dungeon.entities.find(e => e.rolling && e.name === 'Conjure Animals');
  const movePack = async (gx: number, gy: number) => { aria.emit('combat:hazard:move', { hazardId: pack()!.id, gx, gy }); await sleep(1200); };

  check('Conjure Animals: the pack appears in an unoccupied space — each foe within 10 ft makes a Dex save or takes 3d10 Slashing (nothing on a save); her ally beside it is spared', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 8 } }, true); startRound(f);
    dungeon.positions!.Bex = { gx: 5, gy: 5 };
    await withDice(0.5, () => castAt('Conjure Animals', [], 3, { originGx: 6.5, originGy: 5.5 }));
    assert.ok(pack(), 'the pack is there');
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), f.bex!.currentHp], [82, 100, 40]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Conjure Animals');
    f.z.z1!.creature!.currentHp = 100; f.z.z1!.hazardsHitThisTurn.clear();
    f.z.z1!.creature!.stats = { ...f.z.z1!.creature!.stats, dex: 30 };
    await withDice(0.5, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'a made save: nothing');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!pack(), 'gone with her concentration');
    f.teardown();
  });

  check('Conjure Animals: on her turn she moves the pack 30 ft for free — a foe it comes within 10 ft of saves, once a turn; it can’t appear on a creature', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Conjure Animals', [], 3, { originGx: 8.5, originGy: 5.5 });
    assert.ok(!pack() && blocked.length > 0, 'refused on an occupied space');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.aria.refillResources();
    await withDice(0.5, () => castAt('Conjure Animals', [], 3, { originGx: 4.5, originGy: 2.5 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [100, 100], 'nobody near it yet');
    const bonus = f.aria.bonusActionsRemaining;
    await withDice(0.5, () => movePack(10, 7));
    assert.deepStrictEqual([pack()!.x, pack()!.y], [10, 7]);
    assert.strictEqual(hpOf(f, 'z2'), 82, 'z2 is now within 10 ft');
    assert.strictEqual(f.aria.bonusActionsRemaining, bonus, 'no Bonus Action spent');
    await withDice(0.5, () => movePack(11, 6));
    assert.strictEqual(hpOf(f, 'z2'), 82, 'only once a turn');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  check('Create Food and Water: 45 lb of food (a day’s eating for fifteen) appears in her pack — it counts toward a Long Rest’s food, and spoils after 24 hours', async () => {
    await resetSlots();
    const before = foodPoints((await getCharacter(SLUG, ARIA))!);
    await castAt('Create Food and Water', [], 3);
    const food = (await getCharacter(SLUG, ARIA))!.inventory!.find(i => i.name === 'Conjured Food');
    assert.ok(food, 'in her pack');
    assert.strictEqual(food!.quantity * (food!.weight ?? 0), 45, '45 lb');
    assert.strictEqual(foodPoints((await getCharacter(SLUG, ARIA))!) - before, 15 * 20, 'fifteen days of food');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await advanceClock(SLUG, 24 * 3600 - 60);
    assert.ok((await getCharacter(SLUG, ARIA))!.inventory!.some(i => i.name === 'Conjured Food'), 'still good');
    await advanceClock(SLUG, 120);
    assert.ok(!(await getCharacter(SLUG, ARIA))!.inventory!.some(i => i.name === 'Conjured Food'), 'spoiled');
  });
  const sleetAt = (gx: number, gy: number) => (dungeon.hazardCells ?? []).filter(h => h.gx === gx && h.gy === gy && h.spell?.name === 'Sleet Storm');
  const prone = (f: ReturnType<typeof fight>, id: string) => f.z[id]!.creature!.conditions.some(c => c.name === 'Prone');

  check('Sleet Storm: a 20 ft radius of Heavily Obscured, Difficult Terrain; nobody saves as it falls, but one starting its turn there makes a Dex save or falls Prone and loses Concentration; flames in it go out', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z3: { gx: 9, gy: 6 } }); startRound(f);
    await applyCondition(SLUG, 'z3', 'Burning', undefined);
    await withDice(0, () => castAt('Sleet Storm', ['z1', 'z3'], 3, { originGx: 8.5, originGy: 5.5 }));
    assert.ok(sleetAt(8, 5).some(h => h.obscures) && sleetAt(8, 5).some(h => h.multiplier === 2), 'obscured and Difficult Terrain');
    assert.ok(!prone(f, 'z1'), 'no save as it falls');
    assert.ok(!f.z.z3!.creature!.conditions.some(c => c.name === 'Burning'), 'its flames are doused');
    await startConcentrating(SLUG, 'z1', 'Bane', []);
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    assert.ok(prone(f, 'z1'), 'Prone');
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Concentrating'), 'its Concentration is lost');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(sleetAt(8, 5).length, 0, 'gone with her concentration');
    f.teardown();
  });

  check('Sleet Storm: walking in is a save, the first time on a turn; a made save keeps it standing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 13, gy: 5 }, z2: { gx: 13, gy: 7 } }); startRound(f);
    await castAt('Sleet Storm', [], 3, { originGx: 8.5, originGy: 5.5 });
    const step = async (id: string, gx: number, gy: number) => { const from = dungeon.positions![id]!; dungeon.positions![id] = { gx, gy }; await checkMovementTriggers(SLUG, id, from.gx, from.gy, gx, gy); };
    await withDice(0, () => step('z1', 11, 5));
    assert.ok(prone(f, 'z1'), 'entered and fell');
    f.z.z2!.creature!.stats = { ...f.z.z2!.creature!.stats, dex: 30 };
    await withDice(0.5, () => step('z2', 11, 6));
    assert.ok(!prone(f, 'z2'), 'saved');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  const guardians = () => dungeon.entities.find(e => e.rolling && e.name === 'Spirit Guardians');

  check('Spirit Guardians: a 15 ft Emanation around her — each foe in it makes a Wis save, 3d8 Radiant or half; her ally is spared; it ends with her concentration', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 12, gy: 8 } }, true); startRound(f);
    await withDice(0.5, () => castAt('Spirit Guardians', [], 3));
    assert.ok(guardians(), 'around her');
    assert.deepStrictEqual([guardians()!.x, guardians()!.y], [2, 5], 'centred on her');
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), f.bex!.currentHp], [85, 100, 40], 'z1 failed: 3d8 (5s)');
    f.z.z1!.refillResources(); f.z.z1!.creature!.stats = { ...f.z.z1!.creature!.stats, wis: 30 };
    await withDice(0.5, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 85 - 7, 'its turn ends in it: saved, half (7)');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!guardians(), 'gone');
    f.teardown();
  });

  check('Spirit Guardians: it moves with her — a foe it comes over saves (once a turn)', async () => {
    await resetSlots();
    const f = fight({ z2: { gx: 11, gy: 7 } }); startRound(f);
    await castAt('Spirit Guardians', [], 3);
    assert.strictEqual(hpOf(f, 'z2'), 100);
    await withDice(0.5, async () => { aria.emit('token:move', { tokenId: 'Aria', gx: 8, gy: 6 }); await sleep(900); });
    assert.deepStrictEqual([guardians()!.x, guardians()!.y], [8, 6], 'it followed her');
    assert.strictEqual(hpOf(f, 'z2'), 85, 'it came over z2');
    await withDice(0.5, async () => { aria.emit('token:move', { tokenId: 'Aria', gx: 9, gy: 6 }); await sleep(900); });
    assert.strictEqual(hpOf(f, 'z2'), 85, 'once a turn');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  check('Stinking Cloud: a 20 ft Heavily Obscured sphere; a creature starting its turn in it makes a Con save or is Poisoned to the end of that turn, with no Action or Bonus Action', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 13, gy: 9 } }); startRound(f);
    await castAt('Stinking Cloud', ['z1'], 3, { originGx: 8.5, originGy: 5.5 });
    const cell = (dungeon.hazardCells ?? []).filter(h => h.gx === 8 && h.gy === 5 && h.spell?.name === 'Stinking Cloud');
    assert.ok(cell.some(h => h.obscures), 'Heavily Obscured');
    const poisoned = () => f.z.z1!.creature!.conditions.some(c => c.name === 'Poisoned');
    assert.ok(!poisoned(), 'no save as it forms');
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    assert.ok(poisoned(), 'Poisoned');
    assert.deepStrictEqual([f.z.z1!.actionsRemaining, f.z.z1!.bonusActionsRemaining], [0, 0], 'no Action, no Bonus Action');
    await getStateEngine(SLUG).trigger('afterTurn', { participantId: 'z1', participantName: 'z1', isPlayer: false, round: 1 });
    assert.ok(!poisoned(), 'until the end of that turn');
    f.z.z1!.refillResources(); f.z.z1!.creature!.stats = { ...f.z.z1!.creature!.stats, con: 30 };
    await withDice(0.5, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    assert.ok(!poisoned() && f.z.z1!.actionsRemaining === 1, 'a made save: its turn as normal');
    const z2 = f.z.z2!; z2.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, z2));
    assert.strictEqual(z2.actionsRemaining, 1, 'outside it: nothing');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
});
