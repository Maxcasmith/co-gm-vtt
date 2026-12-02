// Level 18, every class (2024 PHB / SRD 5.2.1): Indomitable Might, Superior Inspiration, Beast Spells, Survivor, Superior
// Defense, Aura Expansion, Feral Senses, Elusive, Dragon Companion, Spell Mastery, and the columns that step at 18.
//   LLM_STUB=1 npx vitest run src/combat/classes/level18.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { Encounter, Round, PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { registerFight, unregisterFight } from '@/state.ts';
import { addPlayersToFight } from '@/combat/runtime/lifecycle.ts';
import { ALL_SOURCES, FEATURE_SPELLS, invocationPicks, levelUpSections, resourceMax, unarmoredMovementFt, ABILITY_DEFS, abilityUsesLeft, asCastBy, castingBlocker, characterSenses, freeCastKeyForSpell, freeOfMaterial, requiresConcentration, resourceCurrent, spellComponentBlocker } from 'shared';
import { rollSavingThrow, rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { runDeathSave } from '@/combat/runtime/deathSaves.ts';
import { auraSaveLines } from '@/combat/runtime/auras.ts';
import { buildPlayerParticipant } from '@/combat/runtime/lifecycle.ts';
import { canSeeSubject } from '@/combat/runtime/invisibility.ts';
import { isConcentratingOn } from '@/combat/runtime/concentration.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { getStateEngine } from '@/state.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { SLUG, aria, bootFixture, castAt, castAttack, character, check, creatureHit, dungeon, fight, hpOf, idOf, spellOf, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 6,
    stats: { str: 16, dex: 16, con: 10, int: 16, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, skillProficiencies: [],
    inventory: [sword] as never, equipment: { mainHand: 'longsword' }, damageResistances: [], wildShape: undefined,
    ...rest,
  } as Character;
});
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
function myTurn(zombies: Record<string, { gx: number; gy: number }> = { z1: { gx: 3, gy: 5 } }) {
  const f = fight(zombies, true); // Bex stands by
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}

/** Rolls Initiative: Aria joins a fresh fight (the "when you roll Initiative" features fire), then it's torn down. */
const rollInitiative = async () => {
  const enc = new Encounter(SLUG); enc.arenaId = dungeon.id; enc.team(PLAYERS_TEAM_ID, 'Players');
  registerFight(SLUG, enc);
  await withDice(0, async () => { addPlayersToFight(SLUG, enc, [await sheet()], ['Aria']); await sleep(600); });
  enc.ended = true; unregisterFight(SLUG, enc);
};
const use = async (abilityKey: string, extra: Record<string, unknown> = {}) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA, ...extra });
  await sleep(700);
};
const turn = (id: string, round: number) => ({ participantId: id, participantName: id, isPlayer: id !== 'z1', round });
const uses = async (key: string) => resourceCurrent(await sheet(), key);

