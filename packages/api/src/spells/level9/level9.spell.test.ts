import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { advanceClock } from '@/effects.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { SLUG, bootFixture, castAt, chats, check, concentrationOf, conditionsOf, dungeon, endTurn, fight, hasCondition, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 9', () => {
  beforeAll(async () => {
    await bootFixture('level9');
    await setLevel(17);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Mass Heal: up to 700 Hit Points shared among those she picks, each to its maximum at most, and their Blinded, Deafened and Poisoned end', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }, true, {}, { allies: ['z1'] }); startRound(f);
    f.bex!.currentHp = 5; f.z.z1!.creature!.currentHp = 10;
    await applyCondition(SLUG, BEX, 'Poisoned', 'z1');
    await castAt('Mass Heal', [BEX, 'z1'], 9);
    assert.deepStrictEqual([f.bex!.currentHp, hpOf(f, 'z1')], [40, 100], 'both to full');
    assert.ok(!(await hasCondition(BEX, 'Poisoned')));
    f.teardown();
  });

  check('Imprisonment: a failed Wis save and the creature is imprisoned — gone from the fight', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 9, gy: 9 } }); startRound(f);
    await withDice(0, () => castAt('Imprisonment', ['z1'], 9, { question: 'Burial' }));
    assert.ok(!f.enc.findParticipant('z1'), 'imprisoned');
    f.teardown();
  });

  check('Prismatic Wall: a 90-ft opaque wall from the point toward her aim for 10 minutes', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Prismatic Wall', [], 9, { originGx: 6, originGy: 0, aimGx: 6, aimGy: 9 });
    assert.deepStrictEqual([0, 3, 6, 9].map(y => dungeon.cells![y]![6]), [0, 0, 0, 0], 'the wall');
    f.teardown();
    await advanceClock(SLUG, 601);
    assert.deepStrictEqual([0, 3, 6, 9].map(y => dungeon.cells![y]![6]), [1, 1, 1, 1], 'gone after 10 minutes');
  });

  check('Foresight: the willing creature touched has Advantage on its D20 Tests and attackers have Disadvantage, for 8 hours', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await castAt('Foresight', [BEX], 9);
    assert.strictEqual((await withDice(0.5, () => rollSavingThrow(SLUG, BEX, 'wis', 10))).breakdown?.mode, 'advantage');
    const engine = getStateEngine(SLUG);
    assert.ok(engine.hasHookOwnedBy(BEX, 'attackerDisadvantage'), 'attackers at Disadvantage');
    assert.ok(engine.hasHookFromSource(BEX, 'Foresight'));
    f.teardown();
  });

  check('Power Word Heal: the creature regains all its Hit Points, and Charmed, Frightened, Paralyzed, Poisoned and Stunned end', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    f.bex!.currentHp = 3;
    await applyCondition(SLUG, BEX, 'Stunned', 'z1');
    await castAt('Power Word Heal', [BEX], 9);
    assert.strictEqual(f.bex!.currentHp, 40);
    assert.ok(!(await hasCondition(BEX, 'Stunned')));
    f.teardown();
  });

  check('Power Word Kill: 100 HP or fewer and it dies; more, and it takes 12d12 Psychic', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 } }); startRound(f);
    f.z.z2!.creature!.currentHp = 200; f.z.z2!.creature!.hp = 200;
    await castAt('Power Word Kill', ['z1'], 9);
    assert.ok(f.z.z1!.isDead(), 'dead');
    f.aria.refillResources(); await resetSlots();
    await withDice(0, () => castAt('Power Word Kill', ['z2'], 9));
    assert.strictEqual(hpOf(f, 'z2'), 188, '12d12 at 1s');
    f.teardown();
  });

  check('Meteor Swarm: each creature in the blast saves (Dex), 20d6 Fire + 20d6 Bludgeoning, half on a success', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 9 } }); startRound(f);
    for (const id of ['z1', 'z2']) { f.z[id]!.creature!.hp = 200; f.z[id]!.creature!.currentHp = 200; }
    await withDice(0, () => castAt('Meteor Swarm', ['z1', 'z2'], 9, { originGx: 10, originGy: 7 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [160, 160]);
    f.teardown();
  });

  check('Weird: a failed Wis save is 10d10 Psychic and Frightened; at each turn’s end it saves — a failure is 5d10 more, a success ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Weird', ['z1'], 9, { originGx: 8, originGy: 5 }));
    assert.strictEqual(hpOf(f, 'z1'), 90);
    assert.ok(conditionsOf(f, 'z1').includes('Frightened'));
    await withDice(0, () => endTurn('z1', 2));
    assert.strictEqual(hpOf(f, 'z1'), 85, 'failed: 5d10 at 1s');
    await withDice(0.999, () => endTurn('z1', 3));
    assert.ok(!conditionsOf(f, 'z1').includes('Frightened'), 'saved: it ends');
    assert.strictEqual(hpOf(f, 'z1'), 85);
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('True Resurrection: a hero dead for decades comes back with all its Hit Points, no toll', async () => {
    await resetSlots();
    const now = await getWorldTimeSecs(SLUG);
    await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 0, deathState: 'dead', death: { ...c.death, killedBy: 'time', diedAtSecs: now - 50 * 365 * 86400 } }));
    await castAt('True Resurrection', [BEX], 9);
    const back = (await getCharacter(SLUG, BEX))!;
    assert.deepStrictEqual([back.deathState, back.currentHp === back.maxHp, back.revivalPenalty ?? 0], [undefined, true, 0]);
  });

  check('True Polymorph: a foe failing its Wis save becomes a Beast, held by her concentration', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('True Polymorph', ['z1'], 9));
    assert.strictEqual(f.z.z1!.creature!.attacks[0]?.name, 'Cat Scratch');
    assert.strictEqual((await concentrationOf())?.spellName, 'True Polymorph');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  for (const [spell, ask, re] of [
    ['Gate', 'a portal to the Seven Heavens', /Seven Heavens/],
    ['Storm of Vengeance', 'over the siege camp', /over the siege camp/],
    ['Wish', 'duplicate Mass Heal on the whole town', /whole town/],
    ['Astral Projection', 'the party, to the Astral Sea', /Astral Sea/],
    ['Shapechange', 'an adult red dragon', /adult red dragon/],
    ['Time Stop', 'set the wards before they wake', /set the wards/],
  ] as const) {
    check(`${spell}: the DM is told what she asks`, async () => {
      await resetSlots(); chats.length = 0;
      await castAt(spell, [], 9, { question: ask });
      assert.ok(chats.some(c => re.test(c) && /DM:/.test(c)), chats.join(' | '));
      if (await concentrationOf()) await breakConcentration(SLUG, ARIA);
    });
  }
});
