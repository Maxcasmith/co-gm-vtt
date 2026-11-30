// Level 20, every class (2024 PHB / SRD 5.2.1): the capstones — Primal Champion, Words of Creation, Greater Divine Intervention,
// Archdruid, Three Extra Attacks, Body and Mind, Holy Nimbus, Foe Slayer, Stroke of Luck, Arcane Apotheosis, Eldritch Master,
// Signature Spells.
//   LLM_STUB=1 npx vitest run src/combat/classes/level20.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ABILITY_DEFS, ALL_SOURCES, GREATER_DI_LOCKOUT, applyLevelUp, applyResourceRestRegain, asCastBy, attacksPerAction, freeCastKeyForSpell, levelGains, resourceCurrent, spellListAllows, spellTargetCount, targetClusterBlocker } from 'shared';
import { getStateEngine } from '@/state.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { Encounter, Round, PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { registerFight, unregisterFight } from '@/state.ts';
import { addPlayersToFight, buildPlayerParticipant } from '@/combat/runtime/lifecycle.ts';
import { SLUG, focus, aria, blocked, bootFixture, castAt, character, check, dungeon, fight, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, spellOf, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 6,
    stats: { str: 16, dex: 16, con: 16, int: 16, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined,
    resourceUses: {}, spellSlotsUsed: [], pactSlotsUsed: 0, spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {},
    skillProficiencies: [], expertiseSkills: [], inventory: [sword] as never, equipment: { mainHand: 'longsword' }, damageResistances: [], wildShape: undefined,
    ...rest,
  } as Character;
});
const use = async (abilityKey: string, extra: Record<string, unknown> = {}) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA, ...extra });
  await sleep(700);
};
const rollInitiative = async () => {
  const enc = new Encounter(SLUG); enc.arenaId = dungeon.id; enc.team(PLAYERS_TEAM_ID, 'Players');
  registerFight(SLUG, enc);
  await withDice(0, async () => { addPlayersToFight(SLUG, enc, [await sheet()], ['Aria']); await sleep(600); });
  enc.ended = true; unregisterFight(SLUG, enc);
};
const turn = (id: string, round: number) => ({ participantId: id, participantName: id, isPlayer: id !== 'z1', round });
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
export function myTurn(zombies: Record<string, { gx: number; gy: number }> = { z1: { gx: 3, gy: 5 } }) {
  const f = fight(zombies, true); // Bex stands by
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
/** Takes `cls` 19 → 20; returns what the level-up writes. */
const levelTo20 = (c: Character, cls: string) => applyLevelUp({ character: c, classes: c.classes!, className: cls, allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES }, {});

describe('Level 20', () => {
  beforeAll(async () => { await bootFixture('level20'); });
  afterAll(shutdownFixture);

  // ── Warlock: Eldritch Master ──
  check('Eldritch Master: a Warlock 20’s Magical Cunning brings back every Pact slot; a Warlock 19’s, half (rounded up)', async () => {
    for (const [level, left] of [[20, 0], [19, 2]] as const) {
      await as('Warlock', level, { pactSlotsUsed: 4 });
      aria.emit('character:magicalCunning', { characterId: ARIA });
      await sleep(600);
      assert.strictEqual((await sheet()).pactSlotsUsed, left, `Warlock ${level}`);
    }
  });

  // ── Fighter: Three Extra Attacks ──
  check('Three Extra Attacks: four attacks per Attack action at Fighter 20, three at 19', async () => {
    await as('Fighter', 20);
    assert.strictEqual(attacksPerAction(await sheet()), 4);
    await as('Fighter', 19);
    assert.strictEqual(attacksPerAction(await sheet()), 3);
  });

  // ── Barbarian: Primal Champion · Monk: Body and Mind ──
  check('Primal Champion / Body and Mind: +4 to Str and Con (Barbarian) or Dex and Wis (Monk) at 20, to a maximum of 25', async () => {
    for (const [cls, a, b] of [['Barbarian', 'str', 'con'], ['Monk', 'dex', 'wis']] as const) {
      await as(cls, 19, { stats: { str: 23, dex: 23, con: 18, int: 10, wis: 18, cha: 10 } });
      const out = levelTo20(await sheet(), cls);
      assert.strictEqual(out.stats![a], 25, `${cls}: 23 + 4 caps at 25`);
      assert.strictEqual(out.stats![b], 22, `${cls}: 18 + 4`);
      assert.strictEqual(out.stats!.int, 10, 'nothing else');
    }
  });

  // ── Ranger: Foe Slayer ──
  check('Foe Slayer: a Ranger 20’s Hunter’s Mark is a d10 (6 at the middle) — a Ranger 19’s a d6 (4)', async () => {
    for (const [level, mark] of [[20, 6], [19, 4]] as const) {
      await as('Ranger', level, { spells: ["Hunter's Mark"] });
      assert.strictEqual(asCastBy(await sheet(), spellOf("Hunter's Mark")).combat?.hooks?.[0]?.scaling?.base, level === 20 ? '1d10' : '1d6');
      const f = myTurn();
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      await castAt("Hunter's Mark", ['z1'], 1);
      f.aria.refillResources();
      await withDice(0.5, () => plainSwing('z1'));
      assert.strictEqual(100 - hpOf(f, 'z1'), 5 + 3 + mark, `Ranger ${level}`);
      f.teardown();
    }
  });

  // ── Rogue: Stroke of Luck ──
  check('Stroke of Luck: a Rogue 20’s failed check becomes a natural 20, once a rest; a missed attack becomes a Critical Hit; Rogue 19 isn’t offered', async () => {
    const offered = (r: { offers: { options: { kind: string }[] }[] }) => r.offers.some(o => o.options.some(x => x.kind === 'strokeOfLuck'));
    await as('Rogue', 20);
    let r = replyToOffers('Stroke of Luck');
    const turned = await withDice(0.5, () => rollSkillCheck(SLUG, ARIA, 'Stealth', 22)); // 11 + Dex 3 fails; 20 + 3 makes it
    r.stop();
    assert.ok(offered(r) && turned.succeeded && turned.roll === 20);
    assert.strictEqual(resourceCurrent(await sheet(), 'strokeOfLuck'), 0);
    r = replyToOffers('Stroke of Luck');
    assert.ok(!(await withDice(0.5, () => rollSkillCheck(SLUG, ARIA, 'Stealth', 22))).succeeded, 'spent until a rest');
    r.stop();
    assert.ok(!offered(r));
    await as('Rogue', 20);
    const f = myTurn();
    f.z['z1']!.creature!.ac = 40;
    r = replyToOffers('Stroke of Luck');
    const swing = await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(swing.hit && swing.isCrit, 'a 20: a Critical Hit');
    f.teardown();
    await as('Rogue', 19);
    r = replyToOffers('Stroke of Luck');
    await withDice(0.5, () => rollSkillCheck(SLUG, ARIA, 'Stealth', 22));
    r.stop();
    assert.ok(!offered(r), 'Rogue 19');
  });

  // ── Wizard: Signature Spells ──
  check('Signature Spells: a Wizard 20 casts each pick once at level 3 with no slot; an upcast spends its slot and keeps the free cast; Wizard 19 none', async () => {
    // A focus in the pack: Fireball's Material component is gated now (levels 1-3).
    const signature = { featureChoices: { 'Signature Spells': ['Fireball', 'Lightning Bolt'] }, spells: ['Fireball', 'Lightning Bolt'], inventory: [sword, focus] as never };
    const fireball = (slot: number) => withDice(0.05, () => castAt('Fireball', ['z1'], slot, { originGx: 9, originGy: 5 })); // 20 ft round z1, clear of Aria and Bex
    await as('Wizard', 20, { ...signature, spellSlotsUsed: [0, 0, 3] }); // every level 3 slot spent
    assert.strictEqual(freeCastKeyForSpell(await sheet(), 'Lightning Bolt'), 'signatureSpell2');
    // Fireball's dice aren't in its override yet (the level-3 spell pass) — the pool, the slots and the refusals tell it.
    let f = myTurn({ z1: { gx: 9, gy: 5 } });
    blocked.length = 0;
    await fireball(3);
    assert.deepStrictEqual(blocked, [], 'cast free at level 3');
    assert.strictEqual(resourceCurrent(await sheet(), 'signatureSpell1'), 0);
    assert.strictEqual((await sheet()).spellSlotsUsed?.[2], 3, 'no slot');
    f.aria.refillResources();
    await fireball(3);
    assert.ok(blocked.some(b => /slot/i.test(b)), `once a rest, and no level 3 slot left: ${JSON.stringify(blocked)}`);
    f.teardown();
    await as('Wizard', 20, signature);
    f = myTurn({ z1: { gx: 9, gy: 5 } });
    await fireball(4);
    assert.strictEqual((await sheet()).spellSlotsUsed?.[3], 1, 'the upcast spends a level 4 slot');
    assert.strictEqual(resourceCurrent(await sheet(), 'signatureSpell1'), 1, 'and keeps the free cast');
    f.teardown();
    await as('Wizard', 19, { ...signature, spellSlotsUsed: [0, 0, 3] });
    f = myTurn({ z1: { gx: 9, gy: 5 } });
    blocked.length = 0;
    await fireball(3);
    assert.ok(blocked.some(b => /slot/i.test(b)), 'Wizard 19: no slot, no cast');
    f.teardown();
  });

  // ── Sorcerer: Arcane Apotheosis ──
  check('Arcane Apotheosis: with Innate Sorcery up, a Sorcerer 20’s first Metamagic option a turn is free; the second pays; none free without Innate Sorcery or at 19', async () => {
    const known = { featureChoices: { Metamagic: ['Empowered Spell'] }, resourceUses: { sorceryPoints: 10 }, spells: ['Fire Bolt'] };
    const fireBolt = async () => {
      aria.emit('combat:spell:attack', { casterId: ARIA, casterName: 'Aria', spell: spellOf('Fire Bolt'), slotLevel: 0, targetIds: ['z1'], metamagic: ['Empowered Spell'] });
      await sleep(1500);
    };
    const points = async () => resourceCurrent(await sheet(), 'sorceryPoints');
    await as('Sorcerer', 20, known);
    let f = myTurn();
    await use('innateSorcery');
    await withDice(0.5, fireBolt);
    assert.strictEqual(await points(), 10, 'free');
    f.aria.refillResources();
    await withDice(0.5, fireBolt);
    assert.strictEqual(await points(), 9, 'one a turn');
    f.teardown();
    for (const [level, innate] of [[20, false], [19, true]] as const) {
      await as('Sorcerer', level, known);
      f = myTurn();
      if (innate) await use('innateSorcery');
      await withDice(0.5, fireBolt);
      assert.strictEqual(await points(), 9, `Sorcerer ${level}${innate ? '' : ', no Innate Sorcery'}`);
      f.teardown();
    }
  });

  // ── Druid: Archdruid ──
  check('Archdruid: Initiative gives back one expended Wild Shape use; Nature Magician turns two uses into a level 4 slot, once a Long Rest; Druid 19 neither', async () => {
    const ws = async () => resourceCurrent(await sheet(), 'wildShape');
    await as('Druid', 20, { resourceUses: { wildShape: 1 } });
    await rollInitiative();
    assert.strictEqual(await ws(), 2, 'Evergreen Wild Shape');
    await as('Druid', 20);
    await rollInitiative();
    assert.strictEqual(await ws(), 4, 'none expended: none back');
    await as('Druid', 19, { resourceUses: { wildShape: 1 } });
    await rollInitiative();
    assert.strictEqual(await ws(), 1, 'Druid 19');

    await as('Druid', 20);
    let f = myTurn();
    await use('natureMagician', { chosenItem: 'Level 4' });
    assert.strictEqual(await ws(), 2, 'two uses spent');
    assert.strictEqual((await sheet()).spellSlotsUsed?.[3], -1, 'a level 4 slot more');
    await use('natureMagician', { chosenItem: 'Level 2' });
    assert.strictEqual(await ws(), 2, 'once a Long Rest');
    f.teardown();
    await as('Druid', 19);
    f = myTurn();
    await use('natureMagician', { chosenItem: 'Level 2' });
    assert.strictEqual(await ws(), resourceCurrent(await sheet(), 'wildShape'));
    assert.ok(!(await sheet()).spellSlotsUsed?.some(n => n < 0), 'Druid 19: no slot');
    f.teardown();
  });

  // ── Paladin (Devotion): Holy Nimbus ──
  check('Holy Nimbus: a Devotion 20 lights it (a Bonus Action) — z1 starting its turn in the aura takes Cha 3 + PB 6 Radiant, Bex doesn’t; a level 5 slot buys it back; Devotion 19 can’t', async () => {
    const DEVOTION = 'Oath of Devotion';
    await as('Paladin', 20, { subclass: DEVOTION });
    let f = myTurn();
    buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
    const engine = getStateEngine(SLUG);
    await engine.trigger('beforeTurn', turn('z1', 1));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'not lit yet');
    await use('holyNimbus');
    assert.strictEqual(resourceCurrent(await sheet(), 'holyNimbus'), 0);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    await engine.trigger('beforeTurn', turn('z1', 1));
    assert.strictEqual(100 - hpOf(f, 'z1'), 3 + 6, 'Cha + Proficiency Bonus');
    const bex = f.bex!.currentHp;
    await engine.trigger('beforeTurn', turn(BEX, 1));
    assert.strictEqual(f.bex!.currentHp, bex, 'not an ally');
    await use('holyNimbusSlot', { chosenItem: 'Level 4' });
    assert.strictEqual(resourceCurrent(await sheet(), 'holyNimbus'), 0, 'a level 4 slot won’t do');
    await use('holyNimbusSlot', { chosenItem: 'Level 5' });
    assert.strictEqual(resourceCurrent(await sheet(), 'holyNimbus'), 1, 'a level 5 slot buys it back');
    assert.strictEqual((await sheet()).spellSlotsUsed?.[4], 1);
    f.teardown();
    await as('Paladin', 19, { subclass: DEVOTION });
    f = myTurn();
    buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
    await use('holyNimbus');
    await getStateEngine(SLUG).trigger('beforeTurn', turn('z1', 1));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'Devotion 19');
    f.teardown();
    await as('Paladin', 19, { subclass: DEVOTION, spells: [] });
    const nineteen = measureHero(await sheet()).dpr;
    await as('Paladin', 20, { subclass: DEVOTION, spells: [] });
    assert.ok(measureHero(await sheet()).dpr > nineteen + 9, 'measureHero counts it');
  });

  // ── Bard: Words of Creation ──
  check('Words of Creation: Power Word Heal and Kill always prepared at Bard 20, each taking a second creature within 10 ft of the first; Bard 19 one', async () => {
    assert.deepStrictEqual(levelGains('Bard', 20).spells.map(x => x.name), ['Power Word Heal', 'Power Word Kill']);
    for (const name of ['Power Word Heal', 'Power Word Kill']) {
      await as('Bard', 20);
      const shaped = asCastBy(await sheet(), spellOf(name));
      assert.strictEqual(spellTargetCount(shaped, 9, 20).max, 2, `${name}: two`);
      assert.strictEqual(targetClusterBlocker(shaped, [{ name: 'a', gx: 0, gy: 0 }, { name: 'b', gx: 2, gy: 0 }]), undefined, '10 ft apart');
      assert.ok(targetClusterBlocker(shaped, [{ name: 'a', gx: 0, gy: 0 }, { name: 'b', gx: 3, gy: 0 }]), '15 ft apart');
      await as('Bard', 19);
      assert.strictEqual(spellTargetCount(asCastBy(await sheet(), spellOf(name)), 9, 19).max, 1, `${name}: Bard 19`);
    }
  });

  // ── Cleric: Greater Divine Intervention ──
  check('Greater Divine Intervention: a Cleric 20 can pick Wish; cast, it locks Divine Intervention for 2d4 Long Rests (6 here); Cleric 19 can’t pick it', async () => {
    const choice = ABILITY_DEFS['divineIntervention']!.spellListChoice!;
    await as('Cleric', 19);
    assert.ok(!spellListAllows(choice, spellOf('Wish'), await sheet()), 'Cleric 19');
    await as('Cleric', 20);
    assert.ok(spellListAllows(choice, spellOf('Wish'), await sheet()));
    const f = myTurn();
    await use('divineIntervention', { chosenItem: 'Wish' });
    assert.strictEqual((await sheet()).divineIntervention, 'Wish');
    assert.strictEqual(freeCastKeyForSpell(await sheet(), 'Wish'), 'divineIntervention');
    f.aria.refillResources();
    // Wish's override is still a stub (the level-9 spell pass): aimed at oneself it reads as a smite armed for the next hit,
    // so it's aimed at z1 here — only how it's paid matters to this feature.
    await withDice(0.5, () => castAt('Wish', ['z1'], 9));
    let me = await sheet();
    assert.strictEqual(me.resourceUses?.[GREATER_DI_LOCKOUT], 6, '2d4 (3 each)');
    assert.strictEqual(resourceCurrent(me, 'divineIntervention'), 0);
    f.teardown();
    for (let rest = 1; rest <= 6; rest++) {
      me = { ...me, resourceUses: applyResourceRestRegain(me, 'long') };
      assert.strictEqual(resourceCurrent(me, 'divineIntervention'), rest < 6 ? 0 : 1, `after Long Rest ${rest}`);
    }
    assert.strictEqual(me.resourceUses?.[GREATER_DI_LOCKOUT], undefined);
  });
});
