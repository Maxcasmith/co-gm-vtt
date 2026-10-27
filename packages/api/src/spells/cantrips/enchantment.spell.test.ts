import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { updateCharacter } from '@/storage.ts';
import { getStateEngine, stateEngines } from '@/state.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { charmerIds } from '@/combat/runtime/statusEffects.ts';
import { SLUG, bladeSwing, bootFixture, cast, check, dungeon, fight, idOf, shutdownFixture, sleep, swings, withDice } from '@/spells/fixture.ts';

describe('Cantrips: enchantment', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-enchantment');
  });
  afterAll(shutdownFixture);
  check('Friends: hostile or non-Humanoid targets auto-succeed; an ally can be charmed; it ends on damage; a repeat inside 24h auto-succeeds', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, a1: { gx: 3, gy: 6 }, a2: { gx: 4, gy: 6 } }, false, {}, { allies: ['a1', 'a2'], types: { a1: 'Humanoid', a2: 'Undead' } });
    await withDice(0, () => cast('Friends', ['z1']));
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Charmed'), "you're fighting it: automatic success");
    f.aria.refillResources();
    await withDice(0, () => cast('Friends', ['a2']));
    assert.ok(!f.z.a2!.creature!.conditions.some(c => c.name === 'Charmed'), 'not a Humanoid: automatic success');
    f.aria.refillResources();
    await withDice(0, () => cast('Friends', ['a1']));
    assert.ok(f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'), 'a Humanoid who is not an enemy fails the save and is charmed');
    assert.ok(charmerIds(SLUG, 'a1').includes(idOf('Aria')));
    await applyDamageToCreature(SLUG, 'a1', 1, { sourceId: 'z1' });
    await sleep(300);
    assert.ok(!f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'), 'any damage to the target ends it');
    f.aria.refillResources();
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    await withDice(0, () => cast('Friends', ['a1']));
    assert.ok(!f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'), 'cast again within 24 hours: automatic success');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });


  check('Friends ends the moment the caster makes an attack roll', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, a1: { gx: 3, gy: 6 } }, false, {}, { allies: ['a1'], types: { a1: 'Humanoid' } });
    stateEngines.delete(SLUG);
    await withDice(0, () => cast('Friends', ['a1']));
    assert.ok(f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'));
    f.aria.refillResources();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.ok(!f.z.a1!.creature!.conditions.some(c => c.name === 'Charmed'), 'attacking someone else ends the charm');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });


  check('Mind Sliver: the penalty is to the NEXT saving throw only', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Mind Sliver', ['z1']));
    const first = await withDice(0.5, () => rollSavingThrow(SLUG, 'z1', 'wis', 10));
    const second = await withDice(0.5, () => rollSavingThrow(SLUG, 'z1', 'wis', 10));
    assert.ok(first.breakdown!.modifiers.some(m => m.value < 0 && m.label !== 'Wisdom'), `first save carries the -1d4: ${JSON.stringify(first.breakdown!.modifiers)}`);
    assert.ok(!second.breakdown!.modifiers.some(m => m.label.includes('Mind Sliver')), 'the second save is clean');
    f.teardown();
  });


  check('Vicious Mockery: Disadvantage on the target\'s next attack roll of any kind (spell attacks too)', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const before = f.z.z1!.creature!.currentHp;
    await withDice(0, () => cast('Vicious Mockery', ['z1']));
    assert.ok(f.z.z1!.creature!.currentHp < before, 'a failed Wisdom save takes the psychic damage');
    const engine = getStateEngine(SLUG);
    assert.ok(engine.getHooksOwnedBy('z1', 'grantDisadvantageSelf').length > 0, 'registered as an any-attack hook');
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage');
    f.teardown();
  });


});
