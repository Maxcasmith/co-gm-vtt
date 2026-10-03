import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { getCharacter } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { IllusionTagHook } from '@/combat/stateEngine/hooks/IllusionTagHook.ts';
import { toClientDungeon } from '@/dungeon/index.ts';
import { SLUG, aria, bootFixture, cast, castAt, check, conditionsOf, dungeon, endTurn, fight, hasCondition, idOf, ink, resetSlots, shutdownFixture, sleep, slotsUsed, startRound, studied, studyIt, swingAt, swings, told, withDice } from '@/spells/fixture.ts';

describe('Level 1 illusion', () => {
  beforeAll(async () => {
    await bootFixture('level1-illusion');
  });
  afterAll(shutdownFixture);
  check('Color Spray: a 15 ft cone from you, Blinded on a failed Con save until the end of YOUR next turn; Blinded attacks have Disadvantage and attacks against it Advantage', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 9 } }); startRound(f);
    await withDice(0, () => castAt('Color Spray', ['z1'], 1, { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Blinded'], []], 'only who the cone caught');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    // A Blinded creature swings with Disadvantage, and is swung at with Advantage.
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'its own attack');
    f.aria.refillResources();
    await withDice(0.5, () => swingAt('z1'));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'advantage', `attacks against it: ${JSON.stringify(swings.at(-1)!.breakdown.modeSources)}`);
    // Not through the end of this turn; gone at the end of the NEXT one of hers.
    await endTurn(idOf('Aria'), 1, true);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Blinded'], 'still blind: "your NEXT turn"');
    await endTurn('z1', 1);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Blinded'], 'its own turn ending is not the clock');
    await endTurn(idOf('Aria'), 2, true);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'sight returns');
    await resetSlots(); f.teardown();
  });


  check('Color Spray: a passed save is not Blinded and attacks on it have no Advantage', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await withDice(0.999, () => castAt('Color Spray', ['z1'], 1, { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), []);
    f.aria.refillResources(); swings.length = 0;
    await withDice(0.5, () => swingAt('z1'));
    assert.strictEqual(swings.length, 1, 'the swing happened');
    assert.notStrictEqual(swings.at(-1)!.breakdown.mode, 'advantage');
    await resetSlots(); f.teardown();
  });


  check('Silent Image: a 15 ft cube image centred where you aim, held by concentration, moved with a Magic action within 60 ft, gone when concentration ends; casting again replaces it; you cannot Study your own', async () => {
    const f = fight({ z1: { gx: 12, gy: 5 } }); startRound(f);
    await castAt('Silent Image', [], 1, { originGx: 6, originGy: 5 });
    const images = () => dungeon.entities.filter(e => e.illusion);
    assert.strictEqual(images().length, 1);
    const img = images()[0]!;
    assert.deepStrictEqual([img.x, img.y, img.width, img.height], [5, 4, 3, 3], 'a 3x3 footprint centred on the aimed cell');
    assert.ok(await hasCondition(idOf('Aria'), 'Concentrating'), 'concentration');
    assert.strictEqual(toClientDungeon(dungeon).entities.find(e => e.id === img.id)!.illusion!.moveRangeFt, 60, 'the client is told it can be moved');
    assert.strictEqual(toClientDungeon(dungeon).entities.find(e => e.id === img.id)!.illusion!.dc, undefined, 'but not the DC');
    // Moving it: an Action, within range, centred on the target cell.
    f.aria.refillResources();
    aria.emit('combat:illusion:move', { illusionId: img.id, gx: 9, gy: 6 }); await sleep(500);
    assert.deepStrictEqual([img.x, img.y], [8, 5], 'moved');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'it is a Magic action');
    aria.emit('combat:illusion:move', { illusionId: img.id, gx: 5, gy: 5 }); await sleep(500);
    assert.deepStrictEqual([img.x, img.y], [8, 5], 'no Action left, no move');
    f.aria.refillResources();
    aria.emit('combat:illusion:move', { illusionId: img.id, gx: 40, gy: 5 }); await sleep(500);
    assert.deepStrictEqual([img.x, img.y], [8, 5], 'beyond 60 ft is refused');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'and costs nothing');
    // The caster knows what it is: studying it costs nothing and does nothing.
    studied.length = 0;
    aria.emit('combat:illusion:investigate', { targetId: img.id, investigatorId: idOf('Aria') }); await sleep(500);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'no Study on your own image');
    assert.deepStrictEqual(img.illusion!.seenBy, []);
    // A second cast replaces the first (and concentration is recast, not stacked).
    f.aria.refillResources();
    await castAt('Silent Image', [], 1, { originGx: 8, originGy: 5 });
    assert.strictEqual(images().length, 1, 'recasting ends the earlier one');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(images().length, 0, 'the image ends with the concentration');
    await resetSlots(); f.teardown();
  });


  check('Disguise Self: a party member is studied by the name on their token, and the disguise on them is found', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }, true); startRound(f);
    getStateEngine(SLUG).register(new IllusionTagHook({ ownerId: idOf('Bex'), source: 'Disguise Self', kind: 'illusionTag', tagName: 'Disguised', dc: 12 }));
    studied.length = 0;
    await studyIt('Bex', 0.999);
    assert.deepStrictEqual(studied.at(-1)?.tags.map(t => t.succeeded), [true], 'the tag on Bex, found from the name');
    assert.strictEqual(studied.at(-1)?.targetId, idOf('Bex'), 'reported against their id');
    f.teardown();
  });


  check('Disguise Self: tags the caster (no concentration); a Study action spends the Action whether or not there is a disguise, and a good Investigation roll reveals it', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 } }); startRound(f);
    await castAt('Disguise Self', [idOf('Aria')], 1);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'illusionTag'), 'the Disguised tag is on the caster');
    assert.ok(!(await hasCondition(idOf('Aria'), 'Concentrating')), 'not a concentration spell');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await resetSlots();
    getStateEngine(SLUG).register(new IllusionTagHook({ ownerId: 'z1', source: 'Disguise Self', kind: 'illusionTag', tagName: 'Disguised', dc: 12 }));
    f.aria.refillResources(); studied.length = 0;
    await studyIt('z1', 0);
    assert.strictEqual(f.aria.actionsRemaining, 0, 'Study is an Action');
    assert.deepStrictEqual(studied.at(-1)?.tags.map(t => t.succeeded), [false], 'a 1 does not see through it');
    f.aria.refillResources(); studied.length = 0;
    await studyIt('z1', 0.999);
    assert.deepStrictEqual(studied.at(-1)?.tags.map(t => t.succeeded), [true], 'a 20 does');
    f.aria.refillResources(); studied.length = 0;
    await studyIt('z2', 0.999);
    assert.strictEqual(f.aria.actionsRemaining, 0, 'studying someone with no disguise costs the Action too — a free refusal would give it away');
    assert.strictEqual(studied.length, 0, 'and tells you nothing');
    f.aria.refillResources(); studied.length = 0;
    await studyIt('Aria', 0.999);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'nor yourself by name, which is how the map names a player token');
    f.aria.refillResources();
    await studyIt(idOf('Aria'), 0.999);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'you do not Study yourself');
    f.teardown();
  });


  check('Distort Value and Illusory Script: narrative casts that spend a slot (and the ink) and nothing else', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } });
    const inkLeft = async () => (await getCharacter(SLUG, idOf('Aria')))!.inventory?.find(i => i.name === 'Ink')?.quantity;
    for (const name of ['Distort Value', 'Illusory Script']) {
      f.aria.refillResources();
      await castAt(name, [idOf('Aria')], 1); // narrative: the client sends the caster, as for any cast on yourself
      assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], `${name} spends a 1st-level slot`);
      assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'nothing on the creature');
      assert.strictEqual(dungeon.entities.filter(e => e.illusion).length, 0, 'nothing on the map');
      await resetSlots();
    }
    assert.strictEqual(await inkLeft(), 1, 'Illusory Script burned one ink');
    f.teardown();
  });



});
