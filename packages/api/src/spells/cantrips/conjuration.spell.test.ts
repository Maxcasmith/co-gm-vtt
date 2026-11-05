import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { updateCharacter } from '@/storage.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { triggerHazardsAtTurnEnd } from '@/combat/runtime/hazards.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, aria, bootFixture, cast, check, dungeon, fight, idOf, inventoryOf, setLevel, shutdownFixture, sleep, swings, vfxCasts, withDice } from '@/spells/fixture.ts';
import { getCharacter } from '@/storage.ts';

describe('Cantrips: conjuration', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-conjuration');
  });
  afterAll(shutdownFixture);
  check('Create Bonfire: scales with level, burns on entry (once a turn) and at end of turn, lights props, ends with concentration', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 7, gy: 5 } });
    dungeon.entities = [{ id: 'crate5', type: 'object', name: 'Pine Crate', x: 5, y: 5, discovered: true, width: 1, height: 1 } as never];
    await withDice(0, () => cast('Create Bonfire', ['z1'], { originGx: 5, originGy: 5 }));
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'whoever stood there when it was cast saved or burned');
    assert.deepStrictEqual([vfxCasts.at(-1)?.shape, vfxCasts.at(-1)?.element, vfxCasts.at(-1)?.originGx], ['explosion', 'fire', 5], 'it flares up where it is placed');
    const cell = dungeon.hazardCells?.find(h => h.saveEffect);
    assert.ok(cell, 'the bonfire is on the map');
    assert.strictEqual(cell!.saveEffect!.dice, '2d8', 'level 5: 2d8, not the old fixed 1d8');
    assert.strictEqual(cell!.emission, 20, 'the fire sheds light');
    assert.strictEqual(dungeon.entities.find(e => e.id === 'crate5')!.burning, true, 'the crate caught fire');
    // z2 walks in: save and burn once; a second step into it the same turn is free.
    const before = f.z.z2!.creature!.currentHp;
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 6, 5, 5, 5));
    const afterFirst = f.z.z2!.creature!.currentHp;
    assert.ok(afterFirst < before, 'moving in costs a save');
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 6, 5, 5, 5));
    assert.strictEqual(f.z.z2!.creature!.currentHp, afterFirst, 'only the first entry each turn');
    // ...and ending the turn there is a separate save.
    dungeon.positions!.z2 = { gx: 5, gy: 5 };
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z2!));
    assert.ok(f.z.z2!.creature!.currentHp < afterFirst, 'ending a turn in it burns again');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.ok(!dungeon.hazardCells?.some(h => h.saveEffect), 'losing concentration puts the bonfire out');
    dungeon.entities = [];
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });


  check('Create Bonfire cast again: the first fire goes out, the second keeps burning', async () => {
    let f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Create Bonfire', ['z1'], { originGx: 5, originGy: 5 }));
    f.teardown();
    f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Create Bonfire', [], { originGx: 9, originGy: 5 }));
    const fires = dungeon.hazardCells?.filter(h => h.saveEffect) ?? [];
    assert.ok(fires.length && fires.every(h => h.gx >= 8), 'only the second bonfire burns');
    await breakConcentration(SLUG, idOf('Aria'));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });


  check('Infestation: damage scales, and a failed Con save moves the target 5 ft in a d4 direction (not if it cannot move)', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 8, gy: 5 } });
    await withDice(0, () => cast('Infestation', ['z1']));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 4 }, 'a d4 of 1 is north');
    assert.strictEqual(100 - f.z.z1!.creature!.currentHp, 2, '2d6 at level 5, pinned to 1 each');
    f.aria.refillResources();
    await applyCondition(SLUG, 'z2', 'Restrained', undefined);
    await withDice(0, () => cast('Infestation', ['z2']));
    assert.deepStrictEqual(dungeon.positions!.z2, { gx: 8, gy: 5 }, 'Speed 0 means it stays put');
    f.teardown();
  });


  check('Sword Burst: hits everyone within 5 ft of the caster except the caster, damage scales', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 5 } });
    await withDice(0, () => cast('Sword Burst', ['z1']));
    assert.strictEqual(100 - f.z.z1!.creature!.currentHp, 2, '2d6 at level 5');
    assert.strictEqual(f.z.z2!.creature!.currentHp, 100);
    assert.strictEqual(f.aria.currentHp, 40);
    f.teardown();
  });


  check('Produce Flame: a bonus action conjures a flame and a light; hurling it is a separate, repeatable action for fire damage', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await cast('Produce Flame', [idOf('Aria')]);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'conjuring costs the bonus action');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the throw is still to come');
    assert.strictEqual(dungeon.lightSources?.Aria, 20, 'it sheds light');
    const flame = (await inventoryOf()).find(i => i.name === 'Conjured Flame');
    assert.ok(flame, 'a flame in the hand');
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.equipment?.mainHand, flame.id, 'held in the main hand, ready to hurl');
    await withDice(0.5, () => { aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: flame, actionType: 'action' }); return sleep(1500); });
    const throwResult = swings.at(-1)!;
    assert.strictEqual(throwResult.damageType, 'Fire');
    assert.strictEqual(throwResult.damage, 2 * 5, '2d8 at level 5 with no ability modifier added');
    assert.ok((await inventoryOf()).some(i => i.name === 'Conjured Flame'), 'the flame stays in the hand');
    f.teardown();
  });


});
