import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { runDeathSave } from '@/combat/runtime/deathSaves.ts';
import { executeSpecialAction } from '@/combat/ai/executor.ts';
import { getCharacter } from '@/storage.ts';
import { checkTrapAt } from '@/combat/runtime/traps.ts';
import { walkParticipant } from '@/combat/runtime/movement.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { advanceClock } from '@/effects.ts';
import { getStateEngine } from '@/state.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { SLUG, sleep, swings, creatureAttack, hasCondition, hpOf, chats, answerReaction, dungeon, blocked, bootFixture, castAt, check, concentrationOf, fight, idOf, resetSlots, setLevel, withSeq, shutdownFixture, slotsUsed, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria'), BEX = idOf('Bex');
const saveMode = async (id: string, ability: 'wis' | 'dex') => (await rollSavingThrow(SLUG, id, ability, 10)).breakdown?.mode;

describe('Level 3 abjuration', () => {
  beforeAll(async () => {
    await bootFixture('level3-abjuration');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Beacon of Hope: every creature she picks in range has Advantage on Wisdom saves (not Dexterity) while she concentrates', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Beacon of Hope', [ARIA, BEX], 3);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Beacon of Hope');
    for (const id of [ARIA, BEX]) {
      assert.strictEqual(await saveMode(id, 'wis'), 'advantage', `${id}: Wisdom`);
      assert.strictEqual(await saveMode(id, 'dex'), 'normal', `${id}: Dexterity untouched`);
    }
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(await saveMode(BEX, 'wis'), 'normal', 'over with her concentration');
    f.teardown();
  });

  check('Beacon of Hope: healing on a target is the most it could be; Death Saving Throws have Advantage', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Beacon of Hope', [BEX], 3);
    f.bex!.currentHp = 1; f.aria.refillResources();
    await withDice(0, () => castAt('Healing Word', [BEX], 1)); // every die would be a 1
    assert.strictEqual(f.bex!.currentHp, 1 + 8 + 3, '2d4 at their highest (8) + Int 3');
    f.bex!.currentHp = 0;
    f.bex!.deathSaves = { successes: 0, failures: 0, stable: false };
    await withSeq([0.05, 0.6], () => runDeathSave(SLUG, f.bex!)); // a 2 and a 13: Advantage keeps the 13
    assert.deepStrictEqual([f.bex!.deathSaves.successes, f.bex!.deathSaves.failures], [1, 0], 'Advantage on the Death Saving Throw');
    await breakConcentration(SLUG, ARIA);
    f.bex!.currentHp = 1; f.aria.refillResources();
    await withDice(0, () => castAt('Healing Word', [BEX], 1));
    assert.strictEqual(f.bex!.currentHp, 1 + 2 + 3, 'rolled again once it ends');
    f.bex!.currentHp = 40;
    f.teardown();
  });

  check('Beacon of Hope: a creature out of its 30 ft range is refused, nothing spent', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 14, gy: 5 } }); startRound(f);
    await castAt('Beacon of Hope', [ARIA, 'z1'], 3);
    assert.ok(blocked.some(b => /range|30/i.test(b)), blocked.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });
  // A creature casting a spell (an action named for one) — Fireball as a 20 ft blast on Aria (2d6 here: at max dice 8d6 would drop her, and the defeat ends the session for every later test).
  const fireball = { id: 'z1-fireball', kind: 'aoe' as const, name: 'Fireball', range: 150, radius: 20, damage: '2d6', damageType: 'Fire', saveAbility: 'dex' as const, saveDC: 30 };
  const casts = async (f: ReturnType<typeof fight>, action: typeof fireball, dice: number) => {
    const ans = answerReaction('Counterspell');
    await withDice(dice, () => executeSpecialAction(SLUG, f.z.z1!, action as never, f.aria, 1));
    ans.stop();
    return ans.offers;
  };

  check('Counterspell: a creature within 60 ft casts a spell — her Reaction and a 3rd-level slot; it fails its Con save and the spell does nothing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 10, gy: 5 } }); startRound(f);
    const offers = await casts(f, fireball, 0.05); // its Con save rolls low
    assert.deepStrictEqual(offers.flatMap(o => o.options.map(x => x.spellName)), ['Counterspell']);
    assert.strictEqual(f.aria.currentHp, 40, 'no Fireball');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    assert.ok(!f.aria.hasResource('reaction'), 'her Reaction is spent');
    f.teardown();
  });

  check('Counterspell: a creature that makes its Con save casts anyway (her slot still spent); an action that isn’t a spell, or a caster beyond 60 ft, offers nothing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 10, gy: 5 } }); startRound(f);
    await casts(f, fireball, 0.999); // its save rolls 20; her Dex save fails against DC 30
    assert.ok(f.aria.currentHp < 40, 'the Fireball lands');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    f.aria.currentHp = 40; f.aria.refillResources(); await resetSlots();
    const notASpell = await casts(f, { ...fireball, name: 'Bone Shards' }, 0.5);
    assert.strictEqual(notASpell.length, 0, 'not a spell: nothing to counter');
    f.aria.currentHp = 40;
    dungeon.positions!.z1 = { gx: 16, gy: 5 }; // 70 ft
    const far = await casts(f, { ...fireball, radius: 100 }, 0.5);
    assert.strictEqual(far.length, 0, 'beyond 60 ft');
    f.aria.currentHp = 40;
    f.teardown();
  });
  const bexSheet = async () => (await getCharacter(SLUG, BEX))!;

  check('Dispel Magic: every spell of 3rd level or lower on the creature ends — a concentration spell (its caster stops concentrating) and a lasting one (Aid’s raised maximum)', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Aid', [BEX], 2);
    const raised = f.bex!.maxHp;
    f.aria.refillResources();
    await castAt('Bless', [BEX], 1);
    assert.strictEqual((await concentrationOf())?.spellName, 'Bless');
    assert.ok(getStateEngine(SLUG).hasHookFromSource(BEX, 'Bless'));
    f.aria.refillResources(); chats.length = 0;
    await castAt('Dispel Magic', [BEX], 3);
    assert.ok(!getStateEngine(SLUG).hasHookFromSource(BEX, 'Bless'), 'Bless gone');
    assert.strictEqual(await concentrationOf(), undefined, 'her concentration on it ended');
    assert.strictEqual(f.bex!.maxHp, raised - 5, 'Aid gone');
    assert.deepStrictEqual((await bexSheet()).hpBoosts ?? [], []);
    assert.ok(chats.some(c => /Dispel Magic.*(Aid|Bless).*end/.test(c)), chats.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [1, 1, 1]);
    f.teardown();
  });

  check('Dispel Magic: a 4th-level spell needs a spellcasting check (DC 14) from a 3rd-level slot; a 4th-level slot ends it outright', async () => {
    const lay = () => registerSpellHooks(getStateEngine(SLUG), [{ type: 'grantAdvantage', self: true, duration: { until: 'rounds', rounds: 10 } }], 'Greater Invisibility', { ownerId: 'z1', casterId: 'z1', casterLevel: 7, slotLevel: 4, currentRound: 1 });
    const has = () => getStateEngine(SLUG).hasHookFromSource('z1', 'Greater Invisibility');
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await lay();
    await withDice(0, () => castAt('Dispel Magic', ['z1'], 3)); // a 1 + Int 3: fails DC 14
    assert.ok(has(), 'the check failed: it holds');
    f.aria.refillResources();
    await withDice(0.999, () => castAt('Dispel Magic', ['z1'], 3)); // 20 + 3
    assert.ok(!has(), 'the check made: it ends');
    await lay(); f.aria.refillResources();
    await setLevel(7); // a 4th-level slot
    await withDice(0, () => castAt('Dispel Magic', ['z1'], 4));
    assert.ok(!has(), 'a 4th-level slot: no check');
    await setLevel(5);
    f.teardown();
  });

  check('Dispel Magic: out of a fight it ends an Arcane Lock — the door is only shut, and opens', async () => {
    await resetSlots();
    dungeon.entities = dungeon.entities.filter(e => e.id !== 'dm-door');
    dungeon.entities.push({ id: 'dm-door', type: 'door', name: 'Door', x: 3, y: 5, width: 1, height: 1, discovered: true, doorState: 'closed' } as never);
    await castAt('Arcane Lock', ['dm-door'], 2);
    const door = () => dungeon.entities.find(e => e.id === 'dm-door')!;
    assert.ok(door().arcaneLock && door().doorState === 'locked');
    await castAt('Dispel Magic', ['dm-door'], 3);
    assert.strictEqual(door().arcaneLock, undefined);
    assert.strictEqual(door().doorState, 'closed');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 1]);
  });
  const glyph = () => dungeon.entities.find(e => e.type === 'trap' && e.name === 'Glyph of Warding');

  check('Glyph of Warding (explosive rune): set out of a fight, hidden; an enemy stepping on it sets it off — every creature within 20 ft makes a Dex save against 5d8 of the type she picked, half on a save; it is spent', async () => {
    await resetSlots(); dungeon.entities = [];
    await castAt('Glyph of Warding', [], 3, { originGx: 8, originGy: 5, chosenMode: 'Fire' });
    assert.ok(glyph() && !glyph()!.discovered, 'inscribed, hidden');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 10, gy: 5 }, z3: { gx: 14, gy: 5 } }); startRound(f);
    await withDice(0.5, () => checkTrapAt(SLUG, 8, 5, 'z1', 'z1', false)); // d8s 5s; its weak Dex fails DC 14
    assert.strictEqual(hpOf(f, 'z1'), 100 - 25, 'the one that stepped on it');
    assert.strictEqual(hpOf(f, 'z2'), 100 - 25, '10 ft away: in the blast');
    assert.strictEqual(hpOf(f, 'z3'), 100, '30 ft away: outside it');
    assert.ok(!glyph(), 'spent');
    f.teardown();
  });

  check('Glyph of Warding: her own side walks over it; a 4th-level slot adds 1d8; a save halves it', async () => {
    await resetSlots(); dungeon.entities = [];
    await setLevel(7);
    await castAt('Glyph of Warding', [], 4, { originGx: 8, originGy: 5, chosenMode: 'Thunder' });
    await setLevel(5);
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.5, () => checkTrapAt(SLUG, 8, 5, 'Aria', 'Aria', true));
    assert.ok(glyph(), 'the caster’s side doesn’t set it off');
    f.z.z1!.creature!.stats = { ...f.z.z1!.creature!.stats, dex: 30 }; // +10: it saves
    await withDice(0.5, () => checkTrapAt(SLUG, 8, 5, 'z1', 'z1', false));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, '6d8 (30), halved');
    f.teardown();
  });

  check('Glyph of Warding: it takes an hour to inscribe — refused in a fight, nothing spent', async () => {
    await resetSlots(); dungeon.entities = []; blocked.length = 0;
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Glyph of Warding', [], 3, { originGx: 8, originGy: 5, chosenMode: 'Fire' });
    assert.ok(!glyph());
    assert.ok(blocked.length > 0);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });
  // Magic Circle around (8,5), Aria inside; z1 an Undead, z2 a Humanoid, both outside.
  const circleFight = async (mode: string) => {
    await resetSlots(); dungeon.entities = [];
    await castAt('Magic Circle', [], 3, { originGx: 8, originGy: 5, chosenMode: mode });
    const f = fight({ z1: { gx: 13, gy: 5 }, z2: { gx: 13, gy: 7 } }, false, {}, { types: { z1: 'Undead', z2: 'Humanoid' } }); startRound(f);
    dungeon.positions!.Aria = { gx: 8, gy: 5 };
    return f;
  };
  const bolt = { name: 'Bolt', bonus: 5, damage: '1d4', range: 60 };
  const modeOf = async (p: Promise<unknown>) => { await p; await sleep(300); return swings.at(-1)?.breakdown.mode; };

  check('Magic Circle (ward): a creature of a warded type attacks those inside with Disadvantage, can’t walk in, and can’t Charm or Frighten them; any other type is untouched', async () => {
    const f = await circleFight('Keep them out');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    assert.strictEqual(await modeOf(withDice(0.5, () => creatureAttack(f, 'z1', bolt))), 'disadvantage', 'Undead');
    assert.strictEqual(await modeOf(withDice(0.5, () => creatureAttack(f, 'z2', bolt))), 'normal', 'Humanoid');
    const stop = await walkParticipant(SLUG, f.z.z1!, { gx: 13, gy: 5 }, 'approach', { gx: 8, gy: 5 }, 60, 5, []);
    assert.ok(stop.gx < 13 && Math.hypot(stop.gx - 8, stop.gy - 5) * 5 > 10, `the Undead comes up to the edge and stops (${stop.gx},${stop.gy})`);
    await applyCondition(SLUG, ARIA, 'Frightened', 'z1');
    assert.ok(!(await hasCondition(ARIA, 'Frightened')), 'no Frightened from the Undead');
    await applyCondition(SLUG, ARIA, 'Frightened', 'z2');
    assert.ok(await hasCondition(ARIA, 'Frightened'), 'the Humanoid can');
    f.teardown();
  });

  check('Magic Circle (reversed): a warded creature inside can’t walk out; it lasts an hour from a 3rd-level slot, and can’t be cast in a fight', async () => {
    const f = await circleFight('Keep them in');
    assert.ok(dungeon.entities.find(e => e.name === 'Magic Circle')?.ward?.prison, 'reversed');
    dungeon.positions!.z1 = { gx: 8, gy: 6 };
    const stop = await walkParticipant(SLUG, f.z.z1!, { gx: 8, gy: 6 }, 'approach', { gx: 13, gy: 6 }, 60, 0, []);
    assert.ok(stop.gx > 8 && Math.hypot(stop.gx - 8, stop.gy - 5) * 5 <= 10, `walks to the edge, held inside (${stop.gx},${stop.gy})`);
    dungeon.positions!.z2 = { gx: 8, gy: 4 };
    const free = await walkParticipant(SLUG, f.z.z2!, { gx: 8, gy: 4 }, 'approach', { gx: 13, gy: 4 }, 60, 0, []);
    assert.ok(Math.hypot(free.gx - 8, free.gy - 5) * 5 > 10, `a Humanoid walks out (${free.gx},${free.gy})`);
    f.teardown();
    await advanceClock(SLUG, 3600 + 1);
    assert.ok(!dungeon.entities.some(e => e.name === 'Magic Circle'), 'gone after an hour');
    await resetSlots(); blocked.length = 0;
    const g = fight({ z1: { gx: 14, gy: 5 } }); startRound(g);
    await castAt('Magic Circle', [], 3, { originGx: 8, originGy: 5, chosenMode: 'Keep them out' });
    assert.ok(blocked.length > 0 && !dungeon.entities.some(e => e.name === 'Magic Circle'));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    g.teardown();
  });
  check('Mass Healing Word: a Bonus Action — up to six creatures regain 2d4 + her modifier each; a seventh picked gets nothing', async () => {
    await resetSlots();
    const ids = ['z1', 'z2', 'z3', 'z4', 'z5'];
    const f = fight(Object.fromEntries(ids.map((id, i) => [id, { gx: 6 + i, gy: 8 }])), true); startRound(f);
    f.bex!.currentHp = 10; f.aria.currentHp = 10;
    for (const id of ids) f.z[id]!.creature!.currentHp = 50;
    await withDice(0.5, () => castAt('Mass Healing Word', [ARIA, BEX, ...ids], 3)); // 2d4 (3s) + Int 3
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    assert.deepStrictEqual([f.aria.currentHp, f.bex!.currentHp], [19, 19]);
    assert.deepStrictEqual(ids.map(id => hpOf(f, id)), [59, 59, 59, 59, 50], 'only six');
    f.aria.currentHp = 40; f.bex!.currentHp = 40;
    f.teardown();
  });

  check('Mass Healing Word: one more d4 per slot level above 3rd', async () => {
    await resetSlots(); await setLevel(7);
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    f.bex!.currentHp = 10;
    await withDice(0.5, () => castAt('Mass Healing Word', [BEX], 4));
    assert.strictEqual(f.bex!.currentHp, 10 + 9 + 3, '3d4 (3s) + Int 3');
    f.bex!.currentHp = 40; await setLevel(5);
    f.teardown();
  });
  check('Nondetection: the willing creature she touches can’t be targeted by a Divination spell (Hunter’s Mark refused, nothing spent) — other spells still reach it; it wears off after 8 hours', async () => {
    await resetSlots();
    await castAt('Nondetection', [BEX], 3);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    blocked.length = 0;
    await castAt("Hunter's Mark", [BEX], 1);
    assert.match(blocked.at(-1) ?? '', /Divination/);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1], 'nothing spent');
    f.aria.refillResources();
    await castAt('Bless', [BEX], 1);
    assert.ok(getStateEngine(SLUG).hasHookFromSource(BEX, 'Bless'), 'an Enchantment still lands');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
    await advanceClock(SLUG, 8 * 3600 + 1);
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy(BEX, 'nondetection'), 'gone after 8 hours');
  });

  check('Nondetection: an unwilling creature is refused', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Nondetection', ['z1'], 3);
    assert.match(blocked.at(-1) ?? '', /willing/i);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });
  const hitFor = (id: string, damageType: string) => getStateEngine(SLUG).trigger('beforeDamage', { sourceId: 'z1', targetId: id, targetName: id, amount: 10, damageType, sourceName: 'Blast' }).then(c => c.amount);

  check('Protection from Energy: the willing creature she touches has Resistance to the type she picks (Acid, Cold, Fire, Lightning or Thunder) while she concentrates', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Protection from Energy', [BEX], 3, { chosenDamageType: 'Cold' });
    assert.strictEqual((await concentrationOf())?.spellName, 'Protection from Energy');
    assert.strictEqual(await hitFor(BEX, 'Cold'), 5, 'Cold halved');
    assert.strictEqual(await hitFor(BEX, 'Fire'), 10, 'another type untouched');
    assert.strictEqual(await hitFor(ARIA, 'Cold'), 10, 'only the creature touched');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(await hitFor(BEX, 'Cold'), 10, 'over with her concentration');
    f.teardown();
  });

  check('Protection from Energy: a type outside its five (Necrotic) isn’t offered — it falls back to its default; an enemy is refused', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }, true); startRound(f);
    await castAt('Protection from Energy', [BEX], 3, { chosenDamageType: 'Necrotic' });
    assert.strictEqual(await hitFor(BEX, 'Necrotic'), 10, 'no Necrotic resistance');
    await breakConcentration(SLUG, ARIA);
    await resetSlots(); f.aria.refillResources(); blocked.length = 0;
    await castAt('Protection from Energy', ['z1'], 3, { chosenDamageType: 'Fire' });
    assert.match(blocked.at(-1) ?? '', /willing/i);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });
  check('Remove Curse: every curse on the creature touched ends (an enemy’s Hex on Bex) — her Bless, no curse, stays', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await registerSpellHooks(getStateEngine(SLUG), [{ type: 'abilityCheckMode', checkAbility: 'str', duration: { until: 'rounds', rounds: 600 } }], 'Hex', { ownerId: BEX, casterId: 'z1', casterLevel: 5, slotLevel: 1, currentRound: 1 });
    await castAt('Bless', [BEX], 1);
    f.aria.refillResources(); chats.length = 0;
    await castAt('Remove Curse', [BEX], 3);
    assert.ok(!getStateEngine(SLUG).hasHookFromSource(BEX, 'Hex'), 'the Hex is lifted');
    assert.ok(getStateEngine(SLUG).hasHookFromSource(BEX, 'Bless'), 'Bless is no curse');
    assert.strictEqual((await concentrationOf())?.spellName, 'Bless');
    assert.ok(chats.some(c => /Remove Curse.*Hex/.test(c)), chats.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 1]);
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Remove Curse: a curse held by concentration (her own Hex) ends with that concentration; with no curse there it spends the slot and ends nothing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Hex', ['z1'], 1, { chosenAbility: 'str' });
    assert.strictEqual((await concentrationOf())?.spellName, 'Hex');
    f.aria.refillResources();
    await castAt('Remove Curse', ['z1'], 3);
    assert.strictEqual(await concentrationOf(), undefined, 'the Hex is gone');
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Hex'));
    f.aria.refillResources(); chats.length = 0;
    await castAt('Remove Curse', ['z1'], 3);
    assert.ok(chats.some(c => /no curse/i.test(c)), chats.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 2]);
    f.teardown();
  });
});
