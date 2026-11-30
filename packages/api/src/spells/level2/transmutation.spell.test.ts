import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { calcACBreakdown } from 'shared';
import { advanceClock } from '@/effects.ts';
import { getStateEngine } from '@/state.ts';
import { isVanished } from '@/combat/runtime/vanish.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { hiddenFrom } from '@/combat/runtime/invisibility.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { partyFled } from '@/combat/runtime/lifecycle.ts';
import { featureSpellFor, srdWeapon, Weapon } from 'shared';
import { resolvePlayerSpellCast } from '@/socketHandlers/combatSpellCast.ts';
import { rollSavingThrow, rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { smiteSwing, dungeon, swings, speedOf, creatureHit, startRound as nextRound, plainSwing, conditionsOf, creatureAttack, aria, blocked, bootFixture, castAt, chats, check, concentrationOf, fight, hold, hpOf, idOf, resetSlots, setLevel, shutdownFixture, sleep, SLUG, slotsUsed, startRound, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const sheet = async () => (await getCharacter(SLUG, ARIA))!;

describe('Level 2 transmutation', () => {
  beforeAll(async () => {
    await bootFixture('level2-transmutation');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Alter Self (Aquatic Adaptation): a Swim Speed and water breathing while she concentrates', async () => {
    await resetSlots();
    await castAt('Alter Self', [ARIA], 2, { chosenMode: 'Aquatic Adaptation' });
    const parts = (await sheet()).activePotions?.find(p => p.name === 'Alter Self')?.design.parts.map(p => p.kind) ?? [];
    assert.deepStrictEqual(parts.sort(), ['movement', 'waterBreathing']);
    assert.strictEqual((await concentrationOf())?.spellName, 'Alter Self');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(await sheet()).activePotions?.some(p => p.name === 'Alter Self'), 'gone with her concentration');
  });

  check('Alter Self (Natural Weapons): claws in her hand — 1d6 Slashing with her spellcasting modifier to hit and to damage', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Alter Self', [ARIA], 2, { chosenMode: 'Natural Weapons (claws)' });
    const claws = (await sheet()).inventory!.find(i => i.name === 'Natural Weapons (claws)') as { id: string; damage: string; damageType: string } | undefined;
    assert.ok(claws);
    assert.deepStrictEqual([claws.damage, claws.damageType], ['1d6', 'Slashing']);
    f.aria.refillResources();
    await withDice(0.9, async () => { aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: claws, actionType: 'action' }); await sleep(1500); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - 9, '6 + 3 (Intelligence)');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(await sheet()).inventory!.some(i => i.name === 'Natural Weapons (claws)'), 'gone with her concentration');
    f.teardown(); await hold(sword);
  });

  check('Alter Self (Change Appearance): the DM is told how she looks; with no description it is refused', async () => {
    await resetSlots(); chats.length = 0; blocked.length = 0;
    await castAt('Alter Self', [ARIA], 2, { chosenMode: 'Change Appearance' });
    assert.strictEqual(blocked.length, 1, 'no description');
    await castAt('Alter Self', [ARIA], 2, { chosenMode: 'Change Appearance', question: 'A tall grey-haired dwarf with a rough voice' });
    assert.ok(chats.some(c => c.includes('grey-haired dwarf') && /DM:/.test(c)), chats.join(' | '));
    await breakConcentration(SLUG, ARIA);
  });

  check('Barkskin: her AC is 17 if it was lower, for an hour — a blow that would hit AC 10 now misses; a Bonus Action', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    const swing = { name: 'Club', bonus: 5, damage: '1d4' };
    f.aria.currentHp = 40;
    await withDice(0.5, () => creatureAttack(f, 'z1', swing)); // 11 + 5 = 16
    assert.ok(f.aria.currentHp < 40, '16 hits her AC 10');
    await castAt('Barkskin', [ARIA], 2);
    assert.strictEqual(calcACBreakdown(await sheet()).total, 17);
    assert.ok(!f.aria.hasResource('bonusAction') && f.aria.hasResource('action'));
    f.aria.currentHp = 40;
    await withDice(0.5, () => creatureAttack(f, 'z1', swing));
    assert.strictEqual(f.aria.currentHp, 40, '16 misses AC 17');
    f.teardown();
    await advanceClock(SLUG, 3601);
    assert.strictEqual(calcACBreakdown(await sheet()).total, 10, 'an hour later');
  });

  const endOf = (id: string) => getStateEngine(SLUG).trigger('afterTurn', { participantId: id, participantName: id, isPlayer: false, round: 1 });

  check('Blindness/Deafness: a failed Con save — Blinded or Deafened, her pick — and a save at the end of each of its turns ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 2 } }); startRound(f);
    await withDice(0, () => castAt('Blindness/Deafness', ['z1'], 2, { chosenMode: 'Deafened' }));
    assert.deepStrictEqual((['Blinded', 'Deafened'] as const).map(c => conditionsOf(f, 'z1').includes(c)), [false, true]);
    await withDice(0, () => endOf('z1'));
    assert.ok(conditionsOf(f, 'z1').includes('Deafened'), 'failed again');
    await withDice(0.999, () => endOf('z1'));
    assert.ok(!conditionsOf(f, 'z1').includes('Deafened'), 'saved: over');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Blindness/Deafness', ['z1', 'z2'], 3));
    assert.ok(conditionsOf(f, 'z1').includes('Blinded') && conditionsOf(f, 'z2').includes('Blinded'), 'no pick: Blinded; a 3rd-level slot takes two');
    f.teardown();
  });

  const BEX = idOf('Bex');
  const bexSheet = async () => (await getCharacter(SLUG, BEX))!;
  const exhale = async () => {
    const built = featureSpellFor("Dragon's Breath (exhale)")?.build(await bexSheet());
    blocked.length = 0;
    await resolvePlayerSpellCast(SLUG, { casterId: BEX, casterName: 'Bex', spell: built ?? ({ name: "Dragon's Breath (exhale)", combat: {} } as never), slotLevel: 0, targetIds: ['z1'], originGx: 2.5, originGy: 6.5, aimGx: 5, aimGy: 6 });
    await sleep(800);
  };

  check("Dragon's Breath: the creature she touches can exhale a 15 ft cone of the type she picked as a Magic action — Dex save, 3d6, half on a success — while she concentrates", async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 6 } }, true); startRound(f);
    await castAt("Dragon's Breath", [BEX], 2, { chosenMode: 'Cold' });
    assert.deepStrictEqual((await bexSheet()).breathGrant, { damageType: 'Cold', dice: '3d6', dc: 14, casterId: ARIA });
    assert.strictEqual((await concentrationOf())?.spellName, "Dragon's Breath");
    assert.ok(!f.aria.hasResource('bonusAction'), 'a Bonus Action to cast');
    await withDice(0, () => exhale());
    assert.strictEqual(hpOf(f, 'z1'), 97, 'failed: 3d6 Cold at 1s');
    assert.ok(!f.bex!.hasResource('action'), 'the exhale is her Action');
    f.bex!.refillResources();
    await withDice(0.999, () => exhale());
    assert.strictEqual(hpOf(f, 'z1'), 97 - 9, 'saved: half of 18 — and again, as often as she likes');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual((await bexSheet()).breathGrant, undefined, 'the spell over');
    f.bex!.refillResources();
    await withDice(0, () => exhale());
    assert.strictEqual(hpOf(f, 'z1'), 88, 'no breath left to exhale');
    f.teardown();
  });

  check("Dragon's Breath: a 3rd-level slot exhales 4d6", async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 6 } }, true); startRound(f);
    await castAt("Dragon's Breath", [BEX], 3, { chosenMode: 'Fire' });
    assert.strictEqual((await bexSheet()).breathGrant?.dice, '4d6');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  const checkMode = async (id: string, skill: string) => (await withDice(0.5, () => rollSkillCheck(SLUG, id, skill, 10))).breakdown?.mode;

  check('Enhance Ability: Advantage on checks with the ability she picks, while she concentrates; one more creature per slot level above 2nd', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await castAt('Enhance Ability', [BEX, ARIA], 3, { chosenAbility: 'dex' });
    for (const id of [BEX, ARIA]) {
      assert.strictEqual(await checkMode(id, 'Acrobatics'), 'advantage', `${id}: a Dexterity check`);
      assert.strictEqual(await checkMode(id, 'Athletics'), 'normal', `${id}: not Strength`);
    }
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(await checkMode(BEX, 'Acrobatics'), 'normal');
    f.teardown();
  });

  check('Enhance Ability: cast out of a fight it holds too', async () => {
    await resetSlots();
    await castAt('Enhance Ability', [BEX], 2, { chosenAbility: 'cha' });
    assert.strictEqual(await checkMode(BEX, 'Persuasion'), 'advantage');
    await breakConcentration(SLUG, ARIA);
  });

  const strSave = async (id: string) => (await withDice(0.5, () => rollSavingThrow(SLUG, id, 'str', 10))).breakdown?.mode;

  check('Enlarge/Reduce (Enlarge): a willing target makes no save — Advantage on Strength checks and saves, and 1d4 more on its weapon hits', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Enlarge/Reduce', [ARIA], 2, { chosenMode: 'Enlarge' }));
    assert.strictEqual(await checkMode(ARIA, 'Athletics'), 'advantage');
    assert.strictEqual(await strSave(ARIA), 'advantage');
    f.aria.refillResources();
    await withDice(0.9, () => plainSwing('z1')); // d20 19; longsword d8 8, + 1d4 4
    assert.strictEqual(hpOf(f, 'z1'), 100 - 12);
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(await strSave(ARIA), 'normal', 'the spell over');
    f.teardown();
  });

  check('Enlarge/Reduce (Reduce): an unwilling creature that fails its Con save has Disadvantage on Strength saves and deals 1d4 less with its weapons; one that saves is untouched', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 2 } }); startRound(f);
    await withDice(0, () => castAt('Enlarge/Reduce', ['z1'], 2, { chosenMode: 'Reduce' }));
    assert.strictEqual(await strSave('z1'), 'disadvantage');
    f.aria.currentHp = 40;
    await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Maul', bonus: 30, damage: '4d10' })); // 24, less a d4 of 3
    assert.strictEqual(f.aria.currentHp, 40 - 21);
    await breakConcentration(SLUG, ARIA); await resetSlots(); f.aria.refillResources();
    await withDice(0.999, () => castAt('Enlarge/Reduce', ['z2'], 2, { chosenMode: 'Reduce' }));
    assert.strictEqual(await strSave('z2'), 'normal', 'z2 saved');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Heat Metal: the metal a creature holds or wears glows — 2d8 Fire, then a Con save; one that keeps hold of it has Disadvantage on attacks and checks until her next turn', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Heat Metal', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 98, '2d8 at 1s');
    assert.strictEqual((await concentrationOf())?.spellName, 'Heat Metal');
    await creatureHit(f, 'z1', 'disadvantage');
    assert.strictEqual(await withDice(0.5, async () => (await rollSkillCheck(SLUG, 'z1', 'Athletics', 10)).breakdown?.mode), 'disadvantage');
    nextRound(f, 2);
    await withDice(0, () => castAt('Heat Metal', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 96, 'a later turn: heat it again');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'no second slot');
    assert.ok(!f.aria.hasResource('bonusAction') && f.aria.hasResource('action'), 'a Bonus Action');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Heat Metal: a hero who fails the save drops the hot weapon (and so has no Disadvantage); a 3rd-level slot burns for 3d8', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await updateCharacter(SLUG, BEX, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== sword.id), sword as never], equipment: { mainHand: sword.id } }));
    await withDice(0, () => castAt('Heat Metal', [BEX], 3));
    assert.strictEqual(f.bex!.currentHp, 40 - 3, '3d8 at 1s');
    assert.strictEqual((await bexSheet()).equipment?.mainHand, undefined, 'dropped');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(BEX, 'grantDisadvantageSelf'), 'let go of it: no Disadvantage');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Levitate: a creature that fails its Con save rises 20 ft and hangs there (Speed 0); when the spell ends it floats down unhurt', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 9, gy: 2 } }); startRound(f);
    await withDice(0, () => castAt('Levitate', ['z1'], 2));
    assert.strictEqual(f.z.z1!.elevationFt, 20);
    assert.strictEqual(await speedOf('z1'), 0, 'nothing to push off in open air');
    assert.strictEqual((await concentrationOf())?.spellName, 'Levitate');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(f.z.z1!.elevationFt, 0, 'down again');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'gently — no fall damage');
    await resetSlots(); f.aria.refillResources();
    await withDice(0.999, () => castAt('Levitate', ['z2'], 2));
    assert.strictEqual(f.z.z2!.elevationFt, 0, 'saved: stays on the ground');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Levitate: a willing ally makes no save', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await withDice(0.999, () => castAt('Levitate', [BEX], 2));
    assert.strictEqual(f.bex!.elevationFt, 20);
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(f.bex!.elevationFt, 0);
    assert.strictEqual(f.bex!.currentHp, 40);
    f.teardown();
  });
  // Magic Weapon: the held weapon's swing (no `hold`, which would swap the server's copy for a fresh one).
  const swingHeld = async (targetId: string, weapon: { id: string; name: string } = sword) => {
    aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId, weapon, actionType: 'action' });
    await sleep(1500);
    return swings[swings.length - 1]!;
  };
  const boostOf = async (weaponId: string) => ((await sheet()).inventory?.find(i => i.id === weaponId) as { spellBonus?: { bonus: number; source: string } } | undefined)?.spellBonus;
  const dagger = { ...new Weapon(srdWeapon('Dagger')), id: 'dagger' };

  check('Magic Weapon: the weapon she holds becomes magic — +1 to its attack and damage rolls, for an hour', async () => {
    await resetSlots();
    await hold(sword);
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    const before = await withDice(0.9, () => swingHeld('z1')); // d20 19, longsword d8 8
    const hpBefore = hpOf(f, 'z1');
    f.aria.refillResources();
    await castAt('Magic Weapon', [ARIA], 2);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.strictEqual((await boostOf('longsword'))?.bonus, 1);
    f.aria.refillResources();
    const after = await withDice(0.9, () => swingHeld('z1'));
    assert.strictEqual(after.attackBonus, before.attackBonus + 1, '+1 to hit');
    assert.strictEqual(hpBefore - hpOf(f, 'z1'), (100 - hpBefore) + 1, '+1 damage');
    f.teardown();
    await advanceClock(SLUG, 3600 + 1);
    assert.strictEqual(await boostOf('longsword'), undefined, 'gone after an hour');
  });

  check('Magic Weapon: a 3rd-level slot gives +2; cast again, the earlier weapon loses its bonus', async () => {
    await resetSlots();
    await hold(sword);
    await castAt('Magic Weapon', [ARIA], 2);
    assert.strictEqual((await boostOf('longsword'))?.bonus, 1);
    await hold(dagger);
    await castAt('Magic Weapon', [ARIA], 3);
    assert.strictEqual((await boostOf('dagger'))?.bonus, 2);
    assert.strictEqual(await boostOf('longsword'), undefined, 'the spell ended early on the sword');
    await advanceClock(SLUG, 3600 + 1);
  });

  check('Magic Weapon: refused with nothing in hand, or on a weapon already magic — no slot spent', async () => {
    await resetSlots();
    await updateCharacter(SLUG, ARIA, c => { const { mainHand: _, ...equipment } = c.equipment ?? {}; return { ...c, equipment }; });
    blocked.length = 0;
    await castAt('Magic Weapon', [ARIA], 2);
    assert.match(blocked.at(-1) ?? '', /nonmagical weapon/i);
    const plusOne = { ...sword, id: 'plus-sword', name: '+1 Longsword', attackBonus: 1 };
    await hold(plusOne);
    await castAt('Magic Weapon', [ARIA], 2);
    assert.match(blocked.at(-1) ?? '', /already magic/i);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
  });
  check('Rope Trick: in a fight, she and the willing ally she touches climb into the space — off the map, out of reach; with every hero in, the party gets away', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Rope Trick', [ARIA, BEX], 2);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.ok(isVanished(SLUG, ARIA) && isVanished(SLUG, BEX), 'both inside');
    assert.strictEqual(dungeon.positions?.Aria, undefined, 'her token is off the map');
    assert.ok(partyFled(SLUG, f.enc), 'nothing left on the battlefield to fight');
    f.teardown();
  });

  check('Rope Trick: an enemy can\u2019t be put in the space — refused, no slot spent', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Rope Trick', [ARIA, 'z1'], 2);
    assert.match(blocked.at(-1) ?? '', /willing/i);
    assert.ok(!isVanished(SLUG, ARIA) && !isVanished(SLUG, 'z1'));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });

  check('Rope Trick: out of a fight the DM is told of the hidden space — an hour, eight creatures, nothing gets in or out', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Rope Trick', [ARIA], 2);
    const line = chats.find(c => c.includes('Rope Trick')) ?? '';
    assert.match(line, /1 hour/, line);
    assert.match(line, /eight/);
    assert.match(line, /DM:/);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
  });
  check('Shining Smite: bundled with the hit — 2d6 Radiant more; then, while she concentrates, it glows (5 ft), attacks against it have Advantage and Invisible does it no good', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    const hit = await withDice(0.5, () => smiteSwing('Shining Smite', 'z1', 2));
    assert.ok(hit.hit);
    assert.strictEqual(hit.bonusDamage, 8, '2d6 Radiant (4s)');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Shining Smite');
    const engine = getStateEngine(SLUG);
    assert.ok(engine.hasHookOwnedBy('z1', 'illuminationSource'), 'it sheds light');
    await applyCondition(SLUG, 'z1', 'Invisible', undefined);
    assert.ok(!hiddenFrom(SLUG, ARIA, 'z1'), 'Invisible does it no good');
    f.aria.refillResources();
    const next = await withDice(0.5, () => plainSwing('z1'));
    assert.strictEqual(next.breakdown.mode, 'advantage', 'attacks against it have Advantage');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!engine.hasHookOwnedBy('z1', 'illuminationSource') && !engine.hasHookOwnedBy('z1', 'grantAdvantage'), 'over with her concentration');
    f.teardown();
  });

  check('Shining Smite: a 3rd-level slot adds 3d6; a miss spends nothing and marks nothing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    const miss = await withDice(0, () => smiteSwing('Shining Smite', 'z1', 3));
    assert.ok(!miss.hit);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy('z1', 'illuminationSource'));
    f.aria.refillResources();
    const hit = await withDice(0.5, () => smiteSwing('Shining Smite', 'z1', 3));
    assert.strictEqual(hit.bonusDamage, 12, '3d6');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  const climbsOf = async (id: string) => ((await getCharacter(SLUG, id))!.activePotions ?? []).filter(p => p.name === 'Spider Climb').flatMap(p => p.design.parts);

  check('Spider Climb: the willing creature she touches gains a Climb Speed while she concentrates; out of a fight too', async () => {
    await resetSlots();
    blocked.length = 0;
    await castAt('Spider Climb', [ARIA], 2);
    assert.deepStrictEqual(blocked, []);
    assert.deepStrictEqual(await climbsOf(ARIA), [{ kind: 'movement', mode: 'climb' }]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Spider Climb');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, ARIA);
    assert.deepStrictEqual(await climbsOf(ARIA), [], 'gone with her concentration');
  });

  check('Spider Climb: one more creature per slot level above 2nd; an enemy is refused', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }, true); startRound(f);
    await castAt('Spider Climb', [ARIA, BEX], 2);
    assert.strictEqual((await climbsOf(BEX)).length, 0, 'a 2nd-level slot takes one creature');
    await breakConcentration(SLUG, ARIA);
    await resetSlots(); f.aria.refillResources();
    await castAt('Spider Climb', [ARIA, BEX], 3);
    assert.strictEqual((await climbsOf(ARIA)).length, 1);
    assert.strictEqual((await climbsOf(BEX)).length, 1, 'a 3rd-level slot takes two');
    await breakConcentration(SLUG, ARIA);
    await resetSlots(); f.aria.refillResources(); blocked.length = 0;
    await castAt('Spider Climb', ['z1'], 2);
    assert.match(blocked.at(-1) ?? '', /willing/i);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });
  const spiky = (gx: number, gy: number) => (dungeon.hazardCells ?? []).some(h => h.gx === gx && h.gy === gy && h.perStep);
  const stepTo = async (id: string, gx: number, gy: number) => { const from = dungeon.positions![id]!; dungeon.positions![id] = { gx, gy }; await checkMovementTriggers(SLUG, id, from.gx, from.gy, gx, gy); };

  check('Spike Growth: a 20 ft sphere of Difficult Terrain; every 5 ft a creature moves into or within it costs 2d4 Piercing — standing still costs nothing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 15, gy: 5 } }); startRound(f);
    await castAt('Spike Growth', [], 2, { originGx: 9, originGy: 5 });
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Spike Growth');
    assert.ok(spiky(9, 5) && spiky(6, 5) && !spiky(15, 5), 'a disc of spikes around the point');
    assert.strictEqual((dungeon.hazardCells ?? []).find(h => h.gx === 9 && h.gy === 5)?.multiplier, 2, 'Difficult Terrain');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'no damage for being there when it grows');
    await withDice(0.5, () => stepTo('z1', 10, 5)); // within: 2d4 (3s)
    assert.strictEqual(hpOf(f, 'z1'), 94);
    await withDice(0.5, () => stepTo('z1', 11, 5));
    assert.strictEqual(hpOf(f, 'z1'), 88, 'again for the next 5 ft');
    await withDice(0.5, () => stepTo('z2', 16, 5));
    assert.strictEqual(hpOf(f, 'z2'), 100, 'outside it: nothing');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!spiky(9, 5), 'gone with her concentration');
    await withDice(0.5, () => stepTo('z1', 10, 5));
    assert.strictEqual(hpOf(f, 'z1'), 88);
    f.teardown();
  });

  check('Spike Growth: a hero dragging her token through it pays for every 5 ft of the route inside', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 16, gy: 9 } }); startRound(f);
    await castAt('Spike Growth', [], 2, { originGx: 9, originGy: 5 });
    const route = [3, 4, 5, 6, 7, 8].filter(x => spiky(x, 5)).length;
    assert.ok(route >= 2, `${route} spiky steps`);
    const before = f.aria.currentHp;
    await withDice(0.5, async () => { aria.emit('token:move', { tokenId: 'Aria', gx: 8, gy: 5 }); await sleep(800); });
    assert.strictEqual(before - f.aria.currentHp, 6 * route);
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
});
