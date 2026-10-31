import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Spell, SpellAcEffect } from 'shared';
import { CORED_WANDS, LeatherArmour, Shield, aiCastRoute, calcACBreakdown } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { getStateEngine, pendingWeaponBonuses } from '@/state.ts';
import { Participant, Round } from '@/domain/encounter.ts';
import { ReactionOfferHook } from '@/combat/stateEngine/hooks/ReactionOfferHook.ts';
import { checkTrapAt } from '@/combat/runtime/traps.ts';
import { executeDirective } from '@/combat/tactics/executionLoop.ts';
import { areaPlan, scoreDirective } from '@/combat/tactics/scorer.ts';
import { effectiveSpeedFor } from '@/combat/runtime/statusEffects.ts';
import { getCharacter } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { endCombat } from '@/combat/runtime/lifecycle.ts';
import { SLUG, absorbed, answerReaction, aria, armed, attackAt, bootFixture, cast, chats, check, clearWall, creatureAttack, dungeon, fight, hpOf, idOf, plainSwing, resetSlots, rolls, rope, setLevel, shutdownFixture, sleep, slotsUsed, spellOf, spent, swings, swingsSpell, sword, told, turnOf, vfxCasts, withDice, withWall } from '@/spells/fixture.ts';

describe('Level 1 abjuration', () => {
  beforeAll(async () => {
    await bootFixture('level1-abjuration');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);
  check('Armor of Agathys: temp HP and cold retaliation both scale with the slot; ranged hits get nothing; it ends when the temp HP is gone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await cast('Armor of Agathys', [idOf('Aria')], { slotLevel: 3 });
    assert.strictEqual(f.aria.tempHp, 15, 'a level 3 slot: 15 temporary Hit Points');
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, 'a melee hit costs the attacker 15 Cold (5 per level)');
    const tempLeft = f.aria.tempHp;
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Bolt', bonus: 20, damage: '1d4', range: 60 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, 'a ranged attack roll is not answered');
    assert.ok(f.aria.tempHp < tempLeft);
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Big Bolt', bonus: 20, damage: '4d10', range: 60 })); // 24: strips the 12 left
    assert.strictEqual(f.aria.tempHp, 0);
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'retaliateDamage'), 'the spell ended with the temp HP');
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, 'so a later melee hit gets no retaliation');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); await resetSlots(); f.teardown();
  });


  check('Absorb Elements: resistance to the type, and a melee hit on your NEXT turn adds the dice — upcast adds a d6, a ranged hit does not use it', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    f.enc.rounds.push(new Round(1));
    await absorbed(f);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'damageResistance'), 'resistance to Fire');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'the level 2 slot was spent');
    const armed = pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')];
    assert.ok(armed?.requiresMeleeHit && armed.validOnRound === 2, 'armed for her next turn, melee only');
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1')); // still round 1: not her next turn
    assert.ok(pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'this round does not use it up');
    f.enc.rounds.push(new Round(2)); f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1', { ...sword, range: 80, properties: ['ammunition'] }));
    assert.ok(pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'a ranged hit does not use it up');
    f.aria.refillResources();
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(hit.bonusDamage, 8, 'level 2: 2d6 extra, every die 4');
    assert.strictEqual(hit.bonusDamageType, 'Fire', 'of the triggering type');
    assert.ok(!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'and the spell ends');
    pendingWeaponBonuses.delete(SLUG); await resetSlots(); await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); f.teardown();
  });


  check('Absorb Elements: not used by the next turn, it is gone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    f.enc.rounds.push(new Round(1));
    await absorbed(f);
    f.enc.rounds.push(new Round(2)); f.enc.rounds.push(new Round(3)); f.aria.refillResources();
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(!hit.bonusSpellName, 'two rounds on, the stored energy has gone');
    assert.ok(!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')]);
    await resetSlots(); await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); f.teardown();
  });


  check('Alarm: sounds for any creature entering the watched area, every time, but not for the caster or allies; it is gone when the spell runs out', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } });
    await cast('Alarm', [], { originGx: 6, originGy: 5 });
    const trap = () => dungeon.entities.find(e => e.type === 'trap' && e.name === 'Alarm');
    assert.ok(trap(), 'placed');
    assert.ok(trap()!.expiresAtSecs, 'with an 8-hour life');
    chats.length = 0;
    await checkTrapAt(SLUG, 7, 6, 'z1', 'z1', false); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 1, 'an enemy steps in: the caster is told');
    assert.ok(trap(), 'and it is still there');
    await checkTrapAt(SLUG, 6, 5, 'z1', 'z1', false); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 2, 'every time');
    await checkTrapAt(SLUG, 6, 5, idOf('Aria'), 'Aria', true); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 2, 'the caster does not set it off');
    await checkTrapAt(SLUG, 13, 9, 'z1', 'z1', false); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 2, 'outside the area: nothing');
    trap()!.expiresAtSecs = 1; // the spell has run out
    await checkTrapAt(SLUG, 6, 5, 'z1', 'z1', false); await sleep(200);
    assert.strictEqual(chats.filter(c => c.includes('Alarm')).length, 2, 'expired: silent');
    assert.ok(!trap(), 'and removed');
    dungeon.entities = []; await resetSlots(); f.teardown();
  });


  check('Snare: a Small to Large creature that fails the save is Restrained with an end-of-turn Dex save; Huge ones never set it off', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 9, gy: 6 } }, false, { z2: 'Huge' });
    await cast('Snare', [], { originGx: 3, originGy: 5 });
    const trap = () => dungeon.entities.find(e => e.type === 'trap' && e.name === 'Snare');
    assert.ok(trap(), 'placed');
    assert.ok((await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.name === 'Rope')!.quantity === 4, 'the rope is consumed');
    await withDice(0, () => checkTrapAt(SLUG, 3, 5, 'z2', 'z2', false));
    assert.ok(trap(), 'a Huge creature does not spring it');
    await withDice(0, () => checkTrapAt(SLUG, 3, 5, 'z1', 'z1', false));
    assert.ok(!trap(), 'a Large or smaller one does');
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'), 'restrained');
    await withDice(0, () => getStateEngine(SLUG).trigger('afterTurn', turnOf('z1') as never)); // end of its turn: a failed Dex save
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'), 'a failed save leaves it hanging');
    await withDice(0.999, () => getStateEngine(SLUG).trigger('afterTurn', turnOf('z1') as never));
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'), 'a successful one frees it');
    dungeon.entities = []; await resetSlots(); f.teardown();
  });


  check('Snare: an Intelligence (Arcana) check against the spell save DC frees the creature', async () => {
    const f = fight({ z1: { gx: 9, gy: 5 } });
    await cast('Snare', [], { originGx: 3, originGy: 5 });
    await withDice(0, () => checkTrapAt(SLUG, 3, 5, 'z1', 'z1', false));
    const hook = getStateEngine(SLUG).getHooksOwnedBy('z1', 'recurringDamage')[0] as unknown as { attemptEscape: (e: unknown) => Promise<{ succeeded: boolean } | null> };
    const failed = await withDice(0, () => hook.attemptEscape(getStateEngine(SLUG)));
    assert.strictEqual(failed?.succeeded, false);
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'));
    const freed = await withDice(0.999, () => hook.attemptEscape(getStateEngine(SLUG)));
    assert.strictEqual(freed?.succeeded, true);
    assert.ok(!f.z.z1!.creature!.conditions.some(c => c.name === 'Restrained'));
    dungeon.entities = []; await resetSlots(); f.teardown();
  });


  check('Cure Wounds and Healing Word: 2d8 / 2d4 + modifier, plus one die set per slot level above 1', async () => {
    const f = fight({}, true);
    f.bex!.currentHp = 1;
    await withDice(0.5, () => cast('Cure Wounds', [idOf('Bex')], { slotLevel: 3 }));
    assert.strictEqual(f.bex!.currentHp, 1 + 6 * 5 + 3, 'level 3: 6d8 (5 each) + Int 3');
    f.bex!.currentHp = 1; f.aria.refillResources();
    await withDice(0.5, () => cast('Healing Word', [idOf('Bex')], { slotLevel: 2 }));
    assert.strictEqual(f.bex!.currentHp, 1 + 4 * 3 + 3, 'level 2: 4d4 (3 each) + Int 3');
    f.bex!.currentHp = 40; await resetSlots(); f.teardown();
  });


  check('Mage Armor: base AC 13 + Dex while unarmored, and nothing once armor is worn', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const acNow = async () => { await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d1' })); return (swings.at(-1) as { ac: number }).ac; };
    const before = await acNow();
    await cast('Mage Armor', [idOf('Aria')]);
    assert.strictEqual(await acNow(), 13, `base 13 + Dex 0 (was ${before})`);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...c.stats, dex: 22 } }));
    assert.strictEqual(await acNow(), 19, 'base 13 + Dex 6');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...c.stats, dex: 10 } }));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), { ...new LeatherArmour(), id: 'leather' }], equipment: { ...c.equipment, body: 'leather' } }));
    assert.strictEqual(await acNow(), 11, 'in leather armour (11 + Dex 0) the spell adds nothing');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== 'leather'), currentHp: 40 }));
    await resetSlots(); f.teardown();
  });


  check('Mage Armor: an 8-hour spell outlasts the fight it was cast in', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await cast('Mage Armor', [idOf('Aria')]);
    await endCombat(SLUG, f.enc);
    assert.ok(getStateEngine(SLUG).hasHookFromSource(idOf('Aria'), 'Mage Armor'), 'still on once the fight is over');
    getStateEngine(SLUG).unregisterBySource(idOf('Aria'), 'Mage Armor');
    await resetSlots();
  });

  check('Mage Armor: cast outside a fight with Dex 22 it is still 19 AC once a fight starts', async () => {
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...c.stats, dex: 22 } }));
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Mage Armor'), slotLevel: 1, targetIds: [] });
    await sleep(1200);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d1' }));
    assert.strictEqual((swings.at(-1) as { ac: number }).ac, 19);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...c.stats, dex: 10 } }));
    await resetSlots(); f.teardown();
  });


  check('Mage Armor: cast outside a fight reaches the sheet (character:acEffects), whose AC sum is the attack\'s — shield and all', async () => {
    const pushes: { characterId: string; effects: SpellAcEffect[] }[] = [];
    aria.on('character:acEffects', p => pushes.push(p));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...c.stats, dex: 16 } }));
    aria.emit('combat:spell:cast', { casterId: idOf('Aria'), casterName: 'Aria', spell: spellOf('Mage Armor'), slotLevel: 1, targetIds: [] });
    await sleep(1200);
    const mine = pushes.filter(p => p.characterId === idOf('Aria')).at(-1);
    assert.deepStrictEqual(mine?.effects, [{ source: 'Mage Armor', set: 13, unarmored: true }], 'the sheet hears of it');
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const swingAc = async () => { await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d1' })); return (swings.at(-1) as { ac: number }).ac; };
    assert.strictEqual(calcACBreakdown((await getCharacter(SLUG, idOf('Aria')))!, mine!.effects).total, await swingAc(), 'the sheet shows what an attacker faces');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), { ...new Shield(), id: 'shield' }], equipment: { ...c.equipment, offHand: 'shield' } }));
    assert.strictEqual(calcACBreakdown((await getCharacter(SLUG, idOf('Aria')))!, mine!.effects).total, await swingAc(), 'and with a shield on, the shield still counts');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...c.stats, dex: 10 }, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== 'shield') }));
    aria.off('character:acEffects');
    await resetSlots(); f.teardown();
  });


  check('Mage Armor: the client targets a player by token NAME, and it must still land on the character (Dex 22 is 19, not 16)', async () => {
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...c.stats, dex: 22 } }));
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await cast('Mage Armor', ['Aria']);
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d1' }));
    assert.strictEqual((swings.at(-1) as { ac: number }).ac, 19);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, stats: { ...c.stats, dex: 10 } }));
    await resetSlots(); f.teardown();
  });


  check('Mage Armor through a held Unicorn Hair wand: base 14, not 13 (a stowed one does nothing)', async () => {
    const unicorn = CORED_WANDS.find(w => w.wandCore === 'unicorn')!;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), unicorn], equipment: { ...c.equipment, offHand: unicorn.id } }));
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const swingAc = async () => { await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d1' })); return (swings.at(-1) as { ac: number }).ac; };
    await cast('Mage Armor', [idOf('Aria')]);
    assert.strictEqual(await swingAc(), 14, 'Dex 10: 13 + 1 from the core');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' } }));
    await resetSlots(); f.aria.refillResources(); // the first cast spent the Action
    await cast('Mage Armor', [idOf('Aria')]);
    assert.strictEqual(await swingAc(), 13, 'wand stowed: plain Mage Armor');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: (c.inventory ?? []).filter(i => i.id !== unicorn.id) }));
    await resetSlots(); f.teardown();
  });


  check('Shield: a reaction that turns the triggering hit into a miss, and Magic Missile does nothing to you', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    getStateEngine(SLUG).register(new ReactionOfferHook({ id: 'reaction-broker:defend:aria', ownerId: idOf('Aria'), source: 'Reaction (defend)' }));
    const ans = answerReaction('Shield');
    await withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d4' }); await sleep(1500); }); // 11 vs AC 10: a hit, vs 15: a miss
    ans.stop();
    assert.strictEqual(f.aria.currentHp, 40, 'the attack missed');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'a level 1 slot');
    assert.strictEqual(f.aria.reactionsRemaining, 0);
    const ctx = await getStateEngine(SLUG).trigger('beforeDamage', { sourceId: 'z1', targetId: idOf('Aria'), targetName: 'Aria', amount: 5, damageType: 'Force', sourceName: 'Magic Missile' } as never);
    assert.strictEqual(ctx.amount, 0, 'no damage from Magic Missile');
    await resetSlots(); f.teardown();
  });

  check('Shield: never offered on a natural 20 — it hits whatever the AC', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    getStateEngine(SLUG).register(new ReactionOfferHook({ id: 'reaction-broker:defend:aria', ownerId: idOf('Aria'), source: 'Reaction (defend)' }));
    const ans = answerReaction('Shield');
    await withDice(0.99, async () => { await creatureAttack(f, 'z1', { name: 'Slam', bonus: -6, damage: '1d4' }); await sleep(1500); }); // 20 - 6 = 14: under AC 15, but a natural 20
    ans.stop();
    assert.ok(f.aria.currentHp < 40, 'the hit lands');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no Shield cast');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); await resetSlots(); f.teardown();
  });


  check('Shield of Faith: +2 AC on the target for as long as you concentrate', async () => {
    const f = fight({ z1: { gx: 3, gy: 6 } }, true);
    await cast('Shield of Faith', [idOf('Bex')]);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Bex'), 'acModifier'), '+2 AC on Bex');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Bex'), 'acModifier'), 'gone when concentration is');
    await resetSlots(); f.teardown();
  });


  check('Sanctuary: an attacker must pass a Wisdom save or lose the attack; it ends when the warded creature acts', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await cast('Sanctuary', [idOf('Aria')]);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'sanctuaryWard'));
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' })); // hit, but a failed Wis save loses it
    assert.strictEqual(f.aria.currentHp, 40, 'the attack was lost');
    f.aria.refillResources();
    await withDice(0.999, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' })); // passes the save
    assert.ok(f.aria.currentHp < 40, 'a passed save lets it through');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); f.aria.currentHp = 40;
    await withDice(0.5, () => cast('Burning Hands', ['z1'], { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'sanctuaryWard'), 'casting a spell ends it');
    await resetSlots(); f.teardown();
  });


  check('Wardaway: damage upcasts, a failed save halves Speed and allows an action or a bonus action, Constructs and Undead automatically succeed', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 6 } }, false, {}, { types: { z2: 'Construct' } });
    await withDice(0, () => cast('Wardaway', ['z1'], { slotLevel: 3 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 6, 'level 3: 6d4, every die 1');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 15, 'Speed halved');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'linkedActionEconomy'), 'an action or a bonus action, not both');
    f.aria.refillResources();
    await withDice(0, () => cast('Wardaway', ['z2'], { slotLevel: 3 }));
    assert.strictEqual(hpOf(f, 'z2'), 100 - 3, 'a Construct succeeds automatically: half damage');
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z2', 30), 30, 'and keeps its Speed');
    await resetSlots(); f.teardown();
  });



  check('Reaction spells cannot be cast by hand: nothing happens, nothing is spent', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await cast('Shield', [idOf('Aria')]);
    await cast('Hellish Rebuke', ['z1']);
    await cast('Absorb Elements', [idOf('Aria')], { chosenDamageType: 'Fire' });
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(idOf('Aria'), 'acModifier'), 'no Shield');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'no Hellish Rebuke');
    assert.ok(!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'no stored Absorb Elements');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot spent');
    await resetSlots(); f.teardown();
  });


  check('Chaos Bolt: the damage type comes from the d8, never from a picker', async () => {
    assert.strictEqual(spellOf('Chaos Bolt').combat!.onHit![0]!.damageTypeOptions, undefined, 'nothing for the sheet to offer');
    const f = fight({ z1: { gx: 4, gy: 5 } });
    await withDice(0.5, () => attackAt('Chaos Bolt', ['z1'], 1, { chosenDamageType: 'Acid' })); // a stale client pick is ignored: the d8 shows 5
    assert.strictEqual((swingsSpell.at(-1) as { damageType?: string }).damageType, 'Lightning', 'd8 5 = Lightning');
    assert.deepStrictEqual(vfxCasts.map(v => [v.shape, v.element, v.targetIds]).at(-1), ['missile', 'lightning', ['z1']], 'the bolt draws in its rolled type');
    await resetSlots(); f.teardown();
  });


  check('AI party members cast only what they can give a click for: an attack roll, one target, themselves, or a template placed over a target', async () => {
    const route = (n: string) => aiCastRoute(spellOf(n));
    assert.strictEqual(route('Witch Bolt'), 'attack');
    assert.strictEqual(route('Burning Hands'), 'area', 'a template the AI places over its target');
    assert.strictEqual(route('Guiding Bolt'), 'attack');
    assert.strictEqual(route('Wardaway'), 'target', 'a save spell now rolls a save, not an attack');
    assert.strictEqual(route('Cure Wounds'), 'target');
    assert.strictEqual(route('Armor of Agathys'), 'self');
    assert.strictEqual(route('Thunderous Smite'), 'self', 'queued for the next swing');
    for (const n of ['Snare', 'Alarm', 'Divine Smite', 'Searing Smite', 'Shield', 'Absorb Elements', 'Hellish Rebuke', 'Ceremony']) {
      assert.strictEqual(route(n), undefined, `${n} needs a template, a trigger, or a swing the AI cannot give`);
    }
  });


  check('AI-cast area spell: aimed at a target, hits everyone in the template — its own side and the party too — and not the caster; the same save and damage as a click', async () => {
    const f = fight({ z1: { gx: 5, gy: 6 } }, true);
    dungeon.positions!.Aria = { gx: 3, gy: 6 }; // in the cone, between Bex and the zombie
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!], round: 1 };
    const spell = spellOf('Burning Hands');
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    const placed = areaPlan(bex, spell, ctx as never);
    assert.deepStrictEqual(placed?.inside.map(p => p.id).sort(), [idOf('Aria'), 'z1'].sort(), 'the zombie cannot be reached without Aria, who stands in front of it: the cone covers both, not Bex');
    await withDice(0, () => executeDirective(SLUG, f.bex!, bex, { kind: 'castSpell', spellName: 'Burning Hands' } as never, f.z.z1!, ctx as never));
    await sleep(1500);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3, 'the zombie failed its Dex save: 3d6, every die 1');
    assert.strictEqual(f.aria.currentHp, 40 - 3, 'and so did Aria, who stood in the cone');
    assert.strictEqual(f.bex!.currentHp, 40, 'the caster is not in her own cone');
    f.teardown();
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 }));
  });



  check('AI-cast area spell: of every legal placement it takes the one that catches the most enemies, not just the one at its first target', async () => {
    // Bex (2,6). z1 is alone to the north-east; z2 and z3 sit together to the south-east, a quarter-turn away: no cone holds all three.
    const f = fight({ z1: { gx: 4, gy: 4 }, z2: { gx: 4, gy: 8 }, z3: { gx: 3, gy: 9 } }, true);
    dungeon.positions!.Aria = { gx: 0, gy: 0 };
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!, f.z.z2!, f.z.z3!], round: 1 };
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    const placed = areaPlan(bex, spellOf('Burning Hands'), ctx as never);
    assert.deepStrictEqual(placed?.inside.map(p => p.id).sort(), ['z2', 'z3'], 'aimed south-east: two enemies beat the lone one');
    assert.strictEqual(placed?.hostiles, 2);
    await withDice(0, () => executeDirective(SLUG, f.bex!, bex, { kind: 'castSpell', spellName: 'Burning Hands' } as never, f.z.z1!, ctx as never));
    await sleep(2000);
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), hpOf(f, 'z3')], [100, 97, 97], 'the cast went where the plan said');
    f.teardown();
  });


  check('AI-cast area spell: a sphere is centred where it catches the most, within range and in sight, and a wall shelters what is behind it', async () => {
    // Entangle-shaped probe on a point-origin area: Faerie Fire has no damage, so borrow the geometry with a damaging stand-in.
    const stand = { ...spellOf('Faerie Fire'), combat: { ...spellOf('Faerie Fire').combat!, onHit: [{ type: 'damage', damageType: 'Fire', scaling: { mode: 'spell-slot', base: '2d6', tiers: [] } }] } } as never as Spell;
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 5 }, z3: { gx: 10, gy: 5 }, z4: { gx: 3, gy: 9 } }, true);
    dungeon.positions!.Aria = { gx: 0, gy: 0 };
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!, f.z.z2!, f.z.z3!, f.z.z4!], round: 1 };
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    const placed = areaPlan(bex, stand, ctx as never);
    assert.deepStrictEqual(placed?.inside.map(p => p.id).sort(), ['z1', 'z2', 'z3'], 'a 20 ft cube over the cluster of three, not the lone z4');
    const wall: [number, number][] = [[9, 4], [9, 5], [9, 6]];
    withWall(wall);
    const sheltered = areaPlan(bex, stand, ctx as never);
    assert.ok(!sheltered || !sheltered.inside.some(p => p.id === 'z2' || p.id === 'z3') || sheltered.hostiles <= 2, 'the wall splits the cluster: the cube cannot count what it shelters');
    clearWall(wall); f.teardown();
  });

  check('AI-cast area spell: worth casting only if it hurts the other side more than our own; out of the template, never', async () => {
    const f = fight({ z1: { gx: 5, gy: 6 }, a1: { gx: 4, gy: 6 } }, true, {}, { allies: ['a1'] });
    dungeon.positions!.Aria = { gx: 3, gy: 6 };
    const ctx = { cid: SLUG, actor: f.bex!, positions: dungeon.positions as never, allParticipants: [f.aria, f.bex!, f.z.z1!, f.z.a1!], round: 1 };
    const bex = (await getCharacter(SLUG, idOf('Bex')))!;
    const score = (target: Participant) => scoreDirective({ directive: { kind: 'castSpell', spellName: 'Burning Hands' } as never, target }, bex, ctx as never);
    assert.strictEqual(score(f.z.z1!), 0, 'one enemy against two friends in the cone: not worth it');
    dungeon.positions!.Aria = { gx: 2, gy: 4 }; dungeon.positions!.a1 = { gx: 2, gy: 7 }; // friends out of the way
    assert.ok(score(f.z.z1!) > 0, 'a clean cone is');
    dungeon.positions!.z1 = { gx: 9, gy: 6 }; // 35 ft: beyond a 15 ft cone
    assert.strictEqual(score(f.z.z1!), 0, 'a target the cone cannot reach');
    f.teardown();
  });

  check('Protection from Evil and Good: disadvantage on attacks by the listed types only; the Holy Water is consumed', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }, false, {}, { types: { z1: 'Undead' } });
    await cast('Protection from Evil and Good', [idOf('Aria')]);
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.name === 'Holy Water')!.quantity, 4);
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 0, damage: '1d4' }));
    assert.strictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'an Undead attacker');
    await withDice(0.5, () => creatureAttack(f, 'z2', { name: 'Slam', bonus: 0, damage: '1d4' }));
    assert.notStrictEqual(swings.at(-1)!.breakdown.mode, 'disadvantage', 'a Humanoid is not hindered');
    await resetSlots(); await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40 })); f.aria.currentHp = 40; f.teardown();
  });


});
