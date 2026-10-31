import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { CORED_WANDS, rankLabel } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { spellSaveDc } from '@/combat/stateEngine/hooks/DcModifierHook.ts';
import { applyRespect } from '@/wandJudge.ts';
import { DamageResistanceHook } from '@/combat/stateEngine/hooks/DamageResistanceHook.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, aria, beginTurn, blocked, bootFixture, cast, castAttack, check, dealtTypes, dungeon, fight, idOf, shutdownFixture, sleep, spellOf, withDice } from '@/spells/fixture.ts';
import type { RollModifierHook } from '@/combat/stateEngine/hooks/RollModifierHook.ts';

const dragon = CORED_WANDS.find(w => w.wandCore === 'dragon')!;
const mimic = CORED_WANDS.find(w => w.wandCore === 'mimic')!;
const harpy = CORED_WANDS.find(w => w.wandCore === 'harpy')!;
const holdHarpy = () => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== harpy.id), { ...harpy, respect: 60 }], equipment: { ...c.equipment, offHand: harpy.id } }));
const dropHarpy = () => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== harpy.id) }));
const harpyMarks = (id: string) => (getStateEngine(SLUG).getHooksOwnedBy(id, 'rollModifier') as RollModifierHook[]).filter(h => h.source === 'Harpy Feather');
const holdMimic = (respect: number) => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== mimic.id), { ...mimic, respect }], equipment: { ...c.equipment, offHand: mimic.id } }));
const dropMimic = () => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== mimic.id) }));
const boltAs = async (targetId: string, chosenDamageType: string) => {
  aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Fire Bolt'), slotLevel: 0, targetIds: [targetId], chosenDamageType });
  await sleep(1500);
};
const hold = (respect: number) => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== dragon.id), { ...dragon, respect }], equipment: { ...c.equipment, offHand: dragon.id } }));
const putAway = () => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== dragon.id) }));

describe('Wand respect', () => {
  beforeAll(async () => {
    await bootFixture('wand-respect');
  });
  afterAll(shutdownFixture);

  check('A dead wand refuses every spell its holder casts — a spell attack and a save cantrip alike — until it is put away', async () => {
    await hold(0);
    const f = fight({ z1: { gx: 4, gy: 5 } });
    blocked.length = 0;
    await withDice(0.9, () => castAttack('Fire Bolt', ['z1']));
    await withDice(0, () => cast('Toll the Dead', ['z1']));
    assert.strictEqual(f.z.z1!.creature!.currentHp, 100, 'nothing landed');
    assert.ok(blocked.length >= 2 && blocked.every(r => r.includes('refuses you')), `both refused: ${blocked.join(' | ')}`);
    await putAway();
    f.aria.refillResources();
    await withDice(0.9, () => castAttack('Fire Bolt', ['z1']));
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'put away, the cast works');
    f.teardown();
  });

  check('Respect crossing 100 makes it a Rank +1 wand, name unchanged, and +1 more to its save DC', async () => {
    await hold(95);
    const before = spellSaveDc(getStateEngine(SLUG), (await getCharacter(SLUG, idOf('Aria')))!, 'Toll the Dead');
    await applyRespect(SLUG, idOf('Aria'), dragon.id, 7);
    const char = (await getCharacter(SLUG, idOf('Aria')))!;
    const wand = char.inventory!.find(i => i.id === dragon.id)!;
    assert.strictEqual(wand.respect, 102);
    assert.strictEqual(rankLabel(wand), '+1');
    assert.strictEqual(wand.name, 'Dragon Horn Wand', 'the Rank is never in the name');
    assert.strictEqual(spellSaveDc(getStateEngine(SLUG), char, 'Toll the Dead'), before + 1, 'a necromancy spell: -1 became 0');
    await applyRespect(SLUG, idOf('Aria'), dragon.id, 900);
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.id === dragon.id)!.respect, 250, 'clamped at 250');
    await putAway();
  });

  check('A wand its owner named keeps that name when its Rank changes', async () => {
    await hold(95);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: (c.inventory ?? []).map(i => (i.id === dragon.id ? { ...i, name: 'Old Smoulder' } : i)) }));
    await applyRespect(SLUG, idOf('Aria'), dragon.id, 7);
    const wand = (await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.id === dragon.id)!;
    assert.strictEqual(wand.respect, 102, 'its respect still moves');
    assert.strictEqual(wand.name, 'Old Smoulder');
    await putAway();
  });

  check('Harpy Feather: an enemy targeted by an enchantment takes -1 on attacks and saves, even after saving; one at a time, gone when the caster next starts a turn, never on an ally', async () => {
    await holdHarpy();
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 4, gy: 6 } }, false, {}, { allies: ['z2'] });
    await withDice(0.999, () => cast('Mind Sliver', ['z1']));
    assert.deepStrictEqual(harpyMarks('z1').map(h => h.sign * h.flat!), [-1], 'saved, still marked');
    f.aria.refillResources();
    await withDice(0.999, () => cast('Mind Sliver', ['z1']));
    assert.strictEqual(harpyMarks('z1').length, 1, 'a second cast replaces, not stacks');
    f.aria.refillResources();
    await withDice(0.999, () => cast('Mind Sliver', ['z2']));
    assert.strictEqual(harpyMarks('z2').length, 0, 'an ally is never marked');
    await beginTurn(idOf('Aria'), 2, true);
    assert.strictEqual(harpyMarks('z1').length, 0, "gone at the start of the caster's next turn");
    await dropHarpy();
    f.aria.refillResources();
    await withDice(0.999, () => cast('Mind Sliver', ['z1']));
    assert.strictEqual(harpyMarks('z1').length, 0, 'no wand, no mark');
    f.teardown();
  });

  check('Mimic Pseudopod: Fire Bolt cast as Cold lands on a fire-immune target; a type its tier has not unlocked stays Fire', async () => {
    await holdMimic(60);
    const f = fight({ z1: { gx: 4, gy: 5 } });
    getStateEngine(SLUG).register(new DamageResistanceHook({ id: 'test:fire-immune:z1', ownerId: 'z1', source: 'Test', damageType: 'Fire', mode: 'immunity' }));
    dealtTypes.length = 0;
    await withDice(0.9, () => boltAs('z1', 'Cold'));
    assert.ok(f.z.z1!.creature!.currentHp < 100, 'cold gets past the fire immunity');
    assert.strictEqual(dealtTypes.at(-1)?.toLowerCase(), 'cold');
    const hp = f.z.z1!.creature!.currentHp;
    f.aria.refillResources();
    await withDice(0.9, () => boltAs('z1', 'Force'));
    assert.strictEqual(f.z.z1!.creature!.currentHp, hp, 'Force is locked at a normal wand: still Fire, still immune');
    await dropMimic();
    f.aria.refillResources();
    await withDice(0.9, () => boltAs('z1', 'Cold'));
    assert.strictEqual(f.z.z1!.creature!.currentHp, hp, 'without the wand the pick means nothing');
    f.teardown();
  });

  check('Mimic Pseudopod: Create Bonfire cast as Lightning leaves a lightning fire on the ground', async () => {
    await holdMimic(60);
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0, () => cast('Create Bonfire', ['z1'], { originGx: 5, originGy: 5, chosenDamageType: 'Lightning' }));
    const cell = dungeon.hazardCells?.find(h => h.saveEffect);
    assert.strictEqual(cell?.saveEffect?.damageType, 'Lightning', 'the lingering burn keeps the chosen type');
    await breakConcentration(SLUG, idOf('Aria'));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, conditions: [] }));
    await dropMimic();
    f.teardown();
  });
});
