import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { aiCastRoute } from 'shared';
import { updateCharacter, loadPartyAllies, savePartyAllies } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { executeDirective } from '@/combat/tactics/executionLoop.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { getCharacter } from '@/storage.ts';
import { triggerHazardsAtTurnEnd } from '@/combat/runtime/hazards.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { resolveHoldEscape } from '@/combat/runtime/escape.ts';
import { advanceClock } from '@/effects.ts';
import { advanceTurn, pruneExpiredHazardCells } from '@/combat/runtime/lifecycle.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { SLUG, aria, armed, beginTurn, bootFixture, bow, cast, castAt, cellsOf, check, concentrationOf, conditionsOf, creatureAttack, dungeon, fight, hasCondition, hpOf, idOf, incense, inventoryOf, resetSlots, rolls, rosterNames, shutdownFixture, sleep, slotsUsed, spellAttackAt, spellOf, spent, startRound, swingAt, swings, sword, weak, withDice, withSeq } from '@/spells/fixture.ts';

describe('Level 1 conjuration', () => {
  beforeAll(async () => {
    await bootFixture('level1-conjuration');
  });
  afterAll(shutdownFixture);
  check('Entangle: a 20 ft square of Difficult Terrain, Restrained on a failed Strength save (never the caster), all of it gone when concentration breaks', async () => {
    const f = fight({ z1: { gx: 5, gy: 4 }, z2: { gx: 7, gy: 6 }, z3: { gx: 12, gy: 5 } });
    await withDice(0, () => castAt('Entangle', ['z1', 'z2', idOf('Aria')], 1, { originGx: 6, originGy: 5 }));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2'), conditionsOf(f, 'z3')], [['Restrained'], ['Restrained'], []], 'failed the save in the square; the one outside is untouched');
    assert.ok(!(await hasCondition(idOf('Aria'), 'Restrained')), 'the caster is "other than you"');
    const cells = cellsOf('Entangle');
    assert.strictEqual(cells.length, 16, 'a 20 ft square is 4x4 cells');
    assert.ok(cells.every(c => c.multiplier === 2 && c.gx >= 4 && c.gx <= 7 && c.gy >= 3 && c.gy <= 6), 'centred on the point she picked');
    assert.ok(await hasCondition(idOf('Aria'), 'Concentrating'));
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [[], []], 'the vines let go');
    assert.strictEqual(cellsOf('Entangle').length, 0, 'and the ground is plain again — "They disappear when the spell ends"');
    await resetSlots(); dungeon.hazardCells = []; f.teardown();
  });


  check('Entangle: a Restrained creature spends its turn\'s action on the Athletics check (nobody in reach to hit); a natural 20 frees it, a 1 does not, and the others stay held', async () => {
    const f = fight({ e1: { gx: 5, gy: 4 }, e2: { gx: 7, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Entangle', ['e1', 'e2'], 1, { originGx: 6, originGy: 5 }));
    assert.deepStrictEqual([conditionsOf(f, 'e1'), conditionsOf(f, 'e2')], [['Restrained'], ['Restrained']]);
    await withDice(0.999, async () => { advanceTurn(SLUG, f.enc); await sleep(400); }); // e1's turn starts
    assert.deepStrictEqual(conditionsOf(f, 'e1'), [], 'a natural 20 breaks free');
    assert.strictEqual(f.z.e1!.actionsRemaining, 0, 'it cost the action');
    await sleep(1500);
    await withDice(0, async () => { advanceTurn(SLUG, f.enc); await sleep(400); }); // e2's turn starts
    assert.deepStrictEqual(conditionsOf(f, 'e2'), ['Restrained'], 'a natural 1 does not');
    assert.ok(await hasCondition(idOf('Aria'), 'Concentrating'), 'one creature freeing itself does not end Entangle for the rest');
    assert.ok(cellsOf('Entangle').length > 0, 'nor the terrain');
    await sleep(1500);
    await resetSlots(); dungeon.hazardCells = []; f.teardown();
  });


  check('Grease: Prone on a failed Dexterity save, again for whoever walks in or ends a turn there (every time), Difficult Terrain, gone after a minute', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 9, gy: 5 } });
    await withDice(0, () => castAt('Grease', ['z1'], 1, { originGx: 6, originGy: 5 }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Prone'], 'it was standing in it when it appeared');
    assert.ok(cellsOf('Grease').length >= 4 && cellsOf('Grease').every(c => c.multiplier === 2), 'a 10 ft square of Difficult Terrain');
    // z2 walks in: the save, and Prone on a failure.
    dungeon.positions!.z2 = { gx: 6, gy: 5 };
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 7, 5, 6, 5));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Prone'], 'entering made it save');
    await applyCondition(SLUG, 'z2', 'Prone', undefined); // already down; stand it up and step in again the same turn: another save
    const { clearCondition } = await import('@/combat/runtime/statusEffects.ts');
    await clearCondition(SLUG, 'z2', 'Prone');
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 7, 5, 6, 5));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Prone'], 'no once-a-turn limit: it saves every time it enters');
    await clearCondition(SLUG, 'z2', 'Prone');
    await withDice(0.999, () => checkMovementTriggers(SLUG, 'z2', 7, 5, 6, 5));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'a passed save keeps it on its feet');
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z2!));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Prone'], 'ending the turn there is a save too');
    // Not concentration: it outlasts the caster's attention and ends with its minute.
    assert.ok(!(await hasCondition(idOf('Aria'), 'Concentrating')));
    pruneExpiredHazardCells(SLUG, f.enc, 5);
    assert.ok(cellsOf('Grease').length > 0, 'still there in round 5');
    pruneExpiredHazardCells(SLUG, f.enc, 12);
    assert.strictEqual(cellsOf('Grease').length, 0, 'after 10 rounds the grease is gone');
    await resetSlots(); dungeon.hazardCells = []; f.teardown();
  });


  check('Fog Cloud: a Heavily Obscured disc (20 ft radius, +20 ft per slot level above 1), disadvantage to attacks through it in both directions, gone when concentration breaks', async () => {
    const f = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 11, gy: 5 } });
    await castAt('Fog Cloud', [], 1, { originGx: 7.5, originGy: 5.5 });
    const first = cellsOf('Fog Cloud');
    const reach = (cells: typeof first) => Math.max(...cells.map(c => Math.max(Math.abs(c.gx - 7), Math.abs(c.gy - 5))));
    assert.ok(first.every(c => c.obscures), 'Heavily Obscured');
    assert.strictEqual(reach(first), 4, 'a 20 ft radius is 4 cells out');
    assert.ok(!first.some(c => c.gx === 11 && c.gy === 9), 'a disc, not a square — the corner is outside');
    await breakConcentration(SLUG, idOf('Aria')); f.aria.refillResources();
    await castAt('Fog Cloud', [], 3, { originGx: 7.5, originGy: 5.5 });
    assert.strictEqual(reach(cellsOf('Fog Cloud')), 12, 'a 3rd-level slot is two levels up: 20 + 40 = 60 ft radius');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 1], 'a 1st and a 3rd-level slot');
    // Aria swings at z1, inside the cloud: Disadvantage. z2 swinging at her across the cloud: the same.
    dungeon.positions!.z1 = { gx: 3, gy: 5 }; // inside the (now huge) cloud, next to Aria
    f.aria.refillResources();
    await withDice(0.5, async () => { aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: sword, actionType: 'action' }); await sleep(1200); });
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'she cannot see through it');
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'nor can the creature swinging back');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(cellsOf('Fog Cloud').length, 0, 'the fog clears with her concentration');
    await resetSlots(); dungeon.hazardCells = []; f.teardown();
  });


  check('Arms of Hadar: Strength save, 2d6 Necrotic (half on a success), and only a failure takes the target\'s Reactions until the start of its next turn; +1d6 a slot level', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 }, z3: { gx: 8, gy: 5 } }); startRound(f);
    const lockOf = (id: string) => getStateEngine(SLUG).hasHookOwnedBy(id, 'reactionLock');
    await withSeq([0, 0, 0, 0, 0, 0.999, 0.999, 0.999, 0.999, 0.999], () => cast('Arms of Hadar', ['z1', 'z2']));
    assert.strictEqual(hpOf(f, 'z1'), 98, '2d6 with every die a 1');
    assert.ok(lockOf('z1') && !lockOf('z3'), 'the failure loses its Reactions; the one out of range is untouched');
    await beginTurn('z1', 2);
    assert.ok(!lockOf('z1'), 'until the start of its next turn');
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }); startRound(g);
    await withDice(0.999, () => cast('Arms of Hadar', ['z1']));
    assert.strictEqual(hpOf(g, 'z1'), 100 - 6, 'a success takes half of 12');
    assert.ok(!lockOf('z1'), 'and keeps its Reactions');
    await resetSlots(); g.aria.refillResources();
    await withDice(0, () => castAt('Arms of Hadar', ['z2'], 3));
    assert.strictEqual(hpOf(g, 'z2'), 100 - 4, 'a 3rd-level slot: 4d6');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await resetSlots(); g.teardown();
  });


  check('Ensnaring Strike: a Bonus Action that arms your next weapon hit; the hit puts Restrained on a failed save and 1d6 Piercing at the start of its turns; it is held on your concentration', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'cast as a Bonus Action');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the Action is still there for the swing');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'the slot is spent by the hit, not by arming it');
    assert.ok(armed(), 'armed for the next weapon hit');
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'and nothing happens to anyone yet — not even the caster');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'recurringDamage'), 'the vines are not on the caster');
    await withDice(0.5, () => swingAt('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained'], 'it failed the save (6 against DC 14)');
    assert.ok(!armed(), 'spent on the hit');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'and the hit paid for it');
    assert.ok((await concentrationOf())?.targetIds.includes('z1'), 'the vines are linked to her concentration');
    const before = hpOf(f, 'z1');
    await withDice(0.5, () => beginTurn('z1', 2));
    assert.strictEqual(hpOf(f, 'z1'), before - 4, '1d6 Piercing at the start of its turn (a 4 on this die)');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'losing concentration frees it');
    await resetSlots(); f.teardown();
  });


  check('Ensnaring Strike: a passed save ends the spell on the spot; a Large creature saves with Advantage; a swing that misses spends nothing and the arming lapses with the turn, concentration too', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }, false, { z2: 'Large' }); startRound(f);
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0.999, () => swingAt('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'it saved');
    assert.ok(!armed() && !(await concentrationOf()), '"the vines shrivel away, and the spell ends"');
    await resetSlots(); f.aria.refillResources(); rolls.length = 0;
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0.5, () => swingAt('z2'));
    assert.strictEqual(rolls.find(r => r.label.includes('save vs Ensnaring Strike'))!.breakdown.mode, 'advantage', 'Large or larger');
    await resetSlots(); f.aria.refillResources(); rolls.length = 0;
    await breakConcentration(SLUG, idOf('Aria')); for (const id of ['z1', 'z2']) await applyCondition(SLUG, id, 'Prone', undefined).catch(() => {}); // (clear the previous hold)
    getStateEngine(SLUG).unregisterByOwner('z2');
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0.5, () => swingAt('z1'));
    assert.strictEqual(rolls.find(r => r.label.includes('save vs Ensnaring Strike'))!.breakdown.mode, 'normal', 'a Medium creature gets no Advantage');
    await resetSlots(); f.aria.refillResources();
    await breakConcentration(SLUG, idOf('Aria'));
    getStateEngine(SLUG).unregisterByOwner('z1');
    // A miss: the arming stays for the rest of the turn, then lapses with the concentration it was holding.
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0, () => swingAt('z2'));
    assert.ok(armed(), 'a miss does not use it up');
    advanceTurn(SLUG, f.enc); await sleep(400);
    assert.ok(!armed() && !(await concentrationOf()), 'unused when the turn ends: gone, and she is no longer concentrating on it');
    await sleep(1500);
    await resetSlots(); f.teardown();
  });


  check('Ensnaring Strike: the target or a creature within reach can spend an action on the Athletics check; success ends the spell for good. Entangle lets only the held creature try', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 5 } }, true); startRound(f);
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    await withDice(0.5, () => swingAt('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained']);
    // Bex is at (2,6): within reach of z1 at (3,5). A failed check leaves it held and costs her action.
    f.bex!.refillResources();
    await withDice(0, () => resolveHoldEscape(SLUG, idOf('Bex'), 'z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained'], 'a natural 1');
    assert.strictEqual(f.bex!.actionsRemaining, 0, 'it cost her Action');
    f.bex!.refillResources();
    await withDice(0.999, () => resolveHoldEscape(SLUG, idOf('Bex'), 'z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'a 20 frees it');
    assert.ok(!(await concentrationOf()), 'and "the spell ends"');
    await resetSlots();
    // Out of reach: refused, nothing spent.
    f.aria.refillResources();
    await castAt('Ensnaring Strike', [idOf('Aria')], 1);
    dungeon.positions!.z1 = { gx: 3, gy: 5 };
    await withDice(0.5, () => swingAt('z1'));
    f.bex!.refillResources(); dungeon.positions!.Bex = { gx: 9, gy: 9 };
    await withDice(0.999, () => resolveHoldEscape(SLUG, idOf('Bex'), 'z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained'], 'too far away to help');
    assert.strictEqual(f.bex!.actionsRemaining, 1, 'and nothing was spent');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    // Entangle: no helpers.
    dungeon.positions!.Bex = { gx: 2, gy: 6 };
    await withDice(0, () => castAt('Entangle', ['z1'], 1, { originGx: 4, originGy: 5 }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained']);
    await withDice(0.999, () => resolveHoldEscape(SLUG, idOf('Bex'), 'z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained'], 'Entangle: "A Restrained creature can take an action" — its own');
    assert.strictEqual(f.bex!.actionsRemaining, 1, 'and she kept her action');
    await breakConcentration(SLUG, idOf('Aria')); dungeon.hazardCells = []; await resetSlots(); f.teardown();
  });


  check('Hail of Thorns: needs a Ranged weapon (a Melee hit leaves it armed), then the target and every creature within 5 ft make a Dexterity save for 1d10 Piercing (half on a success), +1d10 a slot level', async () => {
    const f = fight({ z0: { gx: 3, gy: 5 }, z1: { gx: 8, gy: 5 }, z2: { gx: 8, gy: 6 }, z3: { gx: 12, gy: 5 } }); startRound(f);
    await castAt('Hail of Thorns', [idOf('Aria')], 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot until the arrow hits');
    const z0 = hpOf(f, 'z0');
    await withDice(0.5, () => swingAt('z0', sword));
    assert.ok(hpOf(f, 'z0') < z0, 'the sword hit');
    assert.ok(armed(), 'but a Melee weapon does not use Hail of Thorns up');
    assert.ok(!swings.at(-1)!.bonusSpellName, 'no thorns on the sword');
    f.aria.refillResources(); // (the swing cost the Action; the bow shot needs its own)
    await withDice(0.5, () => swingAt('z1', bow));
    assert.strictEqual(swings.at(-1)!.bonusSpellName, 'Hail of Thorns');
    assert.ok(!armed(), 'spent');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'the hit paid for it');
    assert.strictEqual(hpOf(f, 'z2'), 100 - 6, 'the creature next to the target takes 1d10 (a 6) on its failed save');
    assert.strictEqual(hpOf(f, 'z3'), 100, 'one 20 ft off is untouched');
    assert.ok(swings.at(-1)!.damage! >= 6, 'the target takes the arrow and the thorns');
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 8, gy: 6 }, z3: { gx: 9, gy: 5 } }); startRound(g);
    g.z.z3!.creature!.stats = { ...weak, dex: 20 }; // +5: 16 against DC 14, a success (a copy: `weak` is shared)
    await castAt('Hail of Thorns', [idOf('Aria')], 2);
    await withDice(0.5, () => swingAt('z1', bow));
    assert.strictEqual(hpOf(g, 'z2'), 100 - 12, 'a 2nd-level slot: 2d10 (6 + 6) on a failure');
    assert.strictEqual(hpOf(g, 'z3'), 100 - 6, 'and half of it on a success');
    await resetSlots(); g.teardown();
  });


  check('Ice Knife: a hit deals 1d10 Piercing; hit or miss the shard bursts — Dexterity save or 2d6 Cold for the target and everything within 5 ft, nothing on a success; the Cold grows +1d6 a slot, the Piercing does not', async () => {
    const f = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 7, gy: 6 }, z3: { gx: 11, gy: 5 } }); startRound(f);
    await withDice(0.5, () => spellAttackAt('Ice Knife', ['z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 6 - 8, 'hit: 1d10 Piercing (6) and the burst (2d6 = 8)');
    assert.strictEqual(hpOf(f, 'z2'), 100 - 8, 'the creature beside it takes the burst only');
    assert.strictEqual(hpOf(f, 'z3'), 100, 'one 20 ft away is untouched');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 7, gy: 6 } }); startRound(g);
    await withDice(0, () => spellAttackAt('Ice Knife', ['z1'], 1));
    assert.strictEqual(hpOf(g, 'z1'), 100 - 2, 'a miss still bursts: 2d6 (2) and no Piercing');
    assert.strictEqual(hpOf(g, 'z2'), 100 - 2);
    await resetSlots(); g.teardown();
    const h = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 7, gy: 6 } }); startRound(h);
    h.z.z2!.creature!.stats = { ...weak, dex: 20 }; // 16 against DC 14: a success takes nothing
    await withDice(0.5, () => spellAttackAt('Ice Knife', ['z1'], 3));
    assert.strictEqual(hpOf(h, 'z1'), 100 - 6 - 16, 'a 3rd-level slot: 4d6 Cold (16); the Piercing is still 1d10');
    assert.strictEqual(hpOf(h, 'z2'), 100, 'a passed save takes no damage at all');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await resetSlots(); h.teardown();
  });


  check('Goodberry: ten berries in your pack; eating one is a Bonus Action that restores 1 HP; the uneaten ones are gone after 24 hours of world time, not before', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 20, inventory: c.inventory!.filter(i => i.name !== 'Goodberry') }));
    f.aria.currentHp = 20;
    await castAt('Goodberry', [idOf('Aria')], 1);
    const berries = (await inventoryOf()).find(i => i.name === 'Goodberry')!;
    assert.strictEqual(berries.quantity, 10, 'ten of them');
    assert.strictEqual(berries.expiresAtSecs, (await getWorldTimeSecs(SLUG)) + 24 * 3600, 'good for 24 hours');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'the cast was the Action');
    aria.emit('consumable:used', { characterId: idOf('Aria'), characterName: 'Aria', itemId: berries.id });
    await sleep(500);
    assert.strictEqual((await inventoryOf()).find(i => i.name === 'Goodberry')!.quantity, 9);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'eating is a Bonus Action');
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.currentHp, 21, 'and restores 1 Hit Point');
    await advanceClock(SLUG, 23 * 3600);
    assert.ok((await inventoryOf()).some(i => i.name === 'Goodberry'), 'still good after 23 hours');
    await advanceClock(SLUG, 2 * 3600);
    assert.ok(!(await inventoryOf()).some(i => i.name === 'Goodberry'), '"Uneaten berries disappear when the spell ends"');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 }));
    await resetSlots(); f.teardown();
  });


  check("Tenser's Floating Disk: appears at your side, snaps back when you walk off, and is gone after an hour of world time", async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    dungeon.entities = [];
    await castAt("Tenser's Floating Disk", [idOf('Aria')], 1);
    const disk = () => dungeon.entities.find(e => e.followsId === 'Aria');
    assert.ok(disk(), 'on the map');
    assert.strictEqual(disk()!.expiresAtSecs, (await getWorldTimeSecs(SLUG)) + 3600, 'for an hour');
    aria.emit('token:move', { tokenId: 'Aria', gx: 7, gy: 5 });
    await sleep(500);
    assert.deepStrictEqual([disk()!.x, disk()!.y], [7, 5], 'it follows when she is more than 20 ft off');
    await advanceClock(SLUG, 3601);
    assert.ok(!disk(), 'and is gone when the hour is up');
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    await resetSlots(); f.teardown();
  });


  check('Unseen Servant: Medium, Invisible, AC 10, 1 HP; its first drag on your turn is the command (Bonus Action) and gives it 15 ft; it takes no turn of its own; 60 ft from you or 0 HP or an hour ends it', async () => {
    await savePartyAllies(SLUG, []);
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Unseen Servant', [idOf('Aria')], 1);
    const sb = (await loadPartyAllies(SLUG)).find(a => a.name === 'Unseen Servant')!;
    assert.ok(sb && sb.hp === 1 && sb.ac === 10 && sb.size === 'Medium' && sb.commanded?.moveFt === 15 && sb.leashFt === 60, 'its statistics and rules are on the roster');
    const servant = f.enc.findParticipant(sb.id)!;
    assert.ok(servant, 'and in the fight');
    assert.ok(servant.creature!.conditions.some(c => c.name === 'Invisible'), 'Invisible');
    assert.strictEqual(sb.expiresAtSecs, (await getWorldTimeSecs(SLUG)) + 3600, 'for an hour');
    // Dragging: the first move spends the Bonus Action; 15 ft total, then nothing more this turn.
    f.aria.refillResources();
    const at = () => dungeon.positions![sb.id]!;
    const drag = async (gx: number, gy: number) => { aria.emit('token:move', { tokenId: sb.id, gx, gy }); await sleep(400); };
    await drag(4, 5); // 10 ft
    assert.deepStrictEqual(at(), { gx: 4, gy: 5 }, 'moved 10 ft');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'commanding it cost her Bonus Action');
    await drag(5, 5); // 5 ft more: 15 in all
    assert.deepStrictEqual(at(), { gx: 5, gy: 5 });
    await drag(6, 5);
    assert.deepStrictEqual(at(), { gx: 5, gy: 5 }, 'out of movement for the turn: the drag is refused');
    // Not on her turn: nobody to command it.
    f.enc.advanceTurn(); // (to whoever is next)
    servant.commandedThisTurn = false; servant.commandMoveLeftFt = 0; f.aria.bonusActionsRemaining = 1;
    await drag(5, 6);
    assert.deepStrictEqual(at(), { gx: 5, gy: 5 }, 'only on her own turn');
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'and no Bonus Action was spent');
    // It takes no turn of its own: the order passes straight over it.
    servant.initiative = 15; f.enc.sortTurnOrder();
    while (f.enc.currentActor?.id !== idOf('Aria')) f.enc.advanceTurn();
    advanceTurn(SLUG, f.enc); await sleep(400);
    assert.notStrictEqual(f.enc.currentActor?.id, sb.id, 'it was skipped');
    await sleep(1500);
    // The leash: a command that would carry it more than 60 ft from her ends the spell.
    while (f.enc.currentActor?.id !== idOf('Aria')) f.enc.advanceTurn();
    await resetSlots(); f.aria.refillResources(); servant.commandedThisTurn = false; servant.commandMoveLeftFt = 0;
    dungeon.positions!.Aria = { gx: 0, gy: 5 }; dungeon.positions![sb.id] = { gx: 12, gy: 5 };
    await drag(13, 5); // 5 ft move, but 65 ft from her
    assert.ok(!(await rosterNames()).includes('Unseen Servant'), 'gone from the roster');
    assert.ok(servant.creature!.isDead(), 'and from the fight');
    // 0 Hit Points ends it too (a second one).
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    f.aria.refillResources();
    await castAt('Unseen Servant', [idOf('Aria')], 1);
    const second = (await loadPartyAllies(SLUG)).find(a => a.name === 'Unseen Servant')!;
    await applyDamageToCreature(SLUG, second.id, 1);
    assert.ok(!(await rosterNames()).includes('Unseen Servant'), 'at 0 Hit Points the spell ends');
    // An hour of world time ends it (a third).
    await resetSlots(); f.aria.refillResources();
    await castAt('Unseen Servant', [idOf('Aria')], 1);
    assert.ok((await rosterNames()).includes('Unseen Servant'));
    await advanceClock(SLUG, 3601);
    assert.ok(!(await rosterNames()).includes('Unseen Servant'), 'after an hour');
    await savePartyAllies(SLUG, []); dungeon.positions!.Aria = { gx: 2, gy: 5 };
    await resetSlots(); f.teardown();
  });


  check('Find Familiar: an animal shape (Owl, Cat, …) and a spirit kind (Celestial, Fey, Fiend), its own statistics, no attacks; costs the incense; recasting swaps the form; 0 HP makes it disappear until recast', async () => {
    await savePartyAllies(SLUG, []);
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Find Familiar', [idOf('Aria')], 1, { chosenFamiliar: { name: 'Mog', description: 'A one-eyed owl.', beast: 'Owl', kind: 'Fiend' } });
    const owl = (await loadPartyAllies(SLUG)).find(a => a.name === 'Mog')!;
    assert.ok(owl, 'summoned, under the name she gave it');
    assert.deepStrictEqual([owl.creatureType, owl.size, owl.hp, owl.ac, owl.speed, owl.attacks.length, owl.familiar, owl.ownerId], ['Fiend', 'Tiny', 1, 11, 60, 0, true, idOf('Aria')], 'an Owl, but a Fiend; it can\'t attack');
    assert.strictEqual((await inventoryOf()).find(i => i.name === 'Incense')!.quantity, 19, 'the incense is consumed');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'a 1st-level slot');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'cast in a fight it is spent as the Action (the hour-long casting is not modelled)');
    await resetSlots(); f.aria.refillResources();
    await castAt('Find Familiar', [idOf('Aria')], 1, { chosenFamiliar: { name: 'Whiskers', description: '', beast: 'Cat', kind: 'Dragon' } });
    const roster = await loadPartyAllies(SLUG);
    assert.deepStrictEqual(roster.map(a => a.name), ['Whiskers'], 'one familiar only: the new form replaces the old');
    assert.strictEqual(roster[0]!.creatureType, 'Fey', 'an unknown kind is the default, Fey');
    assert.ok(f.enc.findParticipant(owl.id)!.creature!.isDead(), 'and the old one is out of the fight');
    await applyDamageToCreature(SLUG, roster[0]!.id, 5);
    assert.deepStrictEqual(await rosterNames(), [], 'at 0 Hit Points it disappears');
    await savePartyAllies(SLUG, []); await resetSlots(); f.teardown();
  });


  check('AI-cast Arms of Hadar: an AI party member bursts it when enemies crowd it, the same save, damage and Reaction lock as a click; and never casts Hail of Thorns, Goodberry or the summons', async () => {
    const f = fight({ z1: { gx: 3, gy: 6 }, z2: { gx: 2, gy: 7 } }, true); startRound(f);
    dungeon.positions!.Aria = { gx: 12, gy: 1 };
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!, f.z.z2!], round: 1 };
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    await withDice(0, () => executeDirective(SLUG, f.bex!, bex, { kind: 'castSpell', spellName: 'Arms of Hadar' } as never, f.z.z1!, ctx as never));
    await sleep(2500);
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [98, 98], '2d6 (dice at 1) to each of them');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'reactionLock'), 'and they lose their Reactions');
    for (const n of ['Hail of Thorns', 'Goodberry', 'Find Familiar', "Tenser's Floating Disk", 'Unseen Servant']) assert.strictEqual(aiCastRoute(spellOf(n)), undefined, `${n}: nothing the AI can usefully click`);
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    await resetSlots(); await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, spellSlotsUsed: [], conditions: [] })); f.teardown();
  });


  check('Ensnaring Strike upcast: +1d6 Piercing a slot level above 1 (a 3rd-level slot: 3d6 each turn); the other level-1 spells that do not scale (Entangle, Grease, Goodberry, Find Familiar, Floating Disk, Unseen Servant) simply take the slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Ensnaring Strike', [idOf('Aria')], 3);
    await withDice(0.5, () => swingAt('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Restrained']);
    const before = hpOf(f, 'z1');
    await withDice(0.5, () => beginTurn('z1', 2));
    assert.strictEqual(hpOf(f, 'z1'), before - 12, '3d6 (4 each)');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Entangle', ['z1'], 2, { originGx: 4, originGy: 5 }));
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'a 2nd-level slot is spent, nothing else changes');
    assert.strictEqual(cellsOf('Entangle').length, 16, 'the same 20 ft square');
    await breakConcentration(SLUG, idOf('Aria')); dungeon.hazardCells = []; await resetSlots(); f.teardown();
  });


});
