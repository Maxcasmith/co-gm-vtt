import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { Encounter } from '@/domain/encounter.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { getCharacter } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { IllusionTagHook } from '@/combat/stateEngine/hooks/IllusionTagHook.ts';
import { addPlayersToFight } from '@/combat/runtime/lifecycle.ts';
import { hookAttackModeSources } from '@/combat/stateEngine/attackModeSources.ts';
import { getWorldTimeSecs, sweepGameTimeExpiries } from '@/combat/runtime/environment.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { SLUG, aria, bootFixture, cast, castAt, check, conditionsOf, dungeon, fight, hasCondition, hasHookOf, hpOf, idOf, plainSwing, resetSlots, rolls, shutdownFixture, sleep, slotsUsed, spellOf, spent, startRound, stats, swings, sword, told, weak, withDice } from '@/spells/fixture.ts';

describe('Level 1 divination', () => {
  beforeAll(async () => {
    await bootFixture('level1-divination');
  });
  afterAll(shutdownFixture);
  check("Hunter's Mark: a Bonus Action; +1d6 Force on every attack roll that hits the marked creature (weapon or spell), none on others; moves free only once it is down; ends with concentration; 1 hour, 8 hours from a 3rd-level slot", async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }); startRound(f);
    await cast("Hunter's Mark", ['z1']);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'it costs a Bonus Action');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    f.aria.refillResources();
    const before = hpOf(f, 'z1');
    await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(before - hpOf(f, 'z1'), 5 + 4, 'a longsword d8 (5) plus the mark d6 (4)');
    f.aria.refillResources();
    const other = hpOf(f, 'z2');
    await withDice(0.5, () => plainSwing('z2'));
    assert.strictEqual(other - hpOf(f, 'z2'), 5, 'an unmarked creature takes only the sword');
    f.aria.refillResources();
    const sparks = hpOf(f, 'z1');
    await withDice(0.5, async () => { aria.emit('combat:spell:attack', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Fire Bolt'), slotLevel: 0, targetIds: ['z1'] }); await sleep(1500); });
    assert.strictEqual(sparks - hpOf(f, 'z1'), 6 + 6 + 4, 'a spell attack roll that hits adds it too');
    f.aria.refillResources();
    await cast("Hunter's Mark", ['z2']);
    assert.ok(hasHookOf(idOf('Aria'), 'onHitBonusDamage'), 'still marking');
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'z1 is still on its feet: the mark does not move and nothing is spent');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await applyDamageToCreature(SLUG, 'z1', 100, { sourceId: idOf('Aria') }); await sleep(300);
    await cast("Hunter's Mark", ['z2']);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'moving it is free');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'but costs the Bonus Action');
    f.aria.refillResources();
    const moved = hpOf(f, 'z2');
    await withDice(0.5, () => plainSwing('z2'));
    assert.strictEqual(moved - hpOf(f, 'z2'), 5 + 4, 'the new mark pays out on z2');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.ok(!hasHookOf(idOf('Aria'), 'onHitBonusDamage'), 'the bonus ends with the concentration');
    f.teardown();
    const g = fight({ z1: { gx: 3, gy: 5 } });
    const lasts = async (slot: number) => {
      await resetSlots(); g.aria.refillResources();
      const t0 = await getWorldTimeSecs(SLUG);
      await castAt("Hunter's Mark", ['z1'], slot);
      const link = (await getCharacter(SLUG, idOf('Aria')))!.conditions?.find(x => x.name === 'Concentrating')?.concentration;
      await breakConcentration(SLUG, idOf('Aria'));
      return link!.expiresAtSecs! - t0;
    };
    assert.strictEqual(await lasts(1), 3600, 'a 1st-level slot: 1 hour');
    assert.strictEqual(await lasts(3), 8 * 3600, 'a 3rd-level slot: 8 hours');
    await resetSlots(); g.teardown();
  });


  check("Hunter's Mark: a Ranger's cast spends a Favored Enemy use instead of a slot, and is not free when the uses are gone", async () => {
    const was = (await getCharacter(SLUG, idOf('Aria')))!;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, class: 'Ranger', classes: [{ class: 'Ranger', level: 5 }], level: 5, resourceUses: {} } as Character));
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await cast("Hunter's Mark", ['z1']);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.resourceUses?.favoredEnemy, 2, 'one of three Favored Enemy uses');
    await breakConcentration(SLUG, idOf('Aria'));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, resourceUses: { favoredEnemy: 0 } }));
    f.aria.refillResources();
    await cast("Hunter's Mark", ['z1']);
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'out of uses: it costs a slot');
    await breakConcentration(SLUG, idOf('Aria'));
    await updateCharacter(SLUG, idOf('Aria'), () => was);
    await resetSlots(); f.teardown();
  });


  check('Gift of Alacrity: the touched creature adds 1d8 to its initiative roll (and only it), for 8 hours of world time', async () => {
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    await withDice(0, () => castAt('Gift of Alacrity', [idOf('Bex')], 1));
    assert.ok(hasHookOf(idOf('Bex'), 'rollModifierInitiative'), 'the die is on Bex');
    assert.ok(!hasHookOf(idOf('Aria'), 'rollModifierInitiative'), 'not on the caster');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    const lines = (e: Encounter, c: Character, n: string) => (addPlayersToFight(SLUG, e, [c], [n])[0]!.initiativeRoll?.modifiers ?? []).map(m => `${m.label}:${m.value}`);
    await withDice(0.999, async () => {
      assert.ok(lines(new Encounter(SLUG), bex, 'Bex').includes('Gift of Alacrity (d8):8'), 'rolled fresh into her initiative: a natural 8');
    });
    await withDice(0.999, async () => {
      assert.ok(!lines(new Encounter(SLUG), (await getCharacter(SLUG, idOf('Aria')))!, 'Aria').some(l => l.startsWith('Gift')), 'the caster rolls plain initiative');
    });
    const gift = getStateEngine(SLUG).getHooksOwnedBy(idOf('Bex'), 'rollModifierInitiative')[0]!;
    sweepGameTimeExpiries(SLUG, (await getWorldTimeSecs(SLUG)) + 8 * 3600 - 60);
    assert.ok(getStateEngine(SLUG).has(gift.id), 'still there a minute before the 8 hours are up');
    sweepGameTimeExpiries(SLUG, (await getWorldTimeSecs(SLUG)) + 8 * 3600 + 1);
    assert.ok(!getStateEngine(SLUG).has(gift.id), 'and it runs out after 8 hours');
    await resetSlots();
  });


  check('Beast Bond: only a Beast with Intelligence 3 or less; the beast has Advantage against a creature within 5 ft of you while you and it see each other', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 }, z3: { gx: 4, gy: 5 } }, true, {}, { allies: ['z1', 'z2', 'z3'], types: { z1: 'Beast', z2: 'Beast', z3: 'Humanoid' } }); startRound(f);
    f.z.z2!.creature!.stats = { ...weak, int: 10 };
    await withDice(0.5, () => castAt('Beast Bond', ['z2'], 1));
    await withDice(0.5, () => castAt('Beast Bond', ['z3'], 1));
    assert.ok(!hasHookOf('z2', 'grantAdvantageSelf') && !hasHookOf('z3', 'grantAdvantageSelf'), 'a clever beast and a non-Beast are refused');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'with nothing spent');
    await withDice(0.5, () => castAt('Beast Bond', ['z1'], 1));
    assert.ok(hasHookOf('z1', 'grantAdvantageSelf'), 'the link is on the beast');
    assert.ok(await hasCondition(idOf('Aria'), 'Concentrating'));
    const z = f.z.z1!;
    const bite = async (victimId: string) => hookAttackModeSources(getStateEngine(SLUG), 'z1', victimId, 'weapon').map(m => `${m.label}:${m.sign}`);
    assert.deepStrictEqual(await bite(idOf('Bex')), ['Beast Bond:1'], 'Bex stands next to Aria: Advantage');
    dungeon.positions!.Bex = { gx: 9, gy: 5 };
    assert.deepStrictEqual(await bite(idOf('Bex')), [], 'across the room from her: none');
    dungeon.positions!.Bex = { gx: 2, gy: 6 };
    const wall = dungeon.cells![5]![2]!; dungeon.cells![5]![2] = 0;
    dungeon.positions!.z1 = { gx: 0, gy: 5 };
    const behind = dungeon.cells![5]![1]!; dungeon.cells![5]![1] = 0;
    assert.deepStrictEqual(await bite(idOf('Bex')), [], 'the beast cannot see her: the link is not active');
    dungeon.cells![5]![2] = wall; dungeon.cells![5]![1] = behind; dungeon.positions!.z1 = { gx: 3, gy: 5 };
    await withDice(0.5, async () => { await resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.bex!, dungeon.positions!, dungeon.positions!.Bex); await sleep(300); });
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'advantage', 'a real bite is rolled with it');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.ok(!hasHookOf('z1', 'grantAdvantageSelf'), 'it ends with the concentration');
    await resetSlots(); f.teardown();
  });


  check('Detect Evil and Good: Aberration, Celestial, Elemental, Fey, Fiend and Undead within 30 ft, not through a wall; Concentration; the others are not sensed', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 4, gy: 6 }, z3: { gx: 14, gy: 5 }, z4: { gx: 2, gy: 9 } }, false, {}, { types: { z1: 'Undead', z2: 'Humanoid', z3: 'Fiend', z4: 'Fey' } }); startRound(f);
    told.length = 0;
    await castAt('Detect Evil and Good', [idOf('Aria')], 1);
    const said = told.find(t => t.startsWith('Detect Evil and Good')) ?? '';
    assert.ok(said.includes('Undead (z1), 15 ft east'), said);
    assert.ok(said.includes('Fey (z4), 20 ft south'), said);
    assert.ok(!said.includes('z2') && !said.includes('z3'), 'a Humanoid is not sensed, nor a Fiend 60 ft off');
    assert.ok(await hasCondition(idOf('Aria'), 'Concentrating'));
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    dungeon.cells![5]![3] = 0; told.length = 0;
    await castAt('Detect Evil and Good', [idOf('Aria')], 1);
    assert.ok(!(told.find(t => t.startsWith('Detect Evil and Good')) ?? '').includes('z1'), 'a wall between hides it');
    dungeon.cells![5]![3] = 1;
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
    // Out of a fight it reads the creatures placed in the dungeon.
    dungeon.entities = [{ id: 'ghoul', type: 'creature', name: 'Ghoul', x: 6, y: 5, discovered: false, statBlock: { id: 'ghoul', name: 'Ghoul', creatureType: 'Undead', cr: 1, hp: 20, ac: 10, speed: 30, stats: weak, attacks: [] } } as never];
    dungeon.positions = { Aria: { gx: 2, gy: 5 } }; told.length = 0;
    await castAt('Detect Evil and Good', [idOf('Aria')], 1);
    assert.ok((told.find(t => t.startsWith('Detect Evil and Good')) ?? '').includes('Undead (Ghoul), 20 ft east'), 'a placed Ghoul, out of a fight');
    dungeon.entities = [];
    await resetSlots();
  });


  check('Detect Magic: creatures within 30 ft with a spell on them, and the school; Detect Poison and Disease: creatures that attack with poison; nothing is invented', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 5, gy: 5 }, z3: { gx: 14, gy: 5 } }, true); startRound(f);
    f.z.z2!.creature!.attacks = [{ name: 'Sting', bonus: 4, damage: '1d4', damageType: 'Poison' }];
    await withDice(0, () => cast('Bless', [idOf('Bex')])); // an ongoing Abjuration... Enchantment spell on Bex
    f.aria.refillResources(); await breakConcentration(SLUG, idOf('Aria'));
    getStateEngine(SLUG).register(new IllusionTagHook({ ownerId: 'z1', source: 'Disguise Self', kind: 'illusionTag', tagName: 'Disguised', dc: 12 }));
    getStateEngine(SLUG).register(new IllusionTagHook({ ownerId: 'z2', source: 'Rage', kind: 'illusionTag', tagName: 'x', dc: 1 })); // a class feature's hook is not a spell
    told.length = 0;
    await castAt('Detect Magic', [idOf('Aria')], 1);
    const magic = told.find(t => t.startsWith('Detect Magic')) ?? '';
    assert.ok(magic.includes('magic on z1 (Illusion)'), magic);
    assert.ok(!magic.includes('z2') && !magic.includes('z3'), 'creatures with no spell on them are not sensed');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources(); told.length = 0;
    await castAt('Detect Poison and Disease', [idOf('Aria')], 1);
    const poison = told.find(t => t.startsWith('Detect Poison and Disease')) ?? '';
    assert.ok(poison.includes('poisonous creature (z2)'), poison);
    assert.ok(!poison.includes('z1') && !poison.includes('z3'), 'only the one that attacks with poison');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources(); told.length = 0;
    getStateEngine(SLUG).unregisterBySource('z1', 'Disguise Self'); getStateEngine(SLUG).unregisterBySource('z2', 'Rage');
    await castAt('Detect Magic', [idOf('Aria')], 1);
    assert.ok((told.find(t => t.startsWith('Detect Magic')) ?? '').includes('nothing within 30 feet'), 'a plain room: nothing');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
  });


  check('Identify: touching a creature tells you which ongoing spells affect it; Comprehend Languages and Speak with Animals are narrative casts that spend a slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    getStateEngine(SLUG).register(new IllusionTagHook({ ownerId: 'z1', source: 'Disguise Self', kind: 'illusionTag', tagName: 'Disguised', dc: 12 }));
    told.length = 0;
    await castAt('Identify', ['z1'], 1);
    assert.ok(told.some(t => t.startsWith('Identify') && t.includes('z1 is affected by Disguise Self')), told.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    getStateEngine(SLUG).unregisterBySource('z1', 'Disguise Self');
    await resetSlots(); f.aria.refillResources(); told.length = 0;
    await castAt('Identify', ['z1'], 1);
    assert.ok(told.some(t => t.includes('no ongoing spell is affecting z1')), 'a clean creature');
    await resetSlots(); f.aria.refillResources(); told.length = 0;
    await castAt('Identify', [idOf('Aria')], 1); // what the sheet's one click sends for a narrative spell
    assert.ok(told.some(t => t.includes('no ongoing spell is affecting Aria')), 'cast on yourself: it reads you');
    for (const name of ['Comprehend Languages', 'Speak with Animals']) {
      await resetSlots(); f.aria.refillResources();
      await castAt(name, [idOf('Aria')], 1);
      assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], `${name} spends a slot`);
      assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'and changes nothing');
    }
    await resetSlots(); f.teardown();
  });


});