describe('Level 18', () => {
  beforeAll(async () => { await bootFixture('level18'); });
  afterAll(shutdownFixture);

  // ── Barbarian: Indomitable Might ──
  check('Indomitable Might: a Barbarian 18\'s Strength save and Athletics check of a 1 total her Strength score (16); Dex isn\'t; Barbarian 17 keeps the roll', async () => {
    await as('Barbarian', 18);
    const save = await withDice(0.01, () => rollSavingThrow(SLUG, ARIA, 'str', 30)); // 1 + Str 3 + Proficiency 6 = 10
    assert.strictEqual(save.total, 16);
    assert.ok(save.breakdown?.modifiers.some(m => m.label === 'Indomitable Might'));
    assert.strictEqual((await withDice(0.01, () => rollSkillCheck(SLUG, ARIA, 'Athletics', 30))).total, 16);
    assert.ok((await withDice(0.01, () => rollSavingThrow(SLUG, ARIA, 'dex', 30))).total < 16, 'Strength only');
    assert.strictEqual((await withDice(0.95, () => rollSavingThrow(SLUG, ARIA, 'str', 30))).total, 20 + 3 + 6, 'a higher total stands');
    await as('Barbarian', 17);
    assert.strictEqual((await withDice(0.01, () => rollSavingThrow(SLUG, ARIA, 'str', 30))).total, 10, 'Barbarian 17');
  });

  // ── Bard: Superior Inspiration ──
  check('Superior Inspiration: a Bard 18 with 0 or 1 Bardic Inspiration has 2 on Initiative; 3 stays 3; Bard 17 none', async () => {
    for (const [left, after] of [[0, 2], [1, 2], [3, 3]] as const) {
      await as('Bard', 18, { resourceUses: { bardicInspiration: left } });
      await rollInitiative();
      assert.strictEqual(await uses('bardicInspiration'), after, `${left} left`);
    }
    await as('Bard', 17, { resourceUses: { bardicInspiration: 0 } });
    await rollInitiative();
    assert.strictEqual(await uses('bardicInspiration'), 0, 'Bard 17');
  });

  // ── Druid: Beast Spells ──
  check("Beast Spells: a Druid 18 in Wild Shape (a Wolf) casts Thorn Whip, no hands needed; Find Familiar's 10 GP incense is refused; Druid 17 can't cast", async () => {
    for (const [level, casts] of [[18, true], [17, false]] as const) {
      await as('Druid', level, { spells: ['Thorn Whip', 'Find Familiar'] });
      const f = myTurn();
      await use('wildShape', { chosenItem: 'Wolf' });
      const shaped = await sheet();
      assert.ok(shaped.wildShape, `Druid ${level} is a Wolf`);
      assert.strictEqual(castingBlocker(shaped) === null, casts, `Druid ${level}: castingBlocker ${castingBlocker(shaped)}`);
      f.aria.refillResources();
      await withDice(0.9, () => castAttack('Thorn Whip', ['z1']));
      assert.strictEqual(hpOf(f, 'z1') < 100, casts, `Druid ${level}: Thorn Whip`);
      f.teardown();
    }
    const wolf = { inventory: [], equipment: { mainHand: 'a', offHand: 'b' }, conditions: [], wildShape: { form: 'Wolf' } } as never;
    assert.match(spellComponentBlocker(wolf, spellOf('Find Familiar')) ?? '', /can't be cast in Wild Shape/);
    assert.strictEqual(spellComponentBlocker(wolf, spellOf('Healing Word')), null, 'no hands, no focus needed');
  });

  // ── Fighter (Champion): Survivor ──
  check('Survivor: a Champion 18’s death save of 18 counts as a 20 (up at 1 HP); a Champion 17’s is one success. Heroic Rally heals 5 + Con when Bloodied, not at 0 or above half', async () => {
    const at18 = (18 - 0.5) / 20;
    for (const [level, up] of [[18, true], [17, false]] as const) {
      await as('Fighter', level, { subclass: 'Champion', currentHp: 0 });
      const f = myTurn();
      f.aria.currentHp = 0;
      f.aria.deathSaves = { successes: 0, failures: 0, stable: false };
      await withDice(at18, () => runDeathSave(SLUG, f.aria));
      assert.strictEqual(f.aria.currentHp, up ? 1 : 0, `Champion ${level}`);
      assert.strictEqual(f.aria.deathSaves.successes, up ? 3 : 1);
      f.teardown();
    }
    for (const [level, hp, after] of [[18, 10, 15], [18, 30, 30], [18, 0, 0], [17, 10, 10]] as const) {
      await as('Fighter', level, { subclass: 'Champion' });
      const f = myTurn();
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      f.aria.currentHp = hp;
      await getStateEngine(SLUG).trigger('beforeTurn', turn(ARIA, 1));
      assert.strictEqual(f.aria.currentHp, after, `Champion ${level} at ${hp}`);
      f.teardown();
    }
  });

  // ── Monk: Superior Defense ──
  check('Superior Defense: a Monk 18 spends 3 Focus for Resistance to all but Force; with 2 Focus it’s refused; Monk 17 has none', async () => {
    const hit = async (damageType: string) => (await getStateEngine(SLUG).trigger('beforeDamage', { sourceId: 'z1', targetId: ARIA, targetName: 'Aria', amount: 20, damageType, sourceName: 'Lash' })).amount;
    await as('Monk', 18);
    let f = myTurn();
    await use('superiorDefense');
    assert.strictEqual(await uses('focusPoints'), 18 - 3);
    assert.strictEqual(await hit('Fire'), 10);
    assert.strictEqual(await hit('Slashing'), 10);
    assert.strictEqual(await hit('Force'), 20, 'not Force');
    f.teardown();
    await as('Monk', 18, { resourceUses: { focusPoints: 2 } });
    f = myTurn();
    await use('superiorDefense');
    assert.strictEqual(await uses('focusPoints'), 2, 'refused: 3 needed');
    assert.strictEqual(abilityUsesLeft(await sheet(), ABILITY_DEFS['superiorDefense']!), 0, 'the HUD greys it out');
    assert.strictEqual(await hit('Fire'), 20);
    f.teardown();
    await as('Monk', 17);
    f = myTurn();
    await use('superiorDefense');
    assert.strictEqual(await hit('Fire'), 20, 'Monk 17');
    f.teardown();
  });

  // ── Paladin: Aura Expansion ──
  check('Aura Expansion: a Paladin 18’s Aura of Protection reaches Bex 25 ft off (30-ft aura); a Paladin 17’s (10 ft) doesn’t', async () => {
    for (const [level, reaches] of [[18, true], [17, false]] as const) {
      await as('Paladin', level);
      const f = myTurn();
      dungeon.positions!.Bex = { gx: 7, gy: 5 }; // 25 ft from Aria at (2, 5)
      assert.strictEqual((await auraSaveLines(SLUG, BEX, 'wis')).some(l => l.value === 3), reaches, `Paladin ${level}`);
      f.teardown();
    }
  });

  // ── Ranger: Feral Senses ──
  check('Feral Senses: a Ranger 18 has Blindsight 30 ft — sees an Invisible z1 beside her, not z2 55 ft off; Ranger 17 sees neither', async () => {
    for (const [level, near] of [[18, true], [17, false]] as const) {
      await as('Ranger', level);
      assert.strictEqual(characterSenses(await sheet()).some(s => s.kind === 'blindsight' && s.rangeFt === 30), near, `Ranger ${level}: the sense`);
      const f = myTurn({ z1: { gx: 3, gy: 5 }, z2: { gx: 13, gy: 5 } });
      f.aria.senses = buildPlayerParticipant(SLUG, 'Aria', await sheet(), false).senses; // what joining the fight sets
      for (const z of ['z1', 'z2']) await applyCondition(SLUG, z, 'Invisible', undefined);
      assert.strictEqual(canSeeSubject(SLUG, ARIA, 'z1'), near, `Ranger ${level}: z1`);
      assert.strictEqual(canSeeSubject(SLUG, ARIA, 'z2'), false, `Ranger ${level}: z2 out of range`);
      f.teardown();
    }
  });

  // ── Rogue: Elusive ──
  check('Elusive: z1’s attack on a Prone Rogue 18 has no Advantage; Incapacitated, it does; a Rogue 17 gives it', async () => {
    for (const [level, conditions, mode] of [
      [18, [{ name: 'Prone' }], 'normal'],
      [18, [{ name: 'Prone' }, { name: 'Incapacitated' }], 'advantage'],
      [17, [{ name: 'Prone' }], 'advantage'],
    ] as const) {
      await as('Rogue', level, { conditions: [...conditions] as never });
      const f = myTurn();
      await creatureHit(f, 'z1', mode);
      f.teardown();
    }
  });

  // ── Sorcerer (Draconic): Dragon Companion ──
  check('Dragon Companion: a Draconic 18 casts Summon Dragon once with no slot (all 5th spent), no Material, no Concentration; Draconic 17 pays a slot and concentrates', async () => {
    const DRACONIC = 'Draconic Sorcery';
    const dragon = spellOf('Summon Dragon');
    await as('Sorcerer', 18, { subclass: DRACONIC, spells: ['Summon Dragon'] });
    let me = await sheet();
    assert.strictEqual(freeCastKeyForSpell(me, 'Summon Dragon'), 'dragonCompanion');
    assert.ok(freeOfMaterial(me, 'Summon Dragon'));
    assert.ok(!requiresConcentration(asCastBy(me, dragon)) && requiresConcentration(dragon), 'its 1-minute version');
    await as('Sorcerer', 18, { subclass: DRACONIC, spells: ['Summon Dragon'], spellSlotsUsed: [0, 0, 0, 0, 2] });
    let f = myTurn();
    await castAt('Summon Dragon', [ARIA], 5);
    assert.strictEqual(await uses('dragonCompanion'), 0, 'the free cast spent');
    assert.strictEqual((await sheet()).spellSlotsUsed?.[4], 2, 'no slot');
    assert.ok(!await isConcentratingOn(SLUG, ARIA, 'Summon Dragon'), 'no Concentration');
    f.teardown();
    // Draconic 17 pays the Material too: the 500 GP dragon-engraved object (level-5 component gate).
    await as('Sorcerer', 17, { subclass: DRACONIC, spells: ['Summon Dragon'], inventory: [sword, { id: 'dragon-object', name: 'Dragon-Engraved Object', quantity: 1, cost: 500, weight: 0 }] as never });
    me = await sheet();
    assert.notStrictEqual(freeCastKeyForSpell(me, 'Summon Dragon'), 'dragonCompanion');
    assert.ok(!freeOfMaterial(me, 'Summon Dragon') && requiresConcentration(asCastBy(me, dragon)), 'Draconic 17');
    f = myTurn();
    await castAt('Summon Dragon', [ARIA], 5);
    assert.strictEqual((await sheet()).spellSlotsUsed?.[4], 1, 'a 5th-level slot');
    assert.ok(await isConcentratingOn(SLUG, ARIA, 'Summon Dragon'), 'concentrating');
    f.teardown();
  });

  // ── Wizard: Spell Mastery ──
  check('Spell Mastery: picks are action spells from her book; a Wizard 18 casts her level-1 pick with every level-1 slot spent, a level-2 slot upcasts it; Wizard 17 can’t', async () => {
    const book = ['Magic Missile', 'Feather Fall', 'Scorching Ray', 'Misty Step'];
    const c = { ...(await sheet()), class: 'Wizard', level: 17, classes: [{ class: 'Wizard', level: 17 }], spellbook: book, spells: [], featureChoices: {} } as Character;
    const sections = levelUpSections({ character: c, classes: [{ class: 'Wizard', level: 17 }], className: 'Wizard', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES }, {});
    const optionsOf = (key: string) => sections.find(x => x.id === `spell:${key}`)?.options.map(o => o.name) ?? [];
    assert.deepStrictEqual(optionsOf('Spell Mastery (1st)'), ['Magic Missile'], 'Feather Fall is a Reaction');
    assert.deepStrictEqual(optionsOf('Spell Mastery (2nd)'), ['Scorching Ray'], 'Misty Step is a Bonus Action');

    const mastery = { spells: ['Magic Missile'], spellbook: book, featureChoices: { 'Spell Mastery (1st)': ['Magic Missile'] }, spellSlotsUsed: [4] };
    await as('Wizard', 18, mastery);
    let f = myTurn();
    await withDice(0.5, () => castAt('Magic Missile', ['z1'], 1));
    assert.ok(hpOf(f, 'z1') < 100, 'cast with no level-1 slot');
    assert.strictEqual((await sheet()).spellSlotsUsed?.[0], 4, 'no slot spent');
    f.aria.refillResources();
    await withDice(0.5, () => castAt('Magic Missile', ['z1'], 2));
    assert.strictEqual((await sheet()).spellSlotsUsed?.[1], 1, 'a level-2 slot upcasts it');
    f.teardown();
    await as('Wizard', 17, mastery);
    f = myTurn();
    await withDice(0.5, () => castAt('Magic Missile', ['z1'], 1));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'Wizard 17: no slot, no cast');
    f.teardown();
  });

  // ── The rest at 18 (data) ──
  check('Level 18 data: Channel Divinity 4 and Divine Spark 4d8 at Cleric 18, Unarmored Movement +30, a tenth invocation, 18 Sorcery and Focus Points', async () => {
    const sheetOf = (cls: string, level: number) => ({ class: cls, level, classes: [{ class: cls, level }], stats: { str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 10 } }) as Character;
    assert.strictEqual(resourceMax(sheetOf('Cleric', 18), 'channelDivinityCleric'), 4);
    assert.strictEqual(resourceMax(sheetOf('Cleric', 17), 'channelDivinityCleric'), 3);
    assert.match(FEATURE_SPELLS['Divine Spark']!.build(sheetOf('Cleric', 18))!.text, /4d8/);
    assert.match(FEATURE_SPELLS['Divine Spark']!.build(sheetOf('Cleric', 17))!.text, /3d8/);
    assert.strictEqual(unarmoredMovementFt(sheetOf('Monk', 18)), 30);
    assert.strictEqual(unarmoredMovementFt(sheetOf('Monk', 17)), 25);
    assert.strictEqual(invocationPicks('Warlock', 17, 18), 1, 'the tenth');
    assert.strictEqual(invocationPicks('Warlock', 16, 17), 0, 'none at 17 (it was given a level early)');
    assert.strictEqual(resourceMax(sheetOf('Sorcerer', 18), 'sorceryPoints'), 18);
    assert.strictEqual(resourceMax(sheetOf('Monk', 18), 'focusPoints'), 18);
  });
});
