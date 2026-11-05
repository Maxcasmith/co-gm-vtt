import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine, pendingWeaponBonuses } from '@/state.ts';
import { walkParticipant } from '@/combat/runtime/movement.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { fearBlocks, frightenedModeSources } from '@/combat/runtime/fear.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { CORED_WANDS } from 'shared';
import { resolveSpellCast } from '@/effects.ts';
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, aria, armed, blocked, bootFixture, cast, castAt, check, clearWall, conditionsOf, creatureHit, dungeon, endTurn, fight, hasCondition, hpOf, idOf, plainSwing, resetSlots, shutdownFixture, sleep, slotsUsed, spellAttackAt, spellOf, spent, startRound, sword, withDice, withWall } from '@/spells/fixture.ts';

describe('Level 1 necromancy', () => {
  beforeAll(async () => {
    await bootFixture('level1-necromancy');
  });
  afterAll(shutdownFixture);
  check('Cause Fear: a failed Wis save is Frightened of you (not a Construct or Undead); it ends on a save at the end of the creature\'s turn and with your concentration', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 7, gy: 5 }, z3: { gx: 8, gy: 5 } }, false, {}, { types: { z2: 'Undead', z3: 'Construct' } }); startRound(f);
    const again = async (target: string, dice: number) => { await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources(); await withDice(dice, () => castAt('Cause Fear', [target], 1)); };
    await again('z1', 0);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Frightened']);
    assert.ok(await hasCondition(idOf('Aria'), 'Concentrating'));
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0]);
    await again('z2', 0); await again('z3', 0);
    assert.deepStrictEqual([conditionsOf(f, 'z2'), conditionsOf(f, 'z3')], [[], []], 'an Undead and a Construct are immune');
    await again('z1', 0);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Frightened']);
    await withDice(0, () => endTurn('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Frightened'], 'a failed save at the end of its turn keeps it');
    await withDice(0.999, () => endTurn('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'a save at the end of its turn ends it');
    await again('z1', 0);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Frightened']);
    await breakConcentration(SLUG, idOf('Aria'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'gone with the concentration');
    await again('z1', 0.999);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'a passed save does nothing');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
  });


  check('Cause Fear: Disadvantage on its attacks and checks only while you are in sight; it cannot willingly step closer to you (AI and a dragged token)', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    // Another effect's hook on it (a Poisoned from Ray of Sickness) is not fear: no source, no Disadvantage from it, no limit on walking.
    await registerSpellHooks(getStateEngine(SLUG), spellOf('Ray of Sickness').combat!.hooks!, 'Ray of Sickness', { ownerId: 'z1', casterId: idOf('Aria'), casterLevel: 5, slotLevel: 1, currentRound: 1, dc: 13, currentWorldTimeSecs: 0 });
    assert.deepStrictEqual(frightenedModeSources(SLUG, 'z1'), [], 'a Poisoned creature is not Frightened');
    assert.strictEqual(fearBlocks(SLUG, 'z1', { gx: 5, gy: 5 }), undefined, 'and may walk up to Aria');
    getStateEngine(SLUG).unregisterBySource('z1', 'Ray of Sickness');
    await withDice(0, () => castAt('Cause Fear', ['z1'], 1));
    await creatureHit(f, 'z1', 'disadvantage');
    assert.deepStrictEqual(frightenedModeSources(SLUG, idOf('Aria')).map(m => m.label), [], 'the one it fears has no such penalty');
    // A wall between you and it: the fear is out of sight.
    const wall = dungeon.cells![5]![4]!; dungeon.cells![5]![4] = 0;
    assert.deepStrictEqual(frightenedModeSources(SLUG, 'z1'), [], 'out of line of sight, no Disadvantage');
    dungeon.cells![5]![4] = wall;
    assert.strictEqual(frightenedModeSources(SLUG, 'z1').length, 1, 'and back in sight it returns');
    // Movement: closer is refused, farther is fine.
    assert.ok(fearBlocks(SLUG, 'z1', { gx: 5, gy: 5 }), 'a step toward Aria is refused');
    assert.strictEqual(fearBlocks(SLUG, 'z1', { gx: 7, gy: 5 }), undefined, 'a step away is fine');
    const end = await walkParticipant(SLUG, f.z.z1!, { gx: 6, gy: 5 }, 'approach', dungeon.positions!.Aria!, 30, 5, undefined);
    assert.strictEqual(end.gx, 6, 'the AI will not walk up to her');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.teardown();
  });


  check('Cause Fear: a frightened player cannot drag their token closer to the source, and can step away', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await registerSpellHooks(getStateEngine(SLUG), spellOf('Cause Fear').combat!.hooks!, 'Cause Fear', { ownerId: idOf('Aria'), casterId: 'z1', casterLevel: 5, slotLevel: 1, currentRound: 1, dc: 13, currentWorldTimeSecs: 0 });
    await applyCondition(SLUG, idOf('Aria'), 'Frightened', undefined);
    const check1 = await rollSkillCheck(SLUG, idOf('Aria'), 'Athletics', 10);
    assert.strictEqual(check1.breakdown?.mode, 'disadvantage', 'ability checks too, while it is in sight');
    aria.emit('token:move', { tokenId: 'Aria', gx: 4, gy: 5 }); await sleep(500);
    assert.deepStrictEqual(dungeon.positions!.Aria, { gx: 2, gy: 5 }, 'closer to the zombie: refused');
    aria.emit('token:move', { tokenId: 'Aria', gx: 1, gy: 5 }); await sleep(500);
    assert.deepStrictEqual(dungeon.positions!.Aria, { gx: 1, gy: 5 }, 'away: allowed');
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    getStateEngine(SLUG).unregisterBySource(idOf('Aria'), 'Cause Fear');
    await resetSlots(); f.teardown();
  });


  check('Cause Fear: one more creature per slot level above 1st, all within 30 ft of each other; further apart is refused with nothing spent', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 8, gy: 5 }, z3: { gx: 10, gy: 5 }, z4: { gx: 14, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Cause Fear', ['z1', 'z2'], 1));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Frightened'], []], 'a 1st-level slot: one target');
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Cause Fear', ['z1', 'z2'], 2));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z2')], [['Frightened'], ['Frightened']], 'a 2nd-level slot: two');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, idOf('Aria')); await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Cause Fear', ['z1', 'z4'], 2));
    assert.deepStrictEqual([conditionsOf(f, 'z1'), conditionsOf(f, 'z4')], [[], []], '40 ft apart: refused');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'and nothing spent');
    await resetSlots(); f.teardown();
  });


  check('False Life: 2d4+4 temporary Hit Points, +5 per slot level; a smaller grant never lowers what you have; cast outside a fight it is on your sheet for the next one', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('False Life', [idOf('Aria')], 1));
    assert.strictEqual(f.aria.tempHp, 6, '2d4 (1+1) + 4');
    f.aria.refillResources();
    await withDice(0, () => castAt('False Life', [idOf('Aria')], 3));
    assert.strictEqual(f.aria.tempHp, 16, 'a 3rd-level slot: 2 + 14');
    f.aria.refillResources();
    await withDice(0, () => castAt('False Life', [idOf('Aria')], 1));
    assert.strictEqual(f.aria.tempHp, 16, 'the smaller grant is not added or swapped in');
    assert.deepStrictEqual(await slotsUsed(), [2, 0, 1], 'a slot each cast');
    await resetSlots(); f.teardown();
    await withDice(0, () => castAt('False Life', [idOf('Aria')], 2));
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.tempHp, 11, 'out of a fight: 2 + 9, on the sheet');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await resetSlots();
  });


  check('False Life through a held Wraith Ash wand: 1 more Temporary HP, in a fight and out of one; any other necromancy cast gives 1', async () => {
    const wraith = CORED_WANDS.find(w => w.wandCore === 'wraith')!;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, tempHp: 0, inventory: [...(c.inventory ?? []), wraith], equipment: { ...c.equipment, offHand: wraith.id } }));
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    f.aria.tempHp = 0;
    await withDice(0, () => castAt('False Life', [idOf('Aria')], 1));
    assert.strictEqual(f.aria.tempHp, 7, '2d4 (1+1) + 4, +1 from the wand');
    await resetSlots(); f.teardown();
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, tempHp: 0 }));
    await withDice(0, () => castAt('False Life', [idOf('Aria')], 1));
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.tempHp, 7, 'out of a fight too');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, tempHp: 0 }));
    await resolveSpellCast(SLUG, 'Aria', 'Chill Touch');
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.tempHp, 1, 'any necromancy cast out of a fight: 1 Temporary HP');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, tempHp: 0, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== wraith.id) }));
    await resetSlots();
  });


  check('Inflict Wounds: 2d10 Necrotic on a failed Con save, half on a save, +1d10 per slot level', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Inflict Wounds', ['z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 2, 'a failed save: 2d10, every die 1');
    f.aria.refillResources();
    await withDice(0.999, () => castAt('Inflict Wounds', ['z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 2 - 10, 'a save: half of 2d10 (10 + 10)');
    f.aria.refillResources();
    await withDice(0, () => castAt('Inflict Wounds', ['z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 2 - 10 - 4, 'a 3rd-level slot: 4d10');
    await resetSlots(); f.teardown();
  });


  check('Ray of Sickness: a ranged spell attack for 2d8 Poison (+1d8 per level); a hit leaves it Poisoned until the end of YOUR next turn, a miss does nothing', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0.5, () => spellAttackAt('Ray of Sickness', ['z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 10, '2d8, every die 5');
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Poisoned']);
    await creatureHit(f, 'z1', 'disadvantage');
    await endTurn(idOf('Aria'), 1, true);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Poisoned'], 'still sick: "your NEXT turn"');
    await endTurn('z1', 1);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Poisoned'], 'its own turn ending is not the clock');
    await endTurn(idOf('Aria'), 2, true);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'recovered');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => spellAttackAt('Ray of Sickness', ['z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 10, 'a natural 1 misses');
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'no Poisoned on a miss');
    await resetSlots(); f.aria.refillResources();
    await withDice(0.5, () => spellAttackAt('Ray of Sickness', ['z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 10 - 20, 'a 3rd-level slot: 4d8');
    await resetSlots(); f.teardown();
  });


  check('Wrathful Smite: waits for a Melee weapon hit (a ranged one does not use it up), +1d6 Necrotic per level, a failed Wis save is Frightened until it saves at the end of its turn', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Wrathful Smite', [idOf('Aria')], 2));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'arming spends no slot');
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1', { ...sword, range: 80, properties: ['ammunition'] }));
    assert.ok(armed(), 'a ranged hit does not spend it');
    f.aria.refillResources();
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(!armed(), 'a melee hit does');
    assert.strictEqual(hit.bonusDamage, 8, 'a 2nd-level slot: 2d6, every die 4');
    assert.deepStrictEqual(conditionsOf(f, 'z1'), ['Frightened'], 'failed save');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'the hit spent the 2nd-level slot');
    await withDice(0.999, () => endTurn('z1'));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'and a save ends it');
    pendingWeaponBonuses.delete(SLUG); await resetSlots(); f.teardown();
  });

  check('Frightened: every step of a route is held to "no closer", not just where it ends — a detour that closes in and backs off is refused', async () => {
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await registerSpellHooks(getStateEngine(SLUG), spellOf('Cause Fear').combat!.hooks!, 'Cause Fear', { ownerId: idOf('Aria'), casterId: 'z1', casterLevel: 5, slotLevel: 1, currentRound: 1, dc: 13, currentWorldTimeSecs: 0 });
    await applyCondition(SLUG, idOf('Aria'), 'Frightened', undefined);
    const detour = [{ gx: 3, gy: 4 }, { gx: 2, gy: 3 }]; // 6 → 5 → 6 cells from the zombie: ends no closer than it began
    assert.strictEqual(fearBlocks(SLUG, idOf('Aria'), { gx: 2, gy: 3 }), undefined, 'the destination alone is no closer');
    assert.ok(fearBlocks(SLUG, idOf('Aria'), { gx: 2, gy: 3 }, detour)?.includes('closer'), 'but the route steps closer on the way');
    assert.strictEqual(fearBlocks(SLUG, idOf('Aria'), { gx: 1, gy: 3 }, [{ gx: 1, gy: 4 }, { gx: 1, gy: 3 }]), undefined, 'a route that never closes in is fine');
    withWall([[0, 4], [1, 4], [2, 4]]); // a wall across the straight way forces the detour through (3,4)
    blocked.length = 0;
    aria.emit('token:move', { tokenId: 'Aria', gx: 2, gy: 3 }); await sleep(500);
    assert.deepStrictEqual(dungeon.positions!.Aria, { gx: 2, gy: 5 }, 'the dragged move is refused');
    assert.ok(blocked.some(b => b.startsWith('Frightened')), 'for the fear, not the wall');
    clearWall([[0, 4], [1, 4], [2, 4]]);
    getStateEngine(SLUG).unregisterBySource(idOf('Aria'), 'Cause Fear');
    await resetSlots(); f.teardown();
  });
});
