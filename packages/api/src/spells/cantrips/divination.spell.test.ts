import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { updateCharacter } from '@/storage.ts';
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { SLUG, aria, bladeSwing, bootFixture, cast, check, fight, idOf, setLevel, shutdownFixture, sleep, spellOf, swings, sword, withDice } from '@/spells/fixture.ts';

describe('Cantrips: divination', () => {
  beforeAll(async () => {
    await bootFixture('cantrips-divination');
  });
  afterAll(shutdownFixture);
  check('Guidance: +1d4 only to ability checks with the chosen skill', async () => {
    const f = fight({});
    await cast('Guidance', [idOf('Aria')], { chosenSkill: 'Stealth' });
    const stealth = await withDice(0.5, () => rollSkillCheck(SLUG, idOf('Aria'), 'Stealth', 10));
    const athletics = await withDice(0.5, () => rollSkillCheck(SLUG, idOf('Aria'), 'Athletics', 10));
    assert.ok(stealth.breakdown!.modifiers.some(m => m.label.includes('Guidance')), 'applies to the chosen skill');
    assert.ok(!athletics.breakdown!.modifiers.some(m => m.label.includes('Guidance')), 'not to other skills');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    f.teardown();
  });


  check('True Strike: the swing uses the casting ability, the damage type is your pick, and level 1 adds no extra radiant', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: sword, bonusSpell: spellOf('True Strike'), bonusSpellDamageType: 'Radiant', actionType: 'action' });
    await withDice(0.5, () => sleep(1500));
    const hit = swings.at(-1)!;
    assert.strictEqual(hit.damageType, 'Radiant', 'the chosen Radiant instead of slashing');
    assert.ok(hit.breakdown.modifiers.some(m => m.label.includes('True Strike')), 'spellcasting ability for the attack roll');
    assert.strictEqual(hit.bonusSpellName, 'True Strike', 'level 5 adds the radiant die');
    f.teardown();
    await setLevel(1);
    const g = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => bladeSwing('True Strike', 'z1'));
    assert.ok(!swings.at(-1)!.bonusSpellName, 'level 1: no extra radiant dice (the old 1d1 gave +1)');
    g.teardown();
    await setLevel(5);
  });


});
