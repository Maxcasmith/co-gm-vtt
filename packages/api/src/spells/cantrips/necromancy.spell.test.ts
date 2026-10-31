import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { applyHealingToCreature } from '@/combat/runtime/damage.ts';
import { CORED_WANDS, spellRangeFeet } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { WandCoreDrainHook } from '@/combat/stateEngine/hooks/WandCoreHook.ts';
import { SLUG, bootFixture, cast, castAttack, check, fight, idOf, setLevel, shutdownFixture, spellOf, spent, withDice } from '@/spells/fixture.ts';

describe('Cantrips: necromancy', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-necromancy');
  });
  afterAll(shutdownFixture);
  check('Chill Touch: a hit stops the target regaining Hit Points', async () => {
    await setLevel(5);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => castAttack('Chill Touch', ['z1']));
    const creature = f.z.z1!.creature!;
    assert.ok(creature.currentHp < 100, 'necrotic damage landed');
    const hp = creature.currentHp;
    applyHealingToCreature(SLUG, 'z1', 10);
    assert.strictEqual(creature.currentHp, hp, 'a healing spell does nothing');
    getStateEngine(SLUG).unregisterBySource('z1', 'Chill Touch');
    applyHealingToCreature(SLUG, 'z1', 10);
    assert.strictEqual(creature.currentHp, hp + 10, 'and works again once Chill Touch ends');
    f.teardown();
  });


  check('Sapping Sting: a failed Con save knocks the target Prone', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Sapping Sting', ['z1']));
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'));
    f.teardown();
  });


  check('Toll the Dead: a target already missing Hit Points takes the d12, a healthy one the d8', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 } });
    f.z.z1!.creature!.currentHp = 90; // wounded
    await withDice(0.5, () => cast('Toll the Dead', ['z1', 'z2']));
    assert.strictEqual(100 - f.z.z2!.creature!.currentHp, 10, '2d8 at a pinned 5 each');
    assert.strictEqual(90 - f.z.z1!.creature!.currentHp, 14, '2d12 at a pinned 7 each');
    f.teardown();
  });


  check('Toll the Dead through a held Wraith Ash wand: 1 HP back per enemy its necrotic damage hurts, and 1 Temporary HP for the cast', async () => {
    const wraith = CORED_WANDS.find(w => w.wandCore === 'wraith')!;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), wraith], equipment: { ...c.equipment, offHand: wraith.id } }));
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 } });
    getStateEngine(SLUG).register(new WandCoreDrainHook({ id: `wand-core:drain:${idOf('Aria')}`, ownerId: idOf('Aria'), source: 'Wand core' }));
    f.aria.currentHp = 30; f.aria.tempHp = 0;
    await withDice(0.5, () => cast('Toll the Dead', ['z1', 'z2']));
    assert.ok(f.z.z1!.creature!.currentHp < 100 && f.z.z2!.creature!.currentHp < 100, 'both took damage');
    assert.strictEqual(f.aria.currentHp, 32, 'two enemies hurt: 2 HP back');
    assert.strictEqual(f.aria.tempHp, 1, 'a necromancy cast: 1 Temporary HP');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== wraith.id) }));
    f.teardown();
  });


  check('Spare the Dying: stabilizes a dying ally; refused (nothing spent) on one who is standing', async () => {
    const f = fight({}, true);
    f.aria.refillResources();
    await cast('Spare the Dying', [idOf('Bex')]);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'a standing ally is refused before the action is spent');
    f.bex!.currentHp = 0;
    await cast('Spare the Dying', [idOf('Bex')]);
    assert.strictEqual(f.bex!.deathSaves.stable, true);
    assert.strictEqual(f.aria.actionsRemaining, 0);
    f.teardown();
  });


  check('Spare the Dying: the range doubles at levels 5, 11 and 17', async () => {
    const s = spellOf('Spare the Dying');
    assert.deepStrictEqual([1, 4, 5, 10, 11, 17].map(l => spellRangeFeet(s, l)), [15, 15, 30, 30, 60, 120]);
  });


});
