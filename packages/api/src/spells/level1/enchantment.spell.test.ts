import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { resolveShake, previewPlayerAttack } from '@/socketHandlers/combat.ts';
import { runEnemyAI } from '@/combat/runtime/ai.ts';
import { effectiveSpeedFor } from '@/combat/runtime/statusEffects.ts';
import { tetherBlocks, endTethersAtTurnEnd } from '@/combat/runtime/tether.ts';
import { walkParticipant } from '@/combat/runtime/movement.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { getCharacter } from '@/storage.ts';
import { rollSavingThrow, rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { advanceTurn } from '@/combat/runtime/lifecycle.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { charmerIds } from '@/combat/runtime/statusEffects.ts';
import { autoStandUp } from '@/combat/runtime/prone.ts';
import { SLUG, answerReaction, aria, barbsOwed, bootFixture, cast, castAt, cellDist, check, conditionsOf, creatureAttack, dungeon, endTurn, fight, hpOf, idOf, plainSwing, registerBarbs, resetSlots, rolls, saveResults, setLevel, shutdownFixture, sleep, slotsUsed, spellOf, spent, startRound, startTurnOf, stats, swings, sword, told, withDice, withSeq } from '@/spells/fixture.ts';

describe('Level 1 enchantment', () => {
  beforeAll(async () => {
    await bootFixture('level1-enchantment');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);
  check('Animal Friendship: only a Beast is a legal target (refused, nothing spent); a failed save charms it; the caster\'s allies damaging it ends the spell, other damage does not', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } }, true, {}, { types: { z1: 'Beast', z2: 'Humanoid' } });
    await withDice(0, () => cast('Animal Friendship', ['z2']));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'not a Beast: refused');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'and no slot was spent');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'nor the Action');
    await withDice(0, () => cast('Animal Friendship', ['z1']));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Charmed']);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: 'z2' });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Charmed'], 'damage from a creature that is not on the caster\'s side does not end it');
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Bex') });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'an ally of the caster damaging it ends the spell');
    f.aria.refillResources();
    await withDice(0, () => cast('Animal Friendship', ['z1']));
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'and so does the caster');
    await resetSlots(); f.teardown();
  });


  check('Animal Friendship: each slot level above 1 adds a Beast; a client cannot send more targets than the slot buys', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 }, z3: { gx: 4, gy: 7 } }, false, {}, { types: { z1: 'Beast', z2: 'Beast', z3: 'Beast' } });
    await withDice(0, () => castAt('Animal Friendship', ['z1', 'z2', 'z3'], 1));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2'), conditionsOf(f, 'z3')], [['Charmed'], [], []], 'a 1st-level slot: one Beast');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Animal Friendship', ['z1', 'z2', 'z3'], 3));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2'), conditionsOf(f, 'z3')], [['Charmed'], ['Charmed'], ['Charmed']], 'a 3rd-level slot: three');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await resetSlots(); f.teardown();
  });


  check('Charm Person: Humanoids only; Advantage on the save when you are fighting it, none against a bystander; allies and the caster ending it', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 }, a1: { gx: 5, gy: 6 } }, true, {}, { allies: ['a1'], types: { z1: 'Humanoid', z2: 'Beast', a1: 'Humanoid' } });
    await withDice(0, () => cast('Charm Person', ['z2']));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'a Beast is not a legal target');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    saveResults.length = 0;
    await withDice(0.5, () => cast('Charm Person', ['z1']));
    assert.strictEqual(saveResults.at(-1)!.outcomes[0]!.breakdown.mode, 'advantage', 'it is fighting us');
    f.aria.refillResources();
    await withDice(0.5, () => cast('Charm Person', ['a1']));
    assert.notStrictEqual(saveResults.at(-1)!.outcomes[0]!.breakdown.mode, 'advantage', 'a creature on our side is not being fought');
    await withDice(0, async () => { f.aria.refillResources(); await cast('Charm Person', ['z1']); });
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Charmed']);
    assert.ok(charmerIds(SLUG, 'z1').includes(idOf('Aria')), 'it is charmed by Aria');
    const told: string[] = []; aria.on('chat:message', (m: { text: string }) => told.push(m.text));
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Bex') });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'an ally damaging it ends the charm');
    assert.ok(told.some(t => t.includes('realizes') && t.includes('charmed')), 'and it knows it was charmed');
    await resetSlots(); f.teardown();
  });


  check('Charm Person: one more Humanoid per slot level above 1, never more than the slot buys', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } }, false, {}, { types: { z1: 'Humanoid', z2: 'Humanoid' } });
    await withDice(0, () => castAt('Charm Person', ['z1', 'z2'], 1));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Charmed'], []], 'a 1st-level slot: one');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Charm Person', ['z1', 'z2'], 2));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Charmed'], ['Charmed']], 'a 2nd-level slot: two');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await resetSlots(); f.teardown();
  });


  check('Sleep: Incapacitated until the end of its next turn, then a second save — fail and it is Unconscious (Speed 0) for the duration; pass and the spell ends on it', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 8, gy: 7 } }); startRound(f);
    await withDice(0, () => cast('Sleep', ['z1'], { originGx: 8, originGy: 5 }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Incapacitated'], 'first stage');
    assert.strictEqual(f.z.z1!.actionsRemaining, 0, 'no actions');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 30, '2024 Incapacitated takes actions and reactions, not Speed');
    await withDice(0, () => endTurn('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Unconscious', 'Prone'], 'it failed the second save: Unconscious (and so Prone), no longer merely Incapacitated');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 0, 'Unconscious: Speed 0');
    f.z.z1!.refillResources();
    await runEnemyAI(SLUG, f.z.z1!);
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 8, gy: 5 }, 'an Unconscious zombie does not walk');
    assert.strictEqual(f.aria.currentHp, 40, 'nor attack');
    await withDice(0.999, () => endTurn('z1', 2));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Unconscious', 'Prone'], 'there is no third save: it lasts the duration');
    // Passing the second save ends it.
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); f.aria.refillResources();
    await withDice(0, () => cast('Sleep', ['z2'], { originGx: 8, originGy: 7 }));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Incapacitated']);
    await withDice(0.999, () => endTurn('z2'));
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'a passed second save: it wakes');
    await resetSlots(); f.teardown();
  });


  check('Sleep: damage wakes only the target it hit (the caster keeps concentrating for the rest); someone within 5 ft can shake it awake with an action', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 }, z3: { gx: 9, gy: 6 } }, true); startRound(f);
    dungeon.positions!.Bex = { gx: 4, gy: 6 };
    await withDice(0, () => cast('Sleep', ['z1', 'z2'], { originGx: 3, originGy: 5 }));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Incapacitated'], ['Incapacitated']], 'both in the 5 ft sphere');
    await withDice(0, () => endTurn('z1')); await withDice(0, () => endTurn('z2'));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Unconscious', 'Prone'], ['Unconscious', 'Prone']]);
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Prone'], 'damage ends it on that creature — it wakes Prone (2024 Unconscious)');
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Unconscious', 'Prone'], 'and not on the other');
    const link = () => getCharacter(SLUG, idOf('Aria')).then(c => c!.conditions?.find(x => x.name === 'Concentrating')?.concentration);
    assert.ok(await link(), 'one creature still sleeps, so Aria still concentrates');
    // Bex is within 5 ft of z2: shaking it awake costs her action.
    const bex = f.bex!; bex.refillResources();
    assert.strictEqual(await resolveShake(SLUG, idOf('Bex'), 'z2'), true);
    assert.deepStrictEqual(conditionsOf(f, 'z2'), ['Prone'], 'shaken awake, still on the ground');
    assert.strictEqual(bex.actionsRemaining, 0, 'it cost her action');
    assert.strictEqual(await link(), undefined, 'nobody sleeps any more: the spell is over');
    // Out of reach and nothing-to-wake are refused without spending anything.
    bex.refillResources(); dungeon.positions!.Bex = { gx: 0, gy: 0 };
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); f.aria.refillResources();
    await withDice(0, () => cast('Sleep', ['z3'], { originGx: 9, originGy: 6 }));
    assert.strictEqual(await resolveShake(SLUG, idOf('Bex'), 'z3'), false, 'too far away');
    assert.strictEqual(bex.actionsRemaining, 1, 'and nothing was spent');
    await resetSlots(); f.teardown();
  });


  check('Sleep: creatures that do not sleep (Undead, Constructs, elves) automatically succeed; allies are left out of "creatures of your choice"', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 8, gy: 6 }, a1: { gx: 9, gy: 5 }, elf: { gx: 9, gy: 6 } }, false, {}, { allies: ['a1'], types: { z1: 'Undead', z2: 'Humanoid', a1: 'Humanoid', elf: 'Humanoid' } });
    await withDice(0, () => cast('Sleep', ['z1', 'z2', 'a1', 'elf'], { originGx: 8, originGy: 5 }));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2'), conditionsOf(f, 'a1'), conditionsOf(f, 'elf')], [[], ['Incapacitated'], [], []], 'only the sleeper: not the Undead, not our own, not the elf');
    await resetSlots(); f.teardown();
  });


  check("Tasha's Hideous Laughter: Prone and Incapacitated, can't stand up; each hit prompts a save with Advantage; the end-of-turn save has none; success ends the spell", async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    const rolls: { label: string; breakdown: { mode: string } }[] = [];
    const onRoll = (r: (typeof rolls)[number]) => rolls.push(r); aria.on('combat:roll', onRoll);
    await withDice(0, () => cast("Tasha's Hideous Laughter", ['z1']));
    assert.deepStrictEqual(conditionsOf(f, 'z1').sort(), ['Incapacitated', 'Prone']);
    await autoStandUp(SLUG, f.z.z1!, 30);
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), "it can't end the Prone condition on itself");
    await withDice(0, () => endTurn('z1')); await sleep(300);
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), 'failed the end-of-turn save');
    assert.notStrictEqual(rolls.at(-1)!.breakdown.mode, 'advantage', 'the turn-end save is a plain one');
    await withDice(0, async () => { await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') }); await sleep(500); });
    assert.strictEqual(rolls.at(-1)!.breakdown.mode, 'advantage', 'a save after taking damage has Advantage');
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), 'which it failed');
    await withDice(0.999, async () => { await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') }); await sleep(500); });
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'a successful save ends the spell');
    const link = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.find(x => x.name === 'Concentrating');
    assert.strictEqual(link, undefined, 'and the caster stops concentrating');
    aria.off('combat:roll', onRoll);
    await resetSlots(); f.teardown();
  });


  check("Tasha's Hideous Laughter: an extra creature per slot level above 1, never more than the slot buys", async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } });
    await withDice(0, () => castAt("Tasha's Hideous Laughter", ['z1', 'z2'], 1));
    assert.deepStrictEqual([conditionsOf(f, 'z1').length > 0, conditionsOf(f, 'z2').length > 0], [true, false], 'a 1st-level slot: one creature');
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } });
    await withDice(0, () => castAt("Tasha's Hideous Laughter", ['z1', 'z2'], 2));
    assert.deepStrictEqual([conditionsOf(g, 'z1').length > 0, conditionsOf(g, 'z2').length > 0], [true, true], 'a 2nd-level slot: two');
    await resetSlots(); g.teardown();
  });


  check('Command, Halt: nothing happens at once; on its next turn it has no action, Bonus Action or movement; the turn after is its own', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => cast('Command', ['z1'], { chosenCommand: 'Halt' }));
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 30, 'not until its turn');
    const z = await startTurnOf(f, 'z1');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 0, 'no movement');
    assert.strictEqual(z.actionsRemaining + z.bonusActionsRemaining, 0, 'no action or Bonus Action');
    assert.ok(z.reactionsRemaining > 0, 'a Reaction is still its own');
    await runEnemyAI(SLUG, z); await sleep(1200);
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 6, gy: 5 }, 'it does not move');
    assert.strictEqual(f.aria.currentHp, 40, 'or attack');
    startRound(f, 2); await startTurnOf(f, 'z1', 2);
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 30, 'the next turn is free again');
    assert.strictEqual(f.z.z1!.actionsRemaining, 1);
    await resetSlots(); f.teardown();
  });


  check('Command, Approach and Flee: on its turn it moves toward you (stopping within 5 ft) or as far from you as its Speed allows, and the turn ends', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 5, gy: 7 } }); startRound(f);
    await withDice(0, () => cast('Command', ['z1'], { chosenCommand: 'Approach' }));
    await startTurnOf(f, 'z1');
    assert.strictEqual(cellDist(dungeon.positions!.z1!, dungeon.positions!.Aria!), 1, 'it walked up and stopped within 5 ft');
    assert.strictEqual(f.z.z1!.actionsRemaining, 0, 'and its turn is over');
    f.aria.refillResources();
    await withDice(0, () => cast('Command', ['z2'], { chosenCommand: 'Flee' }));
    const before = cellDist(dungeon.positions!.z2!, dungeon.positions!.Aria!);
    await startTurnOf(f, 'z2');
    assert.ok(cellDist(dungeon.positions!.z2!, dungeon.positions!.Aria!) >= before + 5, `it ran: ${JSON.stringify(dungeon.positions!.z2)}`);
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z2', 30), 0, 'and has no movement left');
    await resetSlots(); f.teardown();
  });


  check('Command, Grovel and Drop: Prone arrives on its turn, not before; Drop empties a player\'s hands; both end the turn; a made save does nothing', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 6 } }, true); startRound(f);
    await withDice(0, () => cast('Command', ['z1'], { chosenCommand: 'Grovel' }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'it hears the command now but obeys on its turn');
    const z = await startTurnOf(f, 'z1');
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Prone']);
    assert.strictEqual(z.actionsRemaining, 0, 'Grovel ends its turn');
    f.aria.refillResources();
    await withDice(0, () => cast('Command', [idOf('Bex')], { chosenCommand: 'Drop' }));
    assert.strictEqual((await getCharacter(SLUG, idOf('Bex')))!.equipment?.mainHand, 'longsword', 'not yet');
    const bex = await startTurnOf(f, idOf('Bex'));
    assert.strictEqual((await getCharacter(SLUG, idOf('Bex')))!.equipment?.mainHand, undefined, 'she let go of her sword');
    assert.strictEqual(bex.actionsRemaining, 0, 'and her turn is over');
    f.aria.refillResources();
    await withDice(0.999, () => cast('Command', ['z2'], { chosenCommand: 'Grovel' }));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z2', 'forcedTurn').length, 0, 'it made its save');
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, equipment: { mainHand: 'longsword' } }));
    await resetSlots(); f.teardown();
  });


  check('Command: only one of its five words — anything else is refused before a slot or action is spent', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => cast('Command', ['z1'], { chosenCommand: 'Dance' }));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'forcedTurn').length, 0);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.strictEqual(f.aria.actionsRemaining, 1);
    await resetSlots(); f.teardown();
  });


  check('Command: one more creature per slot level above 1, never more than the slot buys', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 6 }, z3: { gx: 6, gy: 7 } });
    await withDice(0, () => castAt('Command', ['z1', 'z2', 'z3'], 1, { chosenCommand: 'Halt' }));
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'forcedTurn').length), [1, 0, 0], 'a 1st-level slot: one creature');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Command', ['z1', 'z2', 'z3'], 3, { chosenCommand: 'Halt' }));
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'forcedTurn').length), [1, 1, 1], 'a 3rd-level slot: three');
    await resetSlots(); f.teardown();
  });


  check('Dissonant Whispers: psychic damage (half on a save), upcast +1d6 a level; a failed save sends it running with its Reaction, without provoking, and only if it has one', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 6 } }); startRound(f);
    await withDice(0, () => cast('Dissonant Whispers', ['z1']));
    assert.strictEqual(100 - hpOf(f, 'z1'), 3, '3d6, every die 1');
    assert.ok(cellDist(dungeon.positions!.z1!, dungeon.positions!.Aria!) >= 7, `it ran away: ${JSON.stringify(dungeon.positions!.z1)}`);
    assert.strictEqual(f.z.z1!.reactionsRemaining, 0, 'using its Reaction');
    assert.strictEqual(f.aria.reactionsRemaining, 1, 'and nobody got an Opportunity Attack on the way');
    f.aria.refillResources(); f.z.z2!.reactionsRemaining = 0;
    await withDice(0, () => castAt('Dissonant Whispers', ['z2'], 3));
    assert.strictEqual(100 - hpOf(f, 'z2'), 5, 'a 3rd-level slot: 5d6');
    assert.deepStrictEqual(dungeon.positions!.z2, { gx: 4, gy: 6 }, 'no Reaction left, so it stays put');
    f.aria.refillResources();
    dungeon.positions!.z1 = { gx: 3, gy: 5 }; f.z.z1!.reactionsRemaining = 1; f.z.z1!.creature!.currentHp = 100;
    await withDice(0.999, () => cast('Dissonant Whispers', ['z1']));
    assert.strictEqual(100 - hpOf(f, 'z1'), 9, 'a made save: half of 18');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 3, gy: 5 }, 'and it stays');
    assert.strictEqual(f.z.z1!.reactionsRemaining, 1, 'with its Reaction');
    await resetSlots(); f.teardown();
  });


  check('Dissonant Whispers: a player who fails runs too, and loses the Reaction', async () => {
    const f = fight({}, true); startRound(f);
    dungeon.positions!.Bex = { gx: 4, gy: 5 };
    await withDice(0, () => cast('Dissonant Whispers', [idOf('Bex')]));
    assert.ok(cellDist(dungeon.positions!.Bex!, dungeon.positions!.Aria!) >= 7, `${JSON.stringify(dungeon.positions!.Bex)}`);
    assert.strictEqual(f.bex!.reactionsRemaining, 0);
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, currentHp: 40 })); f.bex!.currentHp = 40;
    await resetSlots(); f.teardown();
  });


  check('Compelled Duel: Disadvantage on its attacks against anyone but you; it cannot willingly move more than 30 ft away', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }, true); startRound(f);
    await withDice(0, () => cast('Compelled Duel', ['z1']));
    assert.ok(getStateEngine(SLUG).getHooksOwnedBy('z1', 'tether').length === 1, 'tethered');
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.notStrictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'against the one who called the duel');
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.bex!, dungeon.positions!, dungeon.positions!.Bex));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'against anyone else');
    assert.ok(tetherBlocks(SLUG, 'z1', { gx: 13, gy: 5 }), 'a space 55 ft off is out');
    assert.strictEqual(tetherBlocks(SLUG, 'z1', { gx: 8, gy: 5 }), undefined, 'one 30 ft off is fine');
    const end = await walkParticipant(SLUG, z, { gx: 4, gy: 5 }, 'retreat', dungeon.positions!.Aria!, 30, 0, undefined);
    assert.strictEqual(end.gx, 8, 'running from Aria it stops at the end of the leash');
    await resetSlots(); f.teardown();
  });


  check("Compelled Duel: the real end of the caster's turn checks the distance (advanceTurn), and a creature next to them keeps it going", async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await withDice(0, () => cast('Compelled Duel', ['z1']));
    await advanceTurn(SLUG, f.enc); await sleep(300);
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'tether').length, 1, 'z1 is 10 ft away: still tethered');
    f.teardown(); await sleep(1500); // z1's turn timer (runEnemyAI, 800 ms) must fire against the torn-down fight, not the next one
    const g = fight({ z1: { gx: 4, gy: 5 } }); startRound(g);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); g.aria.refillResources();
    await withDice(0, () => cast('Compelled Duel', ['z1']));
    dungeon.positions!.z1 = { gx: 13, gy: 5 };
    await advanceTurn(SLUG, g.enc); await sleep(300);
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'tether').length, 0, 'z1 is 55 ft away when her turn ends: the duel is over');
    g.teardown(); await sleep(1500); await resetSlots();
  });


  check('Compelled Duel ends: an ally damages it, you attack or cast on someone else, or you end a turn 30+ ft from it — but not when you hurt it yourself', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 4 } }, true); startRound(f); // both beside Aria: her sword reaches
    const duel = async () => { await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] })); f.aria.refillResources(); await withDice(0, () => cast('Compelled Duel', ['z1'])); return () => getStateEngine(SLUG).getHooksOwnedBy('z1', 'tether').length; };
    const duelling = async () => !!(await getCharacter(SLUG, idOf('Aria')))!.conditions?.find(c => c.name === 'Concentrating');
    let held = await duel();
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Aria') }); await sleep(300);
    assert.strictEqual(held(), 1, 'you hurting it yourself does not end it');
    await plainSwing('z1');
    assert.strictEqual(held(), 1, 'nor attacking it');
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: idOf('Bex') }); await sleep(300);
    assert.strictEqual(held(), 0, 'an ally damaging it does');
    assert.strictEqual(await duelling(), false, 'and ends the concentration');
    held = await duel();
    await plainSwing('z2');
    assert.strictEqual(held(), 0, 'an attack roll against another creature ends it');
    held = await duel();
    await withDice(0.5, () => cast('Command', ['z2'], { chosenCommand: 'Halt' }));
    assert.strictEqual(held(), 0, 'a spell on an enemy other than the target ends it');
    held = await duel();
    dungeon.positions!.z1 = { gx: 13, gy: 5 };
    await endTethersAtTurnEnd(SLUG, idOf('Aria'));
    assert.strictEqual(held(), 0, 'ending your turn 30+ ft from it ends it');
    await resetSlots(); f.teardown();
  });


  check('Bane: a failed Charisma save puts -1d4 on its attack rolls and saves for the duration; a made save leaves it alone; it ends with the concentration; upcast adds a creature per level', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 }, z3: { gx: 4, gy: 7 }, z4: { gx: 4, gy: 8 } }); startRound(f);
    await withDice(0, () => castAt('Bane', ['z1', 'z2', 'z3', 'z4'], 1));
    assert.deepStrictEqual(['z1', 'z2', 'z3', 'z4'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length), [1, 1, 1, 0], 'a 1st-level slot: up to three creatures');
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.ok(swings.at(-1)!.breakdown.modifiers.some(m => m.label.includes('Bane') && m.value < 0), `its attack roll carries the penalty: ${JSON.stringify(swings.at(-1)!.breakdown.modifiers)}`);
    const save = await withDice(0.5, () => rollSavingThrow(SLUG, 'z2', 'wis', 10));
    assert.ok(save.breakdown!.modifiers.some(m => m.label.includes('Bane') && m.value < 0), 'and its saving throws');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z4', 'rollModifier').length, 0, 'the fourth was never a target');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length), [0, 0, 0], 'it ends with the concentration');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Bane', ['z1', 'z2', 'z3', 'z4'], 2));
    assert.deepStrictEqual(['z1', 'z2', 'z3', 'z4'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length), [1, 1, 1, 1], 'a 2nd-level slot: four');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await getStateEngine(SLUG).trigger('beforeRound', { round: 11 }, new Set(['z1', 'z2', 'z3', 'z4']));
    assert.deepStrictEqual(['z1', 'z2', 'z3', 'z4'].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length), [0, 0, 0, 0], 'it lapses after a minute (10 rounds)');
    await resetSlots(); f.aria.refillResources();
    await withDice(0.999, () => cast('Bane', ['z1']));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'rollModifier').length, 0, 'a made save: nothing');
    await resetSlots(); f.teardown();
  });


  check('Bless: +1d4 on the blessed creatures\' attack rolls and saves; three at 1st level, one more per slot level; it ends with the concentration', async () => {
    const f = fight({ a1: { gx: 3, gy: 4 }, a2: { gx: 3, gy: 7 }, z1: { gx: 3, gy: 5 } }, true, {}, { allies: ['a1', 'a2'] }); startRound(f); // z1 beside Aria: her sword reaches
    await castAt('Bless', [idOf('Aria'), idOf('Bex'), 'a1', 'a2'], 1);
    const blessed = (id: string) => getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier').length;
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex'), 'a1', 'a2'].map(blessed), [1, 1, 1, 0], 'a 1st-level slot: three');
    const preview = await previewPlayerAttack(SLUG, idOf('Aria'), 'Aria', { kind: 'weapon', targetId: 'z1', weapon: sword });
    assert.strictEqual(preview?.bonus! % 1, 0.5, 'the hit-chance hover counts the d4 at its average, 2.5');
    f.aria.refillResources();
    const swing = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(swing.breakdown.modifiers.some(m => m.label.includes('Bless') && m.value > 0), 'her attack roll carries the die');
    const save = await withDice(0.5, () => rollSavingThrow(SLUG, idOf('Bex'), 'dex', 10));
    assert.ok(save.breakdown!.modifiers.some(m => m.label.includes('Bless') && m.value > 0), 'and a blessed ally\'s save');
    await resetSlots(); f.aria.refillResources();
    await castAt('Bless', [idOf('Aria'), idOf('Bex'), 'a1', 'a2'], 2);
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex'), 'a1', 'a2'].map(blessed), [1, 1, 1, 1], 'a 2nd-level slot: four');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex'), 'a1', 'a2'].map(blessed), [0, 0, 0, 0], 'ends with the concentration');
    await resetSlots(); f.teardown();
  });


  check('Heroism: immune to Frightened (one already on it goes) and temp HP equal to the casting modifier at the start of each turn, not stacking; one more creature per slot level', async () => {
    const f = fight({}, true); startRound(f);
    await applyCondition(SLUG, idOf('Bex'), 'Frightened', undefined);
    await cast('Heroism', [idOf('Bex')]);
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(idOf('Bex'), 'conditionImmunity').length, 1);
    const frightened = async () => ((await getCharacter(SLUG, idOf('Bex')))!.conditions ?? []).some(c => c.name === 'Frightened');
    assert.strictEqual(await frightened(), false, 'the Frightened it had is gone');
    await applyCondition(SLUG, idOf('Bex'), 'Frightened', undefined);
    assert.strictEqual(await frightened(), false, 'and it cannot gain it');
    await startTurnOf(f, idOf('Bex'));
    assert.strictEqual(f.bex!.tempHp, 3, 'temp HP = her Intelligence modifier (+3) at the start of her turn');
    await startTurnOf(f, idOf('Bex'), 2);
    assert.strictEqual(f.bex!.tempHp, 3, 'temp HP do not stack');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(idOf('Bex'), 'conditionImmunity').length, 0, 'it ends with the concentration');
    await resetSlots(); f.aria.refillResources(); f.bex!.tempHp = 0;
    await castAt('Heroism', [idOf('Aria'), idOf('Bex')], 1);
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex')].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'conditionImmunity').length), [1, 0], 'a 1st-level slot: one creature');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    // A casting modifier of 0 or less gives nothing.
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...stats, int: 10 } }));
    f.bex!.tempHp = 0;
    await cast('Heroism', [idOf('Bex')]);
    await startTurnOf(f, idOf('Bex'), 3);
    assert.strictEqual(f.bex!.tempHp, 0, 'a +0 modifier grants no temp HP');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats }));
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    await castAt('Heroism', [idOf('Aria'), idOf('Bex')], 2);
    assert.deepStrictEqual([idOf('Aria'), idOf('Bex')].map(id => getStateEngine(SLUG).getHooksOwnedBy(id, 'conditionImmunity').length), [1, 1], 'a 2nd-level slot: two');
    await resetSlots(); f.teardown();
  });


  check('Hex: +1d6 necrotic on every attack roll that hits the cursed creature (weapon or spell), none on others; Disadvantage on checks with the chosen ability only', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }); startRound(f);
    await cast('Hex', ['z1'], { chosenAbility: 'str' });
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'it costs a Bonus Action');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    f.aria.refillResources();
    const before = hpOf(f, 'z1');
    await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(before - hpOf(f, 'z1'), 5 + 4, 'a longsword d8 (5) plus the Hex d6 (4)');
    f.aria.refillResources();
    const other = hpOf(f, 'z2');
    await withDice(0.5, () => plainSwing('z2'));
    assert.strictEqual(other - hpOf(f, 'z2'), 5, 'an uncursed creature takes only the sword');
    f.aria.refillResources();
    const sparks = hpOf(f, 'z1');
    await withDice(0.5, async () => { aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Fire Bolt'), slotLevel: 0, targetIds: ['z1'] }); await sleep(1500); });
    assert.strictEqual(sparks - hpOf(f, 'z1'), 6 + 6 + 4, 'a spell attack roll that hits adds it too (2d10 at 5th level, 6 each)');
    const str = await withDice(0.5, () => rollSkillCheck(SLUG, 'z1', 'Athletics', 10));
    const dex = await withDice(0.5, () => rollSkillCheck(SLUG, 'z1', 'Acrobatics', 10));
    assert.strictEqual(str.breakdown!.mode, 'disadvantage', 'a Strength check');
    assert.notStrictEqual(dex.breakdown!.mode, 'disadvantage', 'a Dexterity check is untouched');
    const free = await withDice(0.5, () => rollSkillCheck(SLUG, 'z2', 'Athletics', 10));
    assert.notStrictEqual(free.breakdown!.mode, 'disadvantage', 'so is another creature');
    await resetSlots(); f.teardown();
  });


  check('Hex: the curse moves to a new creature (a Bonus Action, no slot) only once its target is at 0 Hit Points; it ends with the concentration and lasts longer from a higher slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }); startRound(f);
    await cast('Hex', ['z1'], { chosenAbility: 'str' });
    f.aria.refillResources();
    await cast('Hex', ['z2'], { chosenAbility: 'dex' });
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z2', 'abilityCheckMode').length, 0, 'z1 is still on its feet: the curse stays');
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'and nothing was spent');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await applyDamageToCreature(SLUG, 'z1', 100, { sourceId: idOf('Aria') }); await sleep(300);
    assert.ok(f.z.z1!.isDead(), 'z1 is down');
    await cast('Hex', ['z2'], { chosenAbility: 'dex' });
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z2', 'abilityCheckMode').length, 1, 'z1 dropped: the curse moves');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'abilityCheckMode').length, 0, 'and leaves z1');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'moving it is free');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'but costs the Bonus Action');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z2', 'abilityCheckMode').length, 0, 'the check penalty ends with the concentration');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy(idOf('Aria'), 'onHitBonusDamage').length, 0, 'and so does the bonus damage');
    const g = fight({ z1: { gx: 3, gy: 5 } }); f.teardown();
    const lasts = async (slot: number) => {
      await resetSlots(); g.aria.refillResources();
      const t0 = await getWorldTimeSecs(SLUG);
      await castAt('Hex', ['z1'], slot, { chosenAbility: 'str' });
      const link = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.find(x => x.name === 'Concentrating')?.concentration;
      await breakConcentration(SLUG, idOf('Aria'));
      return link!.expiresAtSecs! - t0;
    };
    assert.strictEqual(await lasts(1), 3600, 'a 1st-level slot: 1 hour');
    assert.strictEqual(await lasts(2), 4 * 3600, 'a 2nd-level slot: 4 hours');
    assert.strictEqual(await lasts(3), 8 * 3600, 'a 3rd-level slot: 8 hours');
    await resetSlots(); g.teardown();
  });


  check('Silvery Barbs: an enemy hit is offered a reroll; the lower die stands (a 15 rerolled to a 1 misses); the pick chooses who gets Advantage on their next d20 test, and the slot and Reaction are spent', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }, true); startRound(f);
    registerBarbs();
    const ans = answerReaction(`Silvery Barbs>${idOf('Bex')}`);
    await withSeq([0.7, 0], () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    ans.stop();
    assert.deepStrictEqual(ans.offers[0]!.options.map(o => o.key).sort(), [`Silvery Barbs>${idOf('Aria')}`, `Silvery Barbs>${idOf('Bex')}`].sort(), 'one option per creature that could be empowered');
    assert.strictEqual(swings.at(-1)!.hit, false, 'rerolled 1, the lower, which misses');
    assert.strictEqual(f.aria.reactionsRemaining, 0, 'the Reaction is spent');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'and a 1st-level slot');
    assert.deepStrictEqual([barbsOwed(idOf('Aria')), barbsOwed(idOf('Bex'))], [0, 1], 'Advantage goes to Bex, whom she picked');
    const first = await withDice(0.5, () => rollSavingThrow(SLUG, idOf('Bex'), 'dex', 10));
    assert.strictEqual(first.breakdown!.mode, 'advantage', 'on her next d20 test');
    const second = await withDice(0.5, () => rollSavingThrow(SLUG, idOf('Bex'), 'dex', 10));
    assert.notStrictEqual(second.breakdown!.mode, 'advantage', 'and only that one');
    await resetSlots(); f.teardown();
  });

  check('Silvery Barbs and Shield on the same hit are one offer, and the pick settles it', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    const ans = answerReaction('Shield');
    await withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d4' }); await sleep(1500); }); // 11 vs AC 10: Shield saves it
    ans.stop();
    assert.strictEqual(ans.offers.length, 1, 'one sidebar, not one per reaction');
    assert.deepStrictEqual([...new Set(ans.offers[0]!.options.map(o => o.spellName))].sort(), ['Shield', 'Silvery Barbs']);
    assert.strictEqual(f.aria.currentHp, 40, 'Shield turned it into a miss');
    assert.deepStrictEqual([barbsOwed(idOf('Aria')), barbsOwed(idOf('Bex'))], [0, 0], 'Barbs was not cast');
    await resetSlots(); f.teardown();
  });

  check('Silvery Barbs: a reroll that comes up higher changes nothing; declining spends nothing; an ability check also uses up the Advantage', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    let ans = answerReaction(`Silvery Barbs>${idOf('Aria')}`);
    await withSeq([0.2, 0.9], () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    ans.stop();
    assert.strictEqual(swings.at(-1)!.d20, 5, 'the first die (5) is the lower, so it stands');
    assert.strictEqual(barbsOwed(idOf('Aria')), 1, 'the Advantage is hers');
    const check1 = await withDice(0.5, () => rollSkillCheck(SLUG, idOf('Aria'), 'Arcana', 10));
    assert.strictEqual(check1.breakdown!.mode, 'advantage', 'on her next ability check');
    assert.strictEqual(barbsOwed(idOf('Aria')), 0, 'which spends it');
    await resetSlots(); f.aria.refillResources();
    ans = answerReaction('decline');
    const slots0 = await slotsUsed();
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    ans.stop();
    assert.deepStrictEqual(await slotsUsed(), slots0, 'declined: nothing spent');
    assert.strictEqual(f.aria.reactionsRemaining, 1);
    await resetSlots(); f.teardown();
  });


  check('Silvery Barbs: an enemy\'s made save against your spell can be rerolled — a 19 rerolled to a 1 fails and Tasha\'s Hideous Laughter lands', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    const ans = answerReaction(`Silvery Barbs>${idOf('Aria')}`);
    await withSeq([0.9, 0], () => cast("Tasha's Hideous Laughter", ['z1']));
    ans.stop();
    assert.ok(ans.offers.length === 1, 'offered once');
    assert.ok(conditionsOf(f, 'z1').includes('Prone'), 'the made save became a failed one');
    assert.deepStrictEqual(await slotsUsed(), [2, 0, 0], 'two 1st-level slots: the laugh and the reaction');
    await resetSlots(); f.teardown();
  });


  check('Silvery Barbs: not offered for a creature on your own side, out of range (60 ft), with no Reaction or no slot left, or against a save the creature could not fail', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, a1: { gx: 4, gy: 6 }, z2: { gx: 13, gy: 0 } }, false, {}, { allies: ['a1'], types: { z1: 'Undead' } }); startRound(f);
    registerBarbs();
    const ans = answerReaction(`Silvery Barbs>${idOf('Aria')}`);
    const asked = () => ans.offers.length;
    await withDice(0.5, () => creatureAttack(f, 'a1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(asked(), 0, 'an ally hitting is what you want');
    dungeon.positions!.Aria = { gx: 0, gy: 5 };
    await withDice(0.5, () => resolveCreatureAttack(SLUG, f.z.z2!, f.z.z2!.creature!, { name: 'Slam', bonus: 20, damage: '1d4' } as never, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.strictEqual(asked(), 0, 'more than 60 ft away');
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    f.aria.reactionsRemaining = 0;
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(asked(), 0, 'no Reaction left');
    f.aria.reactionsRemaining = 1;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spellSlotsUsed: [4, 3, 2] }));
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(asked(), 0, 'no slot left');
    await resetSlots();
    await withDice(0.999, () => cast('Sleep', ['z1'], { originGx: 4, originGy: 5 }));
    assert.strictEqual(asked(), 0, 'an Undead\'s automatic success is not a roll to reroll (its natural 20 succeeds either way)');
    ans.stop();
    await resetSlots(); f.teardown();
  });


  check("Bless and Bane also ride Opportunity Attacks — a blessed player's swing and a baned creature's", async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Bless', [idOf('Aria')], 1);
    f.aria.refillResources();
    const ans = answerReaction('Attack of Opportunity');
    await withDice(0.5, async () => { await checkMovementTriggers(SLUG, 'z1', 3, 5, 9, 5); });
    await sleep(300);
    assert.ok(swings.at(-1)!.attackerName === 'Aria' && swings.at(-1)!.breakdown.modifiers.some(m => m.label.includes('Bless') && m.value > 0), `her Opportunity Attack carries the Bless die: ${JSON.stringify(swings.at(-1)?.breakdown.modifiers)}`);
    ans.stop();
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    dungeon.positions!.z1 = { gx: 3, gy: 5 };
    await withDice(0, () => cast('Bane', ['z1']));
    await withDice(0.5, async () => { await checkMovementTriggers(SLUG, idOf('Aria'), 2, 5, 8, 5); });
    await sleep(300);
    assert.ok(swings.at(-1)!.attackerName === 'z1' && swings.at(-1)!.breakdown.modifiers.some(m => m.label.includes('Bane') && m.value < 0), `its Opportunity Attack carries the Bane die: ${JSON.stringify(swings.at(-1)?.breakdown.modifiers)}`);
    await resetSlots(); f.teardown();
  });


  check('Silvery Barbs is cast as a reaction only — by hand it does nothing and spends nothing', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await cast('Silvery Barbs', [idOf('Aria')]);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.strictEqual(f.aria.reactionsRemaining, 1);
    assert.strictEqual(barbsOwed(idOf('Aria')), 0, 'and grants no Advantage');
    await resetSlots(); f.teardown();
  });

});
