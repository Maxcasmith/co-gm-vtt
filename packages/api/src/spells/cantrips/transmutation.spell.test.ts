import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { Longsword } from 'shared';
import { getStateEngine } from '@/state.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { spellRangeFeet, IMBUED_PREFIX } from 'shared';
import { SLUG, aria, bootFixture, cast, castAttack, character, check, dungeon, equip, fight, idOf, inventoryOf, prop, setLevel, shutdownFixture, sleep, spellOf, spent, staff, swings, withDice } from '@/spells/fixture.ts';
import { getCharacter } from '@/storage.ts';

describe('Cantrips: transmutation', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-transmutation');
  });
  afterAll(shutdownFixture);
  check('Primal Savagery: a Self spell that strikes a creature within 5 ft', async () => {
    await setLevel(5);
    assert.strictEqual(spellRangeFeet(spellOf('Primal Savagery'), 5), 5);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => castAttack('Primal Savagery', ['z1']));
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'acid damage landed');
    f.teardown();
  });


  check('Gust: pushes a Medium creature 5 ft, but not a Huge one', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 5, gy: 6 } }, false, { z1: 'Medium', z2: 'Huge' });
    await withDice(0, () => cast('Gust', ['z1', 'z2']));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 6, gy: 5 }, 'Medium is pushed away from the caster');
    assert.deepStrictEqual(dungeon.positions!.z2, { gx: 5, gy: 6 }, 'Huge stays put');
    f.teardown();
  });


  check('Thorn Whip: pulls a Large creature up to 10 ft closer, not a Huge one', async () => {
    // Big creatures fill their squares (Large 2x2, Huge 3x3), so they stand apart: the Huge one's 7-9 x 7-9 is 25 ft from Aria.
    const f = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 7, gy: 7 } }, false, { z1: 'Large', z2: 'Huge' });
    await withDice(0.5, () => castAttack('Thorn Whip', ['z1', 'z2']));
    assert.ok(dungeon.positions!.z1!.gx < 7, 'Large pulled');
    assert.deepStrictEqual(dungeon.positions!.z2, { gx: 7, gy: 7 }, 'Huge not pulled');
    f.teardown();
  });


  check('Shillelagh: refused without a Club or Quarterstaff; with one, Force damage and the casting ability; ends when you let go', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => cast('Shillelagh', [idOf('Aria')], { chosenDamageType: 'Force' }));
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'a Longsword is not a Club: refused, nothing spent');
    await equip('qstaff');
    await withDice(0.5, () => cast('Shillelagh', [idOf('Aria')], { chosenDamageType: 'Force' }));
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'cast');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'weaponAttackOverride'));
    await withDice(0.5, () => { aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: staff, actionType: 'action' }); return sleep(1500); });
    const hit = swings.at(-1)!;
    assert.strictEqual(hit.damageType, 'Force', 'the chosen Force type');
    assert.ok(hit.breakdown.modifiers.some(m => m.label.includes('Shillelagh')), 'spellcasting ability for the attack roll');
    aria.emit('character:equipment:update', { characterId: idOf('Aria'), slot: 'mainHand', itemId: null }); // lets go of the staff
    await sleep(600);
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'weaponAttackOverride'), 'letting go of the weapon ends the spell');
    await equip('longsword');
    f.teardown();
  });


  check('Magic Stone: imbues three throwable pebbles; a throw spends one; recasting replaces the stack', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } });
    await cast('Magic Stone', [idOf('Aria')]);
    let pebbles = (await inventoryOf()).filter(i => i.name === 'Magic Stone');
    assert.strictEqual(pebbles.length, 1);
    assert.strictEqual(pebbles[0]!.quantity, 3);
    assert.ok((pebbles[0] as never as { properties: string[] }).properties.includes(`${IMBUED_PREFIX}Magic Stone`));
    f.aria.refillResources();
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.equipment?.mainHand, pebbles[0]!.id, 'held in the main hand, ready to throw');
    await withDice(0.5, () => { aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: pebbles[0], actionType: 'action' }); return sleep(1500); });
    const throwResult = swings.at(-1)!;
    assert.strictEqual(throwResult.damageType, 'Bludgeoning');
    assert.ok(throwResult.breakdown.modifiers.some(m => m.label.includes('Magic Stone')), 'the spell attack uses the casting ability');
    pebbles = (await inventoryOf()).filter(i => i.name === 'Magic Stone');
    assert.strictEqual(pebbles[0]!.quantity, 2, 'one pebble spent');
    f.aria.refillResources();
    await cast('Magic Stone', [idOf('Aria')]);
    pebbles = (await inventoryOf()).filter(i => i.name === 'Magic Stone');
    assert.strictEqual(pebbles.length, 1);
    assert.strictEqual(pebbles[0]!.quantity, 3, 'recasting ends the spell on the old pebbles');
    f.teardown();
  });


  check('Mold Earth: makes a 5 ft cube Difficult Terrain, and back to normal', async () => {
    const f = fight({});
    await cast('Mold Earth', [], { originGx: 5, originGy: 5, chosenMode: 'Difficult terrain' });
    assert.ok(dungeon.hazardCells?.some(h => h.gx === 5 && h.gy === 5 && h.multiplier === 2), 'terrain cell placed');
    f.aria.refillResources();
    await cast('Mold Earth', [], { originGx: 5, originGy: 5, chosenMode: 'Normal terrain' });
    assert.ok(!dungeon.hazardCells?.some(h => h.gx === 5 && h.gy === 5), 'and cleared');
    f.aria.refillResources();
    await cast('Mold Earth', [], { originGx: 5, originGy: 5, chosenMode: 'Shapes and patterns' });
    assert.ok(!dungeon.hazardCells?.length, 'a narrative mode changes nothing on the map');
    f.teardown();
  });


  check('Control Flames: Extinguish puts out a burning prop and a burning creature in the cube', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    dungeon.entities = [{ id: 'crate7', type: 'object', name: 'Pine Crate', x: 5, y: 5, discovered: true, width: 1, height: 1, burning: true } as never];
    await applyCondition(SLUG, 'z1', 'Burning', undefined);
    assert.ok(getStateEngine(SLUG).getHooksOwnedBy('z1', 'recurringDamage').length > 0);
    await cast('Control Flames', [], { originGx: 5, originGy: 5, chosenMode: 'Extinguish flames' });
    assert.ok(!dungeon.entities.find(e => e.id === 'crate7')!.burning, 'the crate is out');
    assert.strictEqual(getStateEngine(SLUG).getHooksOwnedBy('z1', 'recurringDamage').length, 0, 'the creature is out');
    dungeon.entities = [];
    f.teardown();
  });


  check('Prestidigitation: a narrative cantrip casts out of combat and tells the table', async () => {
    const lines: string[] = [];
    aria.on('chat:message', (m: { text?: string }) => { if (m.text) lines.push(m.text); });
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Prestidigitation'), slotLevel: 0, targetIds: [] });
    await sleep(800);
    assert.ok(lines.some(l => l.includes('Prestidigitation')), `announced: ${JSON.stringify(lines)}`);
  });


});
