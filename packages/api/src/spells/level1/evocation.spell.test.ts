import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { updateCharacter } from '@/storage.ts';
import { getStateEngine, pendingWeaponBonuses } from '@/state.ts';
import { Round } from '@/domain/encounter.ts';
import { RetaliationOfferHook } from '@/combat/stateEngine/hooks/RetaliationOfferHook.ts';
import { WandCoreDamageHook } from '@/combat/stateEngine/hooks/WandCoreHook.ts';
import { CORED_WANDS } from 'shared';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { getCharacter } from '@/storage.ts';
import { SLUG, aria, attackAt, startRound, bootFixture, cast, check, dungeon, fight, hpOf, idOf, plainSwing, prop, resetSlots, rolls, setLevel, shutdownFixture, sleep, slotsUsed, smiteSwing, spent, swings, swingsSpell, sword, turnOf, withDice, vfxCasts, dealtTypes } from '@/spells/fixture.ts';

describe('Level 1 evocation', () => {
  beforeAll(async () => {
    await bootFixture('level1-evocation');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);
  check('Burning Hands: upcast adds a d6 per level; a save halves it; flammable props in the cone catch fire, ones outside do not', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } });
    dungeon.entities = [prop('crateIn', 'Pine Crate', 3, 5), prop('crateOut', 'Pine Crate', 3, 9)];
    const aim = { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 };
    await withDice(0, () => cast('Burning Hands', ['z1'], aim));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3, 'level 1: 3d6, every die 1');
    assert.strictEqual(dungeon.entities.find(e => e.id === 'crateIn')!.burning, true, 'the crate in the cone burns');
    assert.ok(!dungeon.entities.find(e => e.id === 'crateOut')!.burning, 'the one outside the cone does not');
    const fx = vfxCasts.at(-1);
    assert.deepStrictEqual(fx && { shape: fx.shape, element: fx.element, areaFt: fx.areaFt, originGx: fx.originGx, aimGx: fx.aimGx, aimGy: fx.aimGy },
      { shape: 'cone', element: 'fire', areaFt: 15, originGx: 2.5, aimGx: 6.5, aimGy: 5.5 }, 'the cast plays a fire cone from its apex along the aim');
    assert.strictEqual(dealtTypes.at(-1), 'Fire', 'the damage broadcast carries its type (the hit flare)');
    f.aria.refillResources();
    await withDice(0, () => cast('Burning Hands', ['z1'], { ...aim, slotLevel: 3 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 - 5, 'a level 3 slot: 5d6');
    assert.strictEqual((await slotsUsed())[2], 1, 'the level 3 slot was spent');
    f.aria.refillResources();
    await withDice(0.999, () => cast('Burning Hands', ['z1'], aim)); // d20 20 saves
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 - 5 - 9, 'a successful save takes half of 3d6 maxed (18)');
    dungeon.entities = [];
    await resetSlots(); f.teardown();
  });


  check('Chromatic Orb: the leap needs matching d8s, goes at most as many times as the slot level, and upcast adds a d8', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 6, gy: 5 }, z3: { gx: 8, gy: 5 } });
    await withDice(0.5, () => attackAt('Chromatic Orb', ['z1'], 1, { chosenDamageType: 'Fire' })); // every d8 is 5: always a match
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), hpOf(f, 'z3')], [85, 85, 100], 'level 1: 3d8 = 15, one leap to z2, then it stops');
    f.aria.refillResources();
    await withDice(0.5, () => attackAt('Chromatic Orb', ['z1'], 2, { chosenDamageType: 'Fire' }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), hpOf(f, 'z3')], [65, 65, 80], 'level 2: 4d8 = 20, two leaps');
    await resetSlots(); f.teardown();
  });


  check('Chromatic Orb: no matching dice, no leap', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 6, gy: 5 } });
    let n = 0; const real = Math.random;
    Math.random = () => [0.5, 0.0, 0.9][n++ % 3]!; // d20 11, then faces 1 and 8 and 1... never all equal
    try { await attackAt('Chromatic Orb', ['z1'], 1, { chosenDamageType: 'Fire' }); } finally { Math.random = real; }
    assert.strictEqual(hpOf(f, 'z2'), 100, 'z2 untouched');
    await resetSlots(); f.teardown();
  });


  check('Chaos Bolt: a level 3 slot adds 3d6 to the 2d8', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } });
    await withDice(0.5, () => attackAt('Chaos Bolt', ['z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - (5 + 5 + 12), '2d8 (5,5) + 3d6 (4 each)');
    await resetSlots(); f.teardown();
  });


  check('Divine Smite: spent on the hit at the picked slot, +1d8 vs Undead, dice double on a crit; a miss costs nothing', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }, false, {}, { types: { z1: 'Undead' } });
    const hit = await withDice(0.5, () => smiteSwing('Divine Smite', 'z1', 2));
    assert.strictEqual(hit.bonusSpellName, 'Divine Smite');
    assert.strictEqual(hit.bonusDamage, 4 * 5, 'level 2 slot: 3d8, +1d8 against an Undead, every die 5');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'the level 2 slot was spent');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'and the Bonus Action');
    f.teardown(); await resetSlots();

    const g = fight({ z1: { gx: 3, gy: 5 } });
    const miss = await withDice(0, () => smiteSwing('Divine Smite', 'z1', 2));
    assert.ok(!miss.hit && !miss.bonusSpellName, 'a nat 1 misses');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'a miss spends no slot');
    g.teardown();

    const h = fight({ z1: { gx: 3, gy: 5 } });
    const crit = await withDice(0.999, () => smiteSwing('Divine Smite', 'z1', 1));
    assert.strictEqual(crit.bonusDamage, 32, 'a critical hit rolls the 2d8 twice (8s)');
    h.teardown(); await resetSlots();
  });


  check('Divine Smite: needs a Melee weapon — an ammunition (Ranged) swing is refused before anything is spent, a thrown Melee weapon is not — and it needs a slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const before = swings.length;
    await withDice(0.5, () => smiteSwing('Divine Smite', 'z1', 1, { ...sword, range: 80, properties: ['ammunition'] }));
    assert.strictEqual(swings.length, before, 'no attack');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the action is kept');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.aria.refillResources();
    const thrown = await withDice(0.5, () => smiteSwing('Divine Smite', 'z1', 1, { ...sword, range: 30, properties: ['thrown'] }));
    assert.ok(thrown.hit && thrown.bonusSpellName === 'Divine Smite', 'a thrown Melee weapon (javelin, handaxe) still carries the smite');
    f.teardown(); await resetSlots();

    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spellSlotsUsed: [4, 3, 2] }));
    const g = fight({ z1: { gx: 3, gy: 5 } });
    const hit = await withDice(0.5, () => smiteSwing('Divine Smite', 'z1', 1));
    assert.ok(hit.hit && !hit.bonusSpellName, 'out of slots: the weapon still hits, the smite does not');
    g.teardown(); await resetSlots();
  });


  check('Searing Smite: bundled and paid for like Divine Smite; its burn upcasts with the slot', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const hit = await withDice(0.5, () => smiteSwing('Searing Smite', 'z1', 3));
    assert.strictEqual(hit.bonusDamage, 12, 'level 3 slot: 3d6 extra fire');
    assert.strictEqual((await slotsUsed())[2], 1);
    const hp = hpOf(f, 'z1');
    await withDice(0.5, () => getStateEngine(SLUG).trigger('beforeTurn', turnOf('z1') as never)); // its turn begins: 3d6 fire, then a Con save it fails
    assert.strictEqual(hp - hpOf(f, 'z1'), 12, 'the start-of-turn burn is 3d6 too');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'recurringDamage'), 'and it goes on after a failed save');
    await resetSlots(); f.teardown();
  });


  check('Queued smites (Thunderous, Wrathful, Ensnaring, Hail of Thorns) are paid by the hit: a miss, a lapsed turn and an empty slot pool cost or spend nothing, and arming is refused with no slot to pay for it', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await withDice(0.5, () => cast('Thunderous Smite', [idOf('Aria')], { slotLevel: 1 }));
    f.aria.refillResources();
    await withDice(0, () => plainSwing('z1')); // a natural 1 misses
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'a miss costs no slot');
    assert.ok(pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'and the smite is still waiting');
    pendingWeaponBonuses.delete(SLUG); await resetSlots(); f.aria.refillResources();
    // Out of slots by the time it hits: the hit is refused the smite, a plain hit.
    await withDice(0.5, () => cast('Thunderous Smite', [idOf('Aria')], { slotLevel: 1 }));
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, spellSlotsUsed: [4, 3, 2] }));
    f.aria.refillResources();
    const plain = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(!plain.bonusDamage, 'no slot left at the hit: no smite');
    assert.ok(!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'and it is gone');
    // With every slot already spent, it cannot be armed at all.
    f.aria.refillResources();
    await withDice(0.5, () => cast('Thunderous Smite', [idOf('Aria')], { slotLevel: 1 }));
    assert.ok(!pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'refused: nothing to pay with');
    pendingWeaponBonuses.delete(SLUG); await resetSlots(); f.teardown();
  });

  check('Thunderous Smite: waits for a Melee hit, then +dice upcast, a failed Str save pushes 10 ft and knocks Prone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0.5, () => cast('Thunderous Smite', [idOf('Aria')], { slotLevel: 2 }));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'nothing is spent by arming it');
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1', { ...sword, range: 80, properties: ['ammunition'] }));
    assert.ok(pendingWeaponBonuses.get(SLUG)?.[idOf('Aria')], 'a ranged hit does not use the smite up');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'and costs no slot');
    f.aria.refillResources();
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(hit.bonusDamage, 12, 'level 2 slot: 3d6, every die 4');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 }, 'pushed 10 ft away from Aria');
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'), 'and knocked Prone');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'the hit spent the level 2 slot');
    pendingWeaponBonuses.delete(SLUG); await resetSlots(); f.teardown();
  });


  check('Earth Tremor: leaves the caster out, upcast adds a d6, a failed Dex save knocks Prone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0, () => cast('Earth Tremor', ['z1', idOf('Aria')], { slotLevel: 2, originGx: 2.5, originGy: 5.5 }));
    assert.strictEqual(f.aria.currentHp, 40, 'the caster takes nothing');
    assert.strictEqual(hpOf(f, 'z1'), 100 - 2, 'level 2: 2d6, every die 1');
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'));
    await resetSlots(); f.teardown();
  });


  check('Faerie Fire: a failed save outlines the target — advantage against it, and it sheds dim light 10 ft', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 5 } });
    await withDice(0, () => cast('Faerie Fire', ['z1'], { originGx: 5.5, originGy: 5.5 }));
    const engine = getStateEngine(SLUG);
    assert.ok(engine.hasHookOwnedBy('z1', 'grantAdvantage'), 'advantage against the outlined creature');
    assert.strictEqual(dungeon.lightSources?.z1, 10, 'it sheds light');
    assert.ok(!engine.hasHookOwnedBy('z2', 'grantAdvantage'), 'one that was not in the cube is not outlined');
    f.aria.refillResources();
    dungeon.positions!.z1 = { gx: 3, gy: 5 }; // it closes in: Aria's sword reaches it
    const before = swings.length;
    const hit = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(swings.length, before + 1, 'the swing happened');
    assert.strictEqual(hit.breakdown.mode, 'advantage');
    await resetSlots(); f.teardown();
  });


  check('Frost Fingers: upcast adds a d8; a save takes half', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    await withDice(0, () => cast('Frost Fingers', ['z1'], { slotLevel: 3, originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4, 'level 3: 4d8, every die 1');
    assert.deepStrictEqual([vfxCasts.at(-1)?.shape, vfxCasts.at(-1)?.element], ['cone', 'cold'], 'a cold cone');
    f.aria.refillResources();
    await withDice(0.999, () => cast('Frost Fingers', ['z1'], { slotLevel: 3, originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4 - 16, 'saved: half of 4d8 maxed (32)');
    await resetSlots(); f.teardown();
  });


  check('Guiding Bolt: upcast adds a d6; the next attack against the target has Advantage and uses it up', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0.5, () => attackAt('Guiding Bolt', ['z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 24, 'level 3: 6d6, every die 4');
    f.aria.refillResources();
    dungeon.positions!.z1 = { gx: 3, gy: 5 }; // it closes in: Aria's sword reaches it
    const first = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(first.breakdown.mode, 'advantage');
    f.aria.refillResources();
    const second = await withDice(0.5, () => plainSwing('z1'));
    assert.notStrictEqual(second.breakdown.mode, 'advantage', 'only the next attack');
    await resetSlots(); f.teardown();
  });


  check('Hellish Rebuke: offered once per slot level you can pay with, and the level you pick sets the dice', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    getStateEngine(SLUG).register(new RetaliationOfferHook({ id: 'reaction-broker:retaliate:aria', ownerId: idOf('Aria'), source: 'Reaction (retaliate)' }));
    const offers: { options: { key?: string; slotLevel?: number }[] }[] = [];
    const onOffer = (o: { requestId: string; options: { key?: string; slotLevel?: number }[] }) => { offers.push(o); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: 'Hellish Rebuke@3' }); };
    aria.on('combat:reaction:offer', onOffer);
    const z = f.z.z1!;
    await withDice(0.5, async () => { await resolveCreatureAttack(SLUG, z, z.creature!, z.creature!.attacks[0]!, f.aria, dungeon.positions!, dungeon.positions!.Aria); await sleep(1500); });
    aria.off('combat:reaction:offer', onOffer);
    assert.deepStrictEqual(offers[0]?.options.map(o => o.key), ['Hellish Rebuke@1', 'Hellish Rebuke@2', 'Hellish Rebuke@3']);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 24, 'level 3: 4d10, every die 6');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1], 'the level 3 slot was spent');
    assert.strictEqual(f.aria.reactionsRemaining, 0, 'and the Reaction');
    await resetSlots(); f.teardown();
  });


  check('Magic Missile: a dart per slot level + 2, and a client asking for more gets no more', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 } });
    await withDice(0.5, async () => { await cast('Magic Missile', ['z1', 'z1', 'z1', 'z1', 'z1', 'z1', 'z1', 'z1']); await sleep(2000); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 * 4, 'level 1: three darts of 1d4+1 (4 each)');
    f.aria.refillResources();
    await withDice(0.5, async () => { await cast('Magic Missile', ['z1', 'z1', 'z1', 'z1', 'z1', 'z1', 'z1'], { slotLevel: 3 }); await sleep(2500); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 * 4 - 5 * 4, 'level 3: five darts');
    await resetSlots(); f.teardown();
  });


  check('Magic Missile through a held Dragon Horn wand: +1 on every dart', async () => {
    const dragon = CORED_WANDS.find(w => w.wandCore === 'dragon')!;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: [...(c.inventory ?? []), dragon], equipment: { ...c.equipment, offHand: dragon.id } }));
    const f = fight({ z1: { gx: 5, gy: 5 } });
    getStateEngine(SLUG).register(new WandCoreDamageHook({ id: `wand-core:damage:${idOf('Aria')}`, ownerId: idOf('Aria'), source: 'Wand core' }));
    await withDice(0.5, async () => { await cast('Magic Missile', ['z1', 'z1', 'z1']); await sleep(2000); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 * 5, 'three darts of 1d4+1 (4), +1 each');
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: { mainHand: 'longsword' }, inventory: (c.inventory ?? []).filter(i => i.id !== dragon.id) }));
    await resetSlots(); f.teardown();
  });


  check('Spellfire Flare: Half Cover is ignored, and each slot level above 1 buys another blast (no more)', async () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 3, gy: 5 } });
    await withDice(0.5, () => attackAt('Spellfire Flare', ['z1'], 1));
    assert.strictEqual((swingsSpell.at(-1) as { ac: number; cover?: string }).ac, 8, 'z2 stands in the way: still AC 8, not 10');
    assert.strictEqual((swingsSpell.at(-1) as { cover?: string }).cover, undefined);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 12, 'one blast of 2d10 (6 each)');
    f.aria.refillResources();
    await withDice(0.5, () => attackAt('Spellfire Flare', ['z1', 'z1', 'z1', 'z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 12 - 3 * 12, 'level 3: three blasts, the fourth asked for is ignored');
    await resetSlots(); f.teardown();
  });


  check("Tasha's Caustic Brew: a failed save leaves acid that burns at the start of its turn, 2d4 per slot level", async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } });
    await withDice(0, () => cast("Tasha's Caustic Brew", ['z1'], { slotLevel: 2, originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 }));
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'recurringDamage'));
    assert.deepStrictEqual([vfxCasts.at(-1)?.shape, vfxCasts.at(-1)?.element], ['line', 'acid'], 'an acid line');
    await withDice(0, () => getStateEngine(SLUG).trigger('beforeTurn', turnOf('z1') as never));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4, 'level 2: 4d4, every die 1');
    await resetSlots(); f.teardown();
  });


  check('Thunderwave: pushes a failed save 10 ft, upcast adds a d8, a save takes half and stays put', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const aim = { originGx: 2.5, originGy: 5.5, aimGx: 6.5, aimGy: 5.5 };
    await withDice(0, () => cast('Thunderwave', ['z1'], { ...aim, slotLevel: 2 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3, 'level 2: 3d8');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 });
    f.aria.refillResources();
    await withDice(0.999, () => cast('Thunderwave', ['z1'], aim));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3 - 8, 'saved: half of 2d8 maxed (16)');
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 }, 'a successful save is not pushed');
    await resetSlots(); f.teardown();
  });


  check('Witch Bolt: locked on its target hit or miss; later turns spend a Bonus Action for 1d12, no slot; it ends out of range', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const round = (n: number) => { f.enc.rounds.push(new Round(n)); f.aria.refillResources(); };
    round(1);
    await withDice(0.5, () => attackAt('Witch Bolt', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 21, 'level 2: 3d12, every die 7');
    const link = () => getCharacter(SLUG, idOf('Aria')).then(c => c!.conditions?.find(x => x.name === 'Concentrating')?.concentration);
    assert.deepStrictEqual((await link())?.targetIds, ['z1']);
    f.aria.refillResources();
    await withDice(0.5, () => attackAt('Witch Bolt', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 21, 'not on the turn it was cast');
    round(2);
    await withDice(0.5, () => attackAt('Witch Bolt', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 21 - 7, 'a later turn: 1d12 (7), automatic');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'it cost the Bonus Action');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'not the Action');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'and no second slot');
    round(3);
    dungeon.positions!.Aria = { gx: 0, gy: 5 }; dungeon.positions!.z1 = { gx: 13, gy: 5 }; // 65 ft
    await withDice(0.5, () => attackAt('Witch Bolt', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 21 - 7, 'out of range: nothing');
    assert.strictEqual(await link(), undefined, 'and the arc ends');
    await resetSlots(); f.teardown();
  });


  check('Witch Bolt: a missed first attack still leaves the arc, so a later turn can use it', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    f.enc.rounds.push(new Round(1));
    await withDice(0, () => attackAt('Witch Bolt', ['z1'], 1)); // nat 1: miss
    assert.strictEqual(hpOf(f, 'z1'), 100, 'missed');
    f.enc.rounds.push(new Round(2)); f.aria.refillResources();
    // Aimed at an arm: with the dice pinned low an untargeted hit picks the first part, the head, and a headshot adds 1d4.
    await withDice(0, () => attackAt('Witch Bolt', ['z1'], 1, { targetPart: 'right arm' }));
    assert.strictEqual(hpOf(f, 'z1'), 99, 'the follow-up needs no roll: 1d12 (1)');
    await resetSlots(); f.teardown();
  });


});
