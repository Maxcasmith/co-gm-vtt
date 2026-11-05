import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { aiCastRoute, castsOnSelf } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { registerFight, getStateEngine, stateEngines, fightsIn } from '@/state.ts';
import { applyElevationChange } from '@/combat/runtime/movement.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { advanceClock } from '@/effects.ts';
import { SLUG, answerReaction, aria, blocked, bootFixture, cast, castAt, castAttack, check, clearWall, concentrationOf, dungeon, endTurn, entityOf, fight, granted, hpOf, idOf, loose, prop, replyToOffers, resetSlots, shutdownFixture, sleep, slotsUsed, speedOf, spellOf, spent, startRound, swingAt, swings, sword, withDice, withSeq, withWall } from '@/spells/fixture.ts';

describe('Level 1 transmutation', () => {
  beforeAll(async () => {
    await bootFixture('level1-transmutation');
  });
  afterAll(shutdownFixture);
  check('Divine Favor: a Bonus Action, no concentration; +1d4 Radiant on a weapon hit — and not on a spell\'s damage', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Divine Favor', [idOf('Aria')], 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    assert.strictEqual(await concentrationOf(), undefined, '1 minute, not Concentration');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'onHitBonusDamage'));
    const before = hpOf(f, 'z1');
    await withDice(0.5, () => castAttack('Fire Bolt', ['z1']));
    assert.strictEqual(before - hpOf(f, 'z1'), 12, 'Fire Bolt 2d10 (dice 6 each) — no Radiant rider: it is not a weapon attack');
    f.aria.refillResources();
    const hit = await withDice(0.5, async () => { await swingAt('z1'); return swings.at(-1)!; });
    assert.strictEqual(hit.bonusDamage, 3, 'the sword hit carries 1d4 (3)');
    assert.strictEqual(hit.bonusDamageType, 'Radiant');
    // An Opportunity Attack is a weapon attack too: longsword 1d8 (5) + the 1d4 (3).
    f.aria.refillResources();
    const ans = answerReaction('Attack of Opportunity');
    const hp = hpOf(f, 'z1');
    await withDice(0.5, async () => { await checkMovementTriggers(SLUG, 'z1', 3, 5, 9, 5); });
    await sleep(300);
    ans.stop();
    assert.strictEqual(hp - hpOf(f, 'z1'), 5 + 3, 'her Opportunity Attack carries the Radiant die');
    await resetSlots(); f.teardown();
  });


  check('Zephyr Strike: Concentration; one weapon attack with Advantage and +1d8 Force, then both are spent — a spell attack uses neither', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Zephyr Strike', [idOf('Aria')], 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    assert.strictEqual((await concentrationOf()) !== undefined, true, 'Concentration');
    await withDice(0.5, () => castAttack('Fire Bolt', ['z1']));
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'grantAdvantageSelfWeapon'), 'a spell attack does not spend the Advantage');
    f.aria.refillResources(); startRound(f, 2);
    granted.length = 0;
    const hit = await withDice(0.5, async () => { await swingAt('z1'); return swings.at(-1)!; });
    await sleep(300);
    assert.strictEqual(hit.breakdown.mode, 'advantage');
    assert.strictEqual(hit.bonusDamage, 5, '1d8 (5) Force');
    assert.deepStrictEqual(granted, [30], '+30 ft this turn');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'grantAdvantageSelfWeapon'), 'the Advantage is spent');
    f.aria.refillResources();
    const again = await withDice(0.5, async () => { await swingAt('z1'); return swings.at(-1)!; });
    assert.ok(!again.bonusDamage, 'the extra damage was one use');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
  });


  check('Zephyr Strike: a miss still spends the extra damage with the Advantage ("that attack deals an extra 1d8 on a hit")', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Zephyr Strike', [idOf('Aria')], 1);
    await withDice(0, () => swingAt('z1')); // d20 = 1 on both dice: a miss
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'grantAdvantageSelfWeapon'), 'Advantage spent');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'onHitBonusDamage'), 'the bonus damage went with it');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
  });


  check('Zephyr Strike: your movement does not provoke Opportunity Attacks while it lasts', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Zephyr Strike', [idOf('Aria')], 1);
    await checkMovementTriggers(SLUG, idOf('Aria'), 2, 5, 2, 8);
    await sleep(600);
    assert.ok(f.z.z1!.hasResource('reaction'), 'z1 kept its Reaction: no Opportunity Attack');
    await breakConcentration(SLUG, idOf('Aria'));
    await resetSlots();
    await checkMovementTriggers(SLUG, idOf('Aria'), 2, 5, 2, 8);
    await sleep(600);
    assert.ok(!f.z.z1!.hasResource('reaction'), 'without the spell it does get one');
    f.teardown();
  });


  check('Expeditious Retreat: casting it is a Dash now (Speed granted) as a Bonus Action; Concentration; the Dash-as-Bonus-Action button is unlocked', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    granted.length = 0;
    await castAt('Expeditious Retreat', [idOf('Aria')], 1);
    await sleep(300);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the Dash is part of the cast: no Action spent');
    assert.deepStrictEqual(granted, [30], 'the Dash movement arrived with the cast');
    assert.ok((await concentrationOf()) !== undefined);
    const { turnPayload } = await import('@/combat/runtime/lifecycle.ts');
    assert.deepStrictEqual(turnPayload(SLUG, f.aria).buffs, ['dash-bonus']);
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
  });


  check('Longstrider: Touch — the creature touched gets +10 ft and the caster does not; a far target is refused; one target per slot level (1 at 1st, 3 at 3rd); no Concentration', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 }, a1: { gx: 3, gy: 6 } }, true, {}, { allies: ['a1'] }); startRound(f);
    dungeon.positions!.Bex = { gx: 2, gy: 6 };
    await castAt('Longstrider', [idOf('Bex')], 1);
    assert.strictEqual(await speedOf(idOf('Bex')), 40, 'Bex: 30 + 10');
    assert.strictEqual(await speedOf(idOf('Aria')), 30, 'the caster is untouched');
    assert.strictEqual(await concentrationOf(), undefined);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 8, gy: 5 }, a1: { gx: 3, gy: 6 } }, true, {}, { allies: ['a1'] }); startRound(g);
    await castAt('Longstrider', [idOf('Aria'), idOf('Bex'), 'a1'], 1);
    assert.deepStrictEqual([await speedOf(idOf('Aria')), await speedOf(idOf('Bex')), await speedOf('a1')], [40, 30, 30], 'a 1st-level slot: one creature');
    await resetSlots(); g.aria.refillResources(); stateEngines.delete(SLUG);
    registerFight(SLUG, g.enc);
    await castAt('Longstrider', [idOf('Aria'), idOf('Bex'), 'a1'], 3);
    assert.deepStrictEqual([await speedOf(idOf('Aria')), await speedOf(idOf('Bex')), await speedOf('a1')], [40, 40, 40], 'a 3rd-level slot: three');
    await resetSlots(); g.teardown();
  });


  check('Longstrider: it lasts an hour of world time, not 10 rounds', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await castAt('Longstrider', [idOf('Aria')], 1);
    assert.strictEqual(await speedOf(idOf('Aria')), 40);
    await advanceClock(SLUG, 3500);
    assert.strictEqual(await speedOf(idOf('Aria')), 40, 'still there at 58 minutes');
    await advanceClock(SLUG, 200);
    assert.strictEqual(await speedOf(idOf('Aria')), 30, 'gone after the hour');
    await resetSlots(); f.teardown();
  });


  check('Jump: Touch, a Bonus Action; the touched creature gets the Jump button, the caster does not; one extra creature per slot level', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }, true); startRound(f);
    dungeon.positions!.Bex = { gx: 2, gy: 6 };
    const { turnPayload } = await import('@/combat/runtime/lifecycle.ts');
    await castAt('Jump', [idOf('Bex')], 1);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    assert.deepStrictEqual(turnPayload(SLUG, f.bex!).buffs, ['jump']);
    assert.strictEqual(turnPayload(SLUG, f.aria).buffs, undefined, 'the caster did not touch themselves');
    assert.strictEqual(await concentrationOf(), undefined, 'no Concentration');
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 8, gy: 5 } }, true); startRound(g);
    dungeon.positions!.Bex = { gx: 2, gy: 6 };
    await castAt('Jump', [idOf('Aria'), idOf('Bex')], 1);
    assert.strictEqual(turnPayload(SLUG, g.bex!).buffs, undefined, 'a 1st-level slot: one creature');
    await resetSlots(); g.aria.refillResources(); stateEngines.delete(SLUG); registerFight(SLUG, g.enc);
    await castAt('Jump', [idOf('Aria'), idOf('Bex')], 2);
    assert.deepStrictEqual([turnPayload(SLUG, g.aria).buffs, turnPayload(SLUG, g.bex!).buffs], [['jump'], ['jump']], 'a 2nd-level slot: two');
    await resetSlots(); g.teardown();
  });


  check('Jump: the server grants its 30 ft once on each turn — a second use is refused until the next turn, and with no spell on you there is nothing to use', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    const use = async () => { aria.emit('combat:unlock:use', { actorId: idOf('Aria'), action: 'jump' }); await sleep(500); };
    blocked.length = 0; granted.length = 0;
    await use();
    assert.deepStrictEqual([granted, blocked.length], [[], 1], 'no Jump on you: refused');
    await castAt('Jump', [idOf('Aria')], 2); // the second creature is the caster
    f.aria.refillResources(); blocked.length = 0; granted.length = 0;
    await use();
    assert.deepStrictEqual(granted, [30], 'the first use grants 30 ft');
    assert.ok(f.aria.activeEffects.includes('Used jump'), 'and marks the turn');
    await use();
    assert.deepStrictEqual(granted, [30], 'a second use grants nothing');
    assert.ok(blocked.some(b => b.includes('once on each of your turns')), 'and says why');
    f.aria.refillResources(); // a new turn
    await use();
    assert.deepStrictEqual(granted, [30, 30], 'the next turn it works again');
    await resetSlots(); f.teardown();
  });



  check('Feather Fall: a 30 ft fall offers it as a Reaction; cast, the landing hurts nobody and the spell ends for the one who landed; declined, 3d6 Bludgeoning', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await applyElevationChange(SLUG, idOf('Aria'), 30);
    let r = replyToOffers(null);
    await withDice(0.5, () => applyElevationChange(SLUG, idOf('Aria'), 0));
    r.stop();
    assert.deepStrictEqual(r.offers.map(o => o.options.map(x => `${x.kind}:${x.spellName}`)), [['fall:Feather Fall']], 'offered once');
    assert.strictEqual(f.aria.currentHp, 40 - 12, 'declined: 3d6 (4 each)');
    assert.ok(!spent(f.aria), 'declining spends nothing');
    f.aria.currentHp = 40; await resetSlots();
    await applyElevationChange(SLUG, idOf('Aria'), 30);
    r = replyToOffers('Feather Fall');
    await withDice(0.5, () => applyElevationChange(SLUG, idOf('Aria'), 0));
    r.stop();
    assert.strictEqual(f.aria.currentHp, 40, 'no damage from the fall');
    assert.ok(spent(f.aria), 'a Reaction');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'damageResistance'), 'it ends for the creature that landed');
    await resetSlots(); f.teardown();
  });


  check('Feather Fall: you can protect an ally within 60 ft — and not one beyond it', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    dungeon.positions!.Bex = { gx: 3, gy: 6 };
    await applyElevationChange(SLUG, idOf('Bex'), 30);
    let r = replyToOffers('Feather Fall');
    await withDice(0.5, () => applyElevationChange(SLUG, idOf('Bex'), 0));
    r.stop();
    assert.strictEqual(f.bex!.currentHp, 40, 'Bex lands softly');
    assert.ok(spent(f.aria), 'Aria spent her Reaction');
    await resetSlots(); f.aria.refillResources();
    dungeon.positions!.Aria = { gx: 0, gy: 0 }; dungeon.positions!.Bex = { gx: 13, gy: 9 };
    await applyElevationChange(SLUG, idOf('Bex'), 30);
    r = replyToOffers('Feather Fall');
    await withDice(0.5, () => applyElevationChange(SLUG, idOf('Bex'), 0));
    r.stop();
    assert.strictEqual(r.offers.length, 0, '65 ft away: no offer');
    assert.strictEqual(f.bex!.currentHp, 40 - 12);
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, currentHp: 40 })); await resetSlots(); f.teardown();
  });


  check('Feather Fall: cast by hand it does nothing and costs nothing (it answers a fall)', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await cast('Feather Fall', [idOf('Aria')]);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.ok(!spent(f.aria));
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'damageResistance'));
    await resetSlots(); f.teardown();
  });



  check('Magnify Gravity: a failed Con save takes 2d8 Force and has its Speed halved until the end of its next turn; a pass takes half and is not slowed; each slot level adds 1d8', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Magnify Gravity', ['z1', 'z2'], 1, { originGx: 6, originGy: 5 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [98, 98], '2d8 (dice 1) to each creature in the sphere');
    assert.strictEqual(await speedOf('z1'), 15, 'Speed halved');
    await endTurn('z1');
    assert.strictEqual(await speedOf('z1'), 30, 'back to normal when its turn ends');
    await resetSlots(); f.teardown();
    const g = fight({ z1: { gx: 6, gy: 5 } }); startRound(g);
    await withDice(0.999, () => castAt('Magnify Gravity', ['z1'], 2, { originGx: 6, originGy: 5 }));
    assert.strictEqual(hpOf(g, 'z1'), 100 - 12, 'a pass: half of 3d8 at 8 each (24)');
    assert.strictEqual(await speedOf('z1'), 30, 'and no slowing');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await resetSlots(); g.teardown();
  });


  check('Magnify Gravity: "until the end of its NEXT turn" — caught in it on your own turn, you stay slowed through the rest of that turn and the next one', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f, 2);
    await withDice(0, () => castAt('Magnify Gravity', [idOf('Aria')], 1, { originGx: 2, originGy: 5 })); // she stands in her own sphere
    assert.strictEqual(await speedOf(idOf('Aria')), 15);
    await endTurn(idOf('Aria'), 2, true);
    assert.strictEqual(await speedOf(idOf('Aria')), 15, 'this turn ending is not "its next turn"');
    await endTurn(idOf('Aria'), 3, true);
    assert.strictEqual(await speedOf(idOf('Aria')), 30, 'gone once the next one ends');
    await resetSlots(); f.teardown();
  });



  check('Create or Destroy Water: Rain puts out a burning crate and creature in the cube (30 ft, +5 per level); Destroy fog clears fog and only fog; the container modes change nothing on the map', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } }); startRound(f);
    dungeon.entities = [{ id: 'crate8', type: 'object', name: 'Pine Crate', x: 5, y: 5, discovered: true, width: 1, height: 1, burning: true } as never, { id: 'crate9', type: 'object', name: 'Pine Crate', x: 9, y: 5, discovered: true, width: 1, height: 1, burning: true } as never];
    await applyCondition(SLUG, 'z1', 'Burning', undefined);
    await cast('Create or Destroy Water', [], { originGx: 5, originGy: 5, chosenMode: 'Create water' });
    assert.ok(dungeon.entities.find(e => e.id === 'crate8')!.burning, 'filling a container does not douse the fire');
    f.aria.refillResources(); await resetSlots();
    await cast('Create or Destroy Water', [], { originGx: 5, originGy: 5, chosenMode: 'Rain' });
    assert.ok(!dungeon.entities.find(e => e.id === 'crate8')!.burning, 'the crate in the cube is out');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'recurringDamage').length, 0, 'so is the creature');
    assert.ok(dungeon.entities.find(e => e.id === 'crate9')!.burning, 'a crate 20 ft from the centre is outside a 30 ft cube');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await resetSlots(); f.aria.refillResources();
    await castAt('Create or Destroy Water', [], 3, { originGx: 5, originGy: 5, chosenMode: 'Rain' });
    assert.ok(!dungeon.entities.find(e => e.id === 'crate9')!.burning, 'a 3rd-level slot makes it a 40 ft cube: reaches it');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    dungeon.entities = []; await resetSlots(); f.teardown();
  });


  check('Create or Destroy Water: Destroy fog clears Fog Cloud in the cube, leaves Difficult Terrain (Entangle) alone; Rain leaves fog alone', async () => {
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Fog Cloud', [], 1, { originGx: 5.5, originGy: 5.5 });
    f.aria.refillResources();
    await cast('Mold Earth', [], { originGx: 5.5, originGy: 5.5, chosenMode: 'Difficult terrain' });
    f.aria.refillResources();
    const fog = () => (dungeon.hazardCells ?? []).filter(h => h.obscures).length;
    const ground = () => (dungeon.hazardCells ?? []).filter(h => h.multiplier).length;
    assert.ok(fog() > 0 && ground() > 0, 'both are down');
    const groundBefore = ground();
    await cast('Create or Destroy Water', [], { originGx: 5.5, originGy: 5.5, chosenMode: 'Rain' });
    assert.ok(fog() > 0, 'rain does not clear fog');
    f.aria.refillResources();
    await cast('Create or Destroy Water', [], { originGx: 5.5, originGy: 5.5, chosenMode: 'Destroy fog' });
    const centre = (h: { gx: number; gy: number }) => Math.abs(h.gx - 5) <= 3 && Math.abs(h.gy - 5) <= 3;
    assert.ok(fog() > 0 && !(dungeon.hazardCells ?? []).some(h => h.obscures && centre(h)), 'the fog inside the 30 ft cube is gone; the sphere\'s edge beyond it stays');
    assert.strictEqual(ground(), groundBefore, 'the rough ground is not');
    await breakConcentration(SLUG, idOf('Aria')); dungeon.hazardCells = []; await resetSlots(); f.teardown();
  });



  check('Purify Food and Drink: one click on yourself, announced, spends the Action and a slot (a ritual needs 10 minutes and no slot, which nothing models yet)', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    const lines: string[] = [];
    const grab = (m: { text?: string }) => { if (m.text) lines.push(m.text); };
    aria.on('chat:message', grab);
    assert.ok(castsOnSelf(spellOf('Purify Food and Drink')), 'the client sends it on the caster, no target to pick');
    await cast('Purify Food and Drink', [idOf('Aria')]);
    aria.off('chat:message', grab);
    assert.ok(lines.some(l => l.includes('Purify Food and Drink')), `announced: ${JSON.stringify(lines)}`);
    assert.strictEqual(f.aria.actionsRemaining, 0);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await resetSlots(); f.teardown();
  });



  check('Longstrider: cast outside a fight (an hour-long buff for the road) it lands on the creatures touched and is still there when a fight starts', async () => {
    assert.strictEqual(fightsIn(SLUG).length, 0, 'no fight running');
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Longstrider'), slotLevel: 1, targetIds: [idOf('Bex'), idOf('Aria')] });
    await sleep(1200);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'the slot is spent');
    assert.strictEqual(await speedOf(idOf('Bex')), 40, 'Bex, the first target');
    assert.strictEqual(await speedOf(idOf('Aria')), 30, 'a 1st-level slot buys one creature');
    await advanceClock(SLUG, 3700);
    assert.strictEqual(await speedOf(idOf('Bex')), 30, 'and it runs out after an hour of world time');
    await resetSlots();
  });



  check('Catapult: the object flies at the creature, which saves (Dex); on a failure both take 3d8 Bludgeoning and the object lands beside it', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 10, gy: 5 } }); startRound(f);
    dungeon.entities = [loose('jar1', 'Clay Jar', 4, 5)];
    await withDice(0, () => castAt('Catapult', ['jar1', 'z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3, '3d8 at 1 each, no half on a save: a failed one takes it all');
    assert.strictEqual(hpOf(f, 'z2'), 100, '"the object strikes the target and stops moving": the creature behind is never reached');
    assert.deepStrictEqual([entityOf('jar1')?.x, entityOf('jar1')?.y], [7, 5], 'stopped on the cell before the creature');
    assert.strictEqual(entityOf('jar1')!.hp, 10 - 3, 'the jar took the same 3d8 (a Small prop has 10 HP)');
    assert.strictEqual(f.aria.actionsRemaining, 0);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    dungeon.entities = []; await resetSlots(); f.teardown();
  });


  check('Catapult: a creature that saves is passed over — the object keeps flying and strikes the next one that fails; one that saves takes nothing', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 9, gy: 5 } }); startRound(f);
    dungeon.entities = [loose('jar2', 'Clay Jar', 4, 5)];
    // z1's save (d20 20), its damage dice (rolled either way), then z2's save (d20 1) and damage dice.
    await withSeq([0.999, 0.5, 0.5, 0.5, 0, 0, 0, 0], () => castAt('Catapult', ['jar2', 'z2'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'z1 saved: untouched');
    assert.ok(hpOf(f, 'z2') < 100, 'z2 failed and was struck');
    assert.deepStrictEqual([entityOf('jar2')?.x, entityOf('jar2')?.y], [8, 5], 'it stopped beside z2, having passed z1');
    dungeon.entities = []; await resetSlots(); f.teardown();
  });


  check('Catapult: with nobody to strike, it flies up to 90 ft or into the wall — and the wall counts as something struck', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    dungeon.entities = [loose('jar3', 'Clay Jar', 4, 5)];
    await withSeq([0.999, 0, 0, 0, 0, 0, 0], () => castAt('Catapult', ['jar3', 'z1'], 1)); // z1 saves (d20 20); its unused damage dice; then the wall's 3d8 at 1 each
    assert.strictEqual(hpOf(f, 'z1'), 100, 'z1 saved');
    assert.strictEqual(entityOf('jar3')?.x, 13, 'it flew on to the last open cell before the wall (the hall is 14 wide)');
    assert.strictEqual(entityOf('jar3')?.hp, 10 - 3, 'and took 3d8 hitting it');
    dungeon.entities = []; await resetSlots(); f.teardown();
  });


  check('Catapult: upcast adds 1d8 per slot level; a shut wall stops it early', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    dungeon.entities = [loose('jar4', 'Clay Jar', 4, 5)];
    await withDice(0, () => castAt('Catapult', ['jar4', 'z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4, 'a 2nd-level slot: 4d8');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await resetSlots(); f.aria.refillResources();
    dungeon.entities = [loose('jar5', 'Clay Jar', 4, 5)];
    const wall: [number, number][] = [[6, 4], [6, 5], [6, 6]];
    withWall(wall);
    const hpBefore = hpOf(f, 'z1');
    await withDice(0, () => castAt('Catapult', ['jar5', 'z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), hpBefore, 'the wall is in the way: z1 is never reached');
    assert.strictEqual(entityOf('jar5')?.x, 5, 'it stops at the cell before the wall');
    clearWall(wall); dungeon.entities = []; await resetSlots(); f.teardown();
  });


  check('Catapult: refused, and nothing spent, with no object picked, a big prop, an object out of range, or no creature to aim at; the AI never casts it', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    dungeon.entities = [loose('jar6', 'Clay Jar', 4, 5), loose('crate6', 'Pine Crate', 4, 6, { width: 2, height: 2 }), loose('jar7', 'Clay Jar', 13, 5)];
    dungeon.positions!.Aria = { gx: 0, gy: 5 }; // jar7 is then 65 ft away, past the 60 ft range
    const attempt = (ids: string[]) => withDice(0, () => castAt('Catapult', ids, 1));
    await attempt(['z1', 'z1']); await attempt(['crate6', 'z1']); await attempt(['jar7', 'z1']); await attempt(['jar6']);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'no Action');
    assert.strictEqual(hpOf(f, 'z1'), 100);
    assert.strictEqual(aiCastRoute(spellOf('Catapult')), undefined, 'the AI cannot aim it');
    dungeon.positions!.Aria = { gx: 2, gy: 5 }; dungeon.entities = []; f.teardown();
  });



  check('Zephyr Strike: an Opportunity Attack on someone else\'s turn takes neither the Advantage nor the extra damage ("on your turn") — and keeps them for your own swing', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Zephyr Strike', [idOf('Aria')], 1);
    f.aria.refillResources();
    (f.enc as unknown as { _turnIndex: number })._turnIndex = 1; // z1's turn
    const ans = answerReaction('Attack of Opportunity');
    await withDice(0.5, async () => { await checkMovementTriggers(SLUG, 'z1', 3, 5, 9, 5); });
    await sleep(300);
    ans.stop();
    const oa = swings.at(-1)!;
    assert.strictEqual(oa.attackerName, 'Aria');
    assert.strictEqual(oa.breakdown.mode, 'normal', 'no Advantage on her reaction');
    assert.ok(!oa.bonusDamage, 'and no 1d8');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'grantAdvantageSelfWeapon') && getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'onHitBonusDamage'), 'both still waiting');
    (f.enc as unknown as { _turnIndex: number })._turnIndex = 0;
    dungeon.positions!.z1 = { gx: 3, gy: 5 };
    f.aria.refillResources();
    const hit = await withDice(0.5, async () => { await swingAt('z1'); return swings.at(-1)!; });
    assert.strictEqual(hit.breakdown.mode, 'advantage');
    assert.strictEqual(hit.bonusDamage, 5);
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
  });



  check('Dash (the Action, and Expeditious Retreat\'s Dash) grants your Speed as it stands: Longstrider\'s +10 counts', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await castAt('Longstrider', [idOf('Aria')], 1);
    f.aria.refillResources(); granted.length = 0;
    aria.emit('combat:standardAction:used', { actorId: idOf('Aria'), key: 'dash' });
    await sleep(500);
    assert.deepStrictEqual(granted, [40], 'Dash adds the boosted Speed, not the printed 30');
    f.aria.refillResources(); granted.length = 0;
    await castAt('Expeditious Retreat', [idOf('Aria')], 1);
    await sleep(300);
    assert.deepStrictEqual(granted, [40], 'and so does the cast');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
  });




});
