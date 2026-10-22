import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { effectiveSpeedFor } from '@/combat/runtime/statusEffects.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { SLUG, aria, bladeSwing, bootFixture, cast, castAttack, check, dungeon, fight, idOf, prop, rolls, setLevel, shutdownFixture, sleep, spellOf, swings, swingsSpell, withDice } from '@/spells/fixture.ts';

describe('Cantrips: evocation', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-evocation');
  });
  afterAll(shutdownFixture);
  check('Word of Radiance: hits the enemy in the emanation, leaves the ally alone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }, true);
    await withDice(0, () => cast('Word of Radiance', ['z1', idOf('Bex')]));
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'the zombie should have failed its Con save and taken radiant damage');
    assert.strictEqual(f.bex!.currentHp, 40, 'the ally must not be hit — "creatures of your choice"');
    f.teardown();
  });


  check('Lightning Lure: a Self spell reaches 15ft, pulls 10ft and damages the target now within 5ft', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Lightning Lure', ['z1']));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 3, gy: 5 }, 'pulled 10ft toward Aria');
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'within 5ft after the pull, so it takes the lightning damage');
    f.teardown();
  });


  check('Lightning Lure: blocked pull — target stays 15ft out and takes no damage', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 4, gy: 5 } });
    await withDice(0, () => cast('Lightning Lure', ['z1']));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 });
    assert.strictEqual(f.z.z1!.creature!.currentHp, 100);
    f.teardown();
  });


  check('Ray of Frost: a hit slows the target by 10ft', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    // No parts: a high roll would land the hit on a random leg and break it, halving its speed on top of the frost.
    f.z.z1!.creature!.parts = [];
    await withDice(0.999, async () => {
      aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Ray of Frost'), slotLevel: 0, targetIds: ['z1'] });
      await sleep(1500);
    });
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'hit');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 20);
    f.teardown();
  });


  check('Frostbite: a failed save leaves the target with disadvantage on its next weapon attack', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Frostbite', ['z1']));
    const engine = getStateEngine(SLUG);
    assert.ok(engine.hasHookOwnedBy('z1', 'grantDisadvantageSelfWeapon'), 'a weapon-attacks-only hook');
    assert.ok(!engine.hasHookOwnedBy('z1', 'grantDisadvantageSelf'), 'not the any-attack kind Vicious Mockery uses');
    // And it bites: the zombie's next weapon swing is rolled with Disadvantage.
    const z = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage');
    f.teardown();
  });


  check('Booming Blade: the swing is the spell\'s Action (no bonus action), and at level 1 adds no thunder damage', async () => {
    await setLevel(1);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const before = f.z.z1!.creature!.currentHp;
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.ok(f.z.z1!.creature!.currentHp < before, 'the weapon hit');
    assert.strictEqual(f.aria.actionsRemaining, 0);
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'a cantrip swing must not also cost the bonus action');
    assert.ok(!swings.at(-1)!.bonusSpellName, 'level 1 has no extra on-hit thunder damage');
    f.teardown();
  });


  check('Booming Blade (level 5): extra thunder on the hit, and the target is sheathed — moving costs it 2d8', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    const hit = swings.at(-1)!;
    assert.strictEqual(hit.bonusSpellName, 'Booming Blade');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'movementDamage'), 'the sheath is registered on the target');
    const hp = f.z.z1!.creature!.currentHp;
    await withDice(0.5, () => checkMovementTriggers(SLUG, 'z1', 3, 5, 5, 5));
    assert.ok(f.z.z1!.creature!.currentHp < hp, 'it took thunder damage for moving 10ft');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy('z1', 'movementDamage'), 'and the spell ends');
    f.teardown();
  });


  check('Green-Flame Blade (level 5): fire leaps to a second creature for 1d8 + spellcasting modifier', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 5 } });
    await withDice(0.999, () => bladeSwing('Green-Flame Blade', 'z1'));
    assert.strictEqual(f.z.z2!.creature!.currentHp, 100 - (8 + 3), 'max d8 (8) + Int modifier (3), no attack roll');
    f.teardown();
  });


  check('Green-Flame Blade (level 1): the leap is the modifier alone', async () => {
    await setLevel(1);
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 5 } });
    await withDice(0.999, () => bladeSwing('Green-Flame Blade', 'z1'));
    assert.strictEqual(f.z.z2!.creature!.currentHp, 100 - 3);
    f.teardown();
  });

  // Cover, 2024 PHB. A wall column at x=4 with a gap only at y=5 shelters whoever stands behind it.

  check('Fire Bolt can target a wooden crate: it takes damage and catches fire', async () => {
    await setLevel(1);
    const f = fight({});
    dungeon.entities = [prop('crate1', 'Pine Crate', 5, 5)];
    await withDice(0.5, () => castAttack('Fire Bolt', ['crate1']));
    const crate = dungeon.entities.find(e => e.id === 'crate1')!;
    assert.ok(crate, 'a Small object has 10 HP; 1d10 (6) leaves it standing');
    assert.strictEqual(crate.hp, 4);
    assert.strictEqual(crate.burning, true, 'Fire Bolt ignites a flammable object');
    f.teardown();
  });


  check('Eldritch Blast (level 5): two beams, two attack rolls', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 5, gy: 5 } });
    const before = swingsSpell.length;
    await withDice(0.5, () => castAttack('Eldritch Blast', ['z1', 'z1']));
    assert.strictEqual(swingsSpell.length - before, 2, 'one result per beam');
    assert.ok(f.z.z1!.creature!.currentHp <= 100 - 2 * 6, 'both beams hit for a d10 each');
    f.teardown();
  });


  check('Shocking Grasp: a hit stops the target making Opportunity Attacks', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => castAttack('Shocking Grasp', ['z1']));
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'opportunityAttackLock'));
    f.teardown();
  });


  check('Thunderclap: everything in the 5ft emanation makes a Con save or takes thunder damage', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 5 } });
    await withDice(0, () => cast('Thunderclap', ['z1']));
    assert.ok(f.z.z1!.creature!.currentHp < 100);
    assert.strictEqual(f.z.z2!.creature!.currentHp, 100, 'out of the emanation');
    f.teardown();
  });


});
