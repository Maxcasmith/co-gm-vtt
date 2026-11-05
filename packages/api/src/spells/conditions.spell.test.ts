import assert from 'node:assert';
import { describe, beforeAll, afterAll } from 'vitest';
import { applyCondition, clearCondition } from '@/combat/runtime/statusEffects.ts';
import { rollInitiative } from '@/combat/dice.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { livingOpposing } from '@/combat/ai/planEvaluator.ts';
import { canSeeSubject } from '@/combat/runtime/invisibility.ts';
import { SLUG, attackAt, dungeon, bootFixture, cast, check, creatureHit, fight, idOf, invisibleEvents, plainSwing, resetSlots, setLevel, shutdownFixture, sleep, swings, withDice, blocked, castAt, conditionsOf, hpOf, slotsUsed, startRound, turnOf } from '@/spells/fixture.ts';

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
    await applyCondition(SLUG, 'z1', 'Invisible', undefined);
    await sleep(300);
    assert.deepStrictEqual(invisibleEvents.at(-1), { targetId: 'z1', targetName: 'z1', active: true });
    await applyCondition(SLUG, idOf('Aria'), 'Invisible', undefined);
    await sleep(300);
    assert.deepStrictEqual(invisibleEvents.at(-1), { targetId: idOf('Aria'), targetName: 'Aria', active: true }, 'you too: the client draws your own token faint');
    const seen = invisibleEvents.length;
    await applyCondition(SLUG, 'z1', 'Blinded', undefined);
    await sleep(300);
    assert.strictEqual(invisibleEvents.length, seen, 'another condition says nothing');
    await clearCondition(SLUG, 'z1', 'Invisible');
    await clearCondition(SLUG, idOf('Aria'), 'Invisible');
    await sleep(300);
    assert.deepStrictEqual(invisibleEvents.slice(-2).map(e => [e.targetName, e.active]), [['z1', false], ['Aria', false]]);
    f.teardown();
  });

  check('Invisible: your attacks have Advantage and attacks against you Disadvantage; both Invisible cancel; clearing it ends both', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await applyCondition(SLUG, idOf('Aria'), 'Invisible', undefined);
    await withDice(0.5, () => plainSwing('z1'));
    assert.deepStrictEqual(swings.at(-1)!.breakdown.modeSources, [{ label: 'Invisible', sign: 1 }], 'you swing with Advantage');
    await creatureHit(f, 'z1', 'disadvantage');
    assert.deepStrictEqual(swings.at(-1)!.breakdown.modeSources, [{ label: 'Target Invisible', sign: -1 }], 'it swings at you with Disadvantage');
    await applyCondition(SLUG, 'z1', 'Invisible', undefined);
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'normal', 'both unseen: Advantage and Disadvantage cancel');
    await clearCondition(SLUG, idOf('Aria'), 'Invisible');
    await clearCondition(SLUG, 'z1', 'Invisible');
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1'));
    assert.deepStrictEqual(swings.at(-1)!.breakdown.modeSources, [], 'visible again: nothing');
    f.teardown();
  });

  check('Invisible: an unseen creature attacking has Advantage, and an unseen target is attacked with Disadvantage — a creature as well as a player', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Invisible', undefined);
    await creatureHit(f, 'z1', 'advantage');
    await withDice(0.5, () => plainSwing('z1'));
    assert.deepStrictEqual(swings.at(-1)!.breakdown.modeSources, [{ label: 'Target Invisible', sign: -1 }], 'you swing at it with Disadvantage');
    await clearCondition(SLUG, 'z1', 'Invisible');
    f.teardown();
  });

  check('Invisible: a creature outlined by Faerie Fire can\'t benefit from it — attackers see it, so only the outline\'s Advantage is left', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await applyCondition(SLUG, 'z1', 'Invisible', undefined);
    await withDice(0, () => cast('Faerie Fire', ['z1'], { originGx: 3, originGy: 5, aimGx: 4, aimGy: 5 })); // a failed Dex save
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1'));
    assert.deepStrictEqual(swings.at(-1)!.breakdown.modeSources, [{ label: 'Faerie Fire', sign: 1 }], 'Advantage from the outline, no Disadvantage from Invisible');
    await clearCondition(SLUG, 'z1', 'Invisible');
    await resetSlots(); f.teardown();
  });

  check('Invisible: you roll Initiative with Advantage', async () => {
    assert.strictEqual(rollInitiative({ conditions: [{ name: 'Invisible' }] }, []).mode, 'advantage');
    assert.strictEqual(rollInitiative({ conditions: [] }, []).mode, 'normal');
  });

  check('Invisible: an area spell still hits it (no sight is needed to catch a creature in a cube), and a spell that needs "a creature you can see" refuses it', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await applyCondition(SLUG, 'z1', 'Invisible', undefined);
    await withDice(0, () => castAt('Thunderwave', ['z1'], 1, { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.ok(hpOf(f, 'z1') < 100, 'the area hurt it');
    await resetSlots(); f.aria.refillResources(); blocked.length = 0;
    await castAt('Hex', ['z1'], 1);
    assert.ok(blocked.some(b => b.includes("can't see z1")), 'refused: the caster cannot see it');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'nothing spent');
    await resetSlots(); f.aria.refillResources(); blocked.length = 0;
    await cast('Create Bonfire', ['z1'], { originGx: 4, originGy: 5 }); // "a point you can see": the point is what is aimed at
    assert.strictEqual(blocked.length, 0, 'an area spell is aimed at a point, so an unseen creature in it is no obstacle');
    f.aria.refillResources(); blocked.length = 0;
    await withDice(0.5, () => attackAt('Inflict Wounds', ['z1'], 1));
    assert.ok(!blocked.some(b => b.includes("can't see")), 'a Touch spell that never says "you can see" is not refused (you can feel your way to it)');
    await resetSlots(); f.aria.refillResources();
    await clearCondition(SLUG, 'z1', 'Invisible');
    await castAt('Hex', ['z1'], 1);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'visible again: it casts');
    await resetSlots(); f.teardown();
  });

  check('Invisible: a creature with Truesight or Blindsight in reach sees it (no Disadvantage against it); out of reach, or with a Darkvision-only sense, it does not', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await applyCondition(SLUG, idOf('Aria'), 'Invisible', undefined);
    await creatureHit(f, 'z1', 'disadvantage');
    f.z.z1!.creature!.senses = [{ kind: 'truesight', rangeFt: 30 }];
    await creatureHit(f, 'z1', 'normal');
    assert.ok(canSeeSubject(SLUG, 'z1', idOf('Aria')), 'seen at 5 ft');
    dungeon.positions!.z1 = { gx: 12, gy: 5 }; // 50 ft
    assert.ok(!canSeeSubject(SLUG, 'z1', idOf('Aria')), 'not at 50 ft');
    dungeon.positions!.z1 = { gx: 3, gy: 5 };
    f.z.z1!.creature!.senses = [{ kind: 'darkvision', rangeFt: 60 }];
    assert.ok(!canSeeSubject(SLUG, 'z1', idOf('Aria')), 'darkvision is not it');
    f.z.z1!.creature!.senses = [];
    await clearCondition(SLUG, idOf('Aria'), 'Invisible');
    f.teardown();
  });

  check('Invisible: the AI does not pick an unseen target, and an unseen mover or a Blinded reactor provokes no Opportunity Attack', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    const ctx = { cid: SLUG, actor: f.z.z1!, positions: dungeon.positions as never, allParticipants: [f.aria, f.z.z1!], round: 1 };
    assert.deepStrictEqual(livingOpposing(ctx as never).map(p => p.name), ['Aria'], 'seen: a target');
    await applyCondition(SLUG, idOf('Aria'), 'Invisible', undefined);
    assert.deepStrictEqual(livingOpposing(ctx as never), [], 'unseen: not one');
    await checkMovementTriggers(SLUG, idOf('Aria'), 2, 5, 2, 8);
    await sleep(600);
    assert.ok(f.z.z1!.hasResource('reaction'), 'no Opportunity Attack against what it cannot see');
    await clearCondition(SLUG, idOf('Aria'), 'Invisible');
    await applyCondition(SLUG, 'z1', 'Blinded', undefined);
    await checkMovementTriggers(SLUG, idOf('Aria'), 2, 5, 2, 8);
    await sleep(600);
    assert.ok(f.z.z1!.hasResource('reaction'), 'a Blinded reactor sees nothing either');
    await clearCondition(SLUG, 'z1', 'Blinded');
    await checkMovementTriggers(SLUG, idOf('Aria'), 2, 5, 2, 8);
    await sleep(600);
    assert.ok(!f.z.z1!.hasResource('reaction'), 'visible and sighted: it does swing');
    f.teardown();
  });
});
