import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { endCombat } from '@/combat/runtime/lifecycle.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { getCharacter } from '@/storage.ts';
import { SLUG, bootFixture, cast, check, dungeon, fight, idOf, rolls, shutdownFixture, swings, withDice } from '@/spells/fixture.ts';

describe('Cantrips: abjuration', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-abjuration');
  });
  afterAll(shutdownFixture);
  check('Blade Ward: attackers subtract 1d4 from rolls against the caster, and it takes concentration', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => cast('Blade Ward', [idOf('Aria')]));
    const zombie = f.z.z1!;
    await withDice(0.5, () => resolveCreatureAttack(SLUG, zombie, zombie.creature!, zombie.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria));
    const penalty = swings.at(-1)!.breakdown.modifiers.find(m => m.label.includes('Blade Ward'));
    assert.ok(penalty && penalty.value < 0, `the attack roll carries a Blade Ward penalty: ${JSON.stringify(swings.at(-1)!.breakdown.modifiers)}`);
    const conditions = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.map(c => c.name) ?? [];
    assert.ok(conditions.includes('Concentrating'), 'a concentration spell');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });

  check('Blade Ward: held after the fight ends, its ward is still on — and goes with the concentration', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => cast('Blade Ward', [idOf('Aria')]));
    await endCombat(SLUG, f.enc);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'rollModifierVsAttacker'), 'the -1d4 outlasts the fight with the concentration (Castle Black 2026-10-19)');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'rollModifierVsAttacker'), 'and ends with it');
    f.teardown();
  });


  check('Resistance: reduces damage of the chosen type by 1d4, but only once per turn', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    f.enc.beginCombat();
    await withDice(0.5, () => cast('Resistance', [idOf('Aria')], { chosenDamageType: 'Slashing' }));
    const engine = getStateEngine(SLUG);
    const hit = (damageType: string) => withDice(0.5, async () => (await engine.trigger('beforeDamage', {
      sourceId: 'z1', targetId: idOf('Aria'), targetName: 'Aria', amount: 10, damageType, sourceName: 'Slam',
    })).amount);
    assert.strictEqual(await hit('slashing'), 7, 'the first slashing hit this turn loses 1d4 (3)');
    assert.strictEqual(await hit('slashing'), 10, 'the second in the same turn is untouched');
    assert.strictEqual(await hit('fire'), 10, 'a different type is never reduced');
    f.enc.advanceTurn();
    assert.strictEqual(await hit('slashing'), 7, 'a new turn, reduced again');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });


});
