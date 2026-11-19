// Level 17, every class (2024 PHB / SRD 5.2.1): Improved Brutal Strike (two blows, 2d10), Supreme Healing, Quivering Palm,
// Precise Hunter, Thief's Reflexes, and the data (9th-level slots, Mystic Arcanum 9th, Metamagic, Action Surge ×2, Indomitable ×3).
//   LLM_STUB=1 npx vitest run src/combat/classes/level17.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { levelGains, martialArtsDie, resourceCurrent, resourceMax, spellSlotTable } from 'shared';
import { getStateEngine } from '@/state.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Encounter, Participant, Round, PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { registerFight, unregisterFight } from '@/state.ts';
import { addPlayersToFight } from '@/combat/runtime/lifecycle.ts';
import { SLUG, aria, bootFixture, castAt, character, check, dungeon, fight, hasHookOf, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 6,
    stats: { str: 16, dex: 16, con: 10, int: 16, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, skillProficiencies: [],
    inventory: [sword] as never, equipment: { mainHand: 'longsword' }, damageResistances: [],
    ...rest,
  } as Character;
});
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
function myTurn(zombies: Record<string, { gx: number; gy: number }> = { z1: { gx: 3, gy: 5 } }) {
  const f = fight(zombies, true); // Bex stands by
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const offers = (r: { offers: { options: { kind: string; spellName: string }[] }[] }, kind: string) => r.offers.flatMap(o => o.options.filter(x => x.kind === kind).map(x => x.spellName));

describe('Level 17', () => {
  beforeAll(async () => { await bootFixture('level17'); });
  afterAll(shutdownFixture);

  // ── Barbarian: Improved Brutal Strike (17) ──
  check('Improved Brutal Strike: a Reckless Barbarian 17 picks two blows (pairs only) for +2d10 — pushed and hamstrung; Barbarian 16 one blow, 1d10', async () => {
    await as('Barbarian', 17);
    let f = myTurn();
    f.aria.activeEffects.push('Reckless');
    let r = replyToOffers('Forceful Blow + Hamstring Blow');
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.strictEqual(offers(r, 'brutalStrike').length, 6, 'every pair of the four blows');
    assert.ok(offers(r, 'brutalStrike').every(n => n.includes(' + ')), 'pairs only');
    assert.strictEqual(100 - hpOf(f, 'z1'), 5 + 3 + 12, 'Longsword 5 + Str 3 + 2d10 (6 each)');
    assert.strictEqual(dungeon.positions!.z1!.gx, 6, 'pushed 15 ft');
    assert.ok(hasHookOf('z1', 'speedModifier'), 'and hamstrung');
    f.teardown();
    await as('Barbarian', 16);
    f = myTurn();
    f.aria.activeEffects.push('Reckless');
    r = replyToOffers('Forceful Blow');
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.strictEqual(offers(r, 'brutalStrike').length, 4, 'one blow each');
    assert.strictEqual(100 - hpOf(f, 'z1'), 5 + 3 + 6, '1d10');
    f.teardown();
    await as('Barbarian', 16, { spells: [] });
    const sixteen = measureHero(await sheet()).dpr;
    await as('Barbarian', 17, { spells: [] });
    assert.ok(measureHero(await sheet()).dpr >= sixteen + 5, 'measureHero: 2d10');
  });

  // ── Cleric (Life): Supreme Healing ──
  check('Supreme Healing: a Life 17 Cure Wounds heals its dice at their highest (16) + Wis 3 + Disciple of Life 3; a Life 16 rolls them', async () => {
    for (const [level, healed] of [[17, 16 + 3 + 3], [16, 2 + 3 + 3]] as const) {
      await as('Cleric', level, { subclass: 'Life Domain', spells: ['Cure Wounds'] });
      const f = myTurn();
      f.bex!.currentHp = 5;
      await withDice(0.05, () => castAt('Cure Wounds', [BEX], 1)); // 2d8, each die a 1 when rolled
      assert.strictEqual(f.bex!.currentHp, 5 + healed, `Life ${level}`);
      f.teardown();
    }
  });

  // ── Monk (Open Hand): Quivering Palm ──
  check('Quivering Palm: an Open Hand 17 sets it on an Unarmed Strike hit (4 Focus), then ends it with her second attack — failed Con save, 10d12 Force; Open Hand 16 isn’t offered', async () => {
    const OPEN_HAND = 'Warrior of the Open Hand';
    const fist = { id: 'unarmed-strike', name: 'Unarmed Strike' };
    const punch = (reply: string) => withDice(0.5, async () => {
      const r = replyToOffers(reply);
      aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: fist, actionType: 'action' });
      await sleep(1500);
      r.stop();
      return offers(r, 'quiveringPalm');
    });
    await as('Monk', 17, { subclass: OPEN_HAND, inventory: [], equipment: {} });
    const f = myTurn();
    assert.deepStrictEqual(await punch('Quivering Palm'), ['Quivering Palm']);
    assert.strictEqual(resourceCurrent(await sheet(), 'focusPoints'), 17 - 4);
    assert.strictEqual(f.aria.quiveringPalm, 'z1');
    assert.strictEqual(f.aria.attacksLeft, 1, 'Extra Attack: one left');
    const before = hpOf(f, 'z1');
    await withDice(0.5, async () => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey: 'quiveringPalm', targetId: ARIA }); await sleep(800); });
    assert.strictEqual(before - hpOf(f, 'z1'), 70, '10d12 (7 each), Con save failed vs DC 17');
    assert.strictEqual(f.aria.attacksLeft, 0, 'it took the second attack');
    assert.strictEqual(f.aria.quiveringPalm, undefined, 'ended');
    f.teardown();
    await as('Monk', 16, { subclass: OPEN_HAND, inventory: [], equipment: {} });
    const g = myTurn();
    assert.deepStrictEqual(await punch('Quivering Palm'), [], 'Open Hand 16');
    g.teardown();
    const sixteen = measureHero(await sheet()).dpr;
    await as('Monk', 17, { subclass: OPEN_HAND, inventory: [], equipment: {} });
    assert.ok(measureHero(await sheet()).dpr >= sixteen + 16, 'measureHero counts it');
  });

  // ── Ranger: Precise Hunter ──
  check("Precise Hunter: a Ranger 17 has Advantage against the creature her Hunter's Mark is on — not another; Ranger 16 none", async () => {
    const preciseOn = async (target: string) => (await withDice(0.5, () => plainSwing(target))).breakdown.modeSources.some(m => m.label === 'Precise Hunter' && m.sign > 0);
    for (const [level, precise] of [[17, true], [16, false]] as const) {
      await as('Ranger', level, { spells: ["Hunter's Mark"] });
      const f = myTurn({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 4 } });
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      await castAt("Hunter's Mark", ['z1'], 1);
      f.aria.refillResources();
      assert.strictEqual(await preciseOn('z1'), precise, `Ranger ${level}, the mark`);
      f.aria.refillResources();
      assert.strictEqual(await preciseOn('z2'), false, `Ranger ${level}, unmarked`);
      f.teardown();
    }
  });

  // ── Rogue (Thief): Thief's Reflexes ──
  check("Thief's Reflexes: a second round-1 turn at Initiative − 10 — between the right two, or last; none in round 2; dying on it moves the order on", async () => {
    const order = (inits: Record<string, number>, reflexes: string[], turns: number, kill?: { at: number; id: string }) => {
      const enc = new Encounter(SLUG);
      for (const [id, initiative] of Object.entries(inits)) enc.addToTurnOrder(new Participant({ id, name: id, initiative, isPlayer: true, teamId: PLAYERS_TEAM_ID, currentHp: 10, maxHp: 10 }));
      enc.reflexes = [...reflexes];
      enc.beginCombat();
      const seen = [`${enc.currentRound!.number}:${enc.currentActor!.id}`];
      for (let i = 1; i < turns; i++) {
        if (kill?.at === i) enc.removeFromTurnOrder(kill.id); else enc.advanceTurn();
        seen.push(`${enc.currentRound!.number}:${enc.currentActor!.id}`);
      }
      return seen;
    };
    assert.deepStrictEqual(order({ rogue: 20, gob: 15, bear: 5 }, ['rogue'], 7), ['1:rogue', '1:gob', '1:rogue', '1:bear', '2:rogue', '2:gob', '2:bear']);
    assert.deepStrictEqual(order({ gob: 15, rogue: 12 }, ['rogue'], 5), ['1:gob', '1:rogue', '1:rogue', '2:gob', '2:rogue'], 'last in the round');
    assert.deepStrictEqual(order({ rogue: 20, gob: 15, bear: 5 }, [], 4), ['1:rogue', '1:gob', '1:bear', '2:rogue'], 'no feature');
    assert.deepStrictEqual(order({ rogue: 20, gob: 15, bear: 5 }, ['rogue'], 4, { at: 3, id: 'rogue' }), ['1:rogue', '1:gob', '1:rogue', '1:bear'], 'dies on the second turn');

    for (const [level, owed] of [[17, true], [16, false]] as const) {
      await as('Rogue', level, { subclass: 'Thief' });
      const enc = new Encounter(SLUG); enc.arenaId = dungeon.id; enc.team(PLAYERS_TEAM_ID, 'Players');
      registerFight(SLUG, enc);
      addPlayersToFight(SLUG, enc, [await sheet()], ['Aria']);
      await sleep(300);
      assert.strictEqual(enc.reflexes.includes(ARIA), owed, `Thief ${level}`);
      enc.ended = true; unregisterFight(SLUG, enc);
    }
  });

  // ── The rest at 17 (data) ──
  check('Level 17 data: 9th-level slots (full casters), 5th for half casters, Mystic Arcanum (9th), two Metamagic, Action Surge ×2, Indomitable ×3, Rage 6, Martial Arts d12, Devotion spells', async () => {
    const sheetOf = (cls: string, level: number) => ({ class: cls, level, classes: [{ class: cls, level }] }) as Character;
    for (const cls of ['Bard', 'Cleric', 'Druid', 'Sorcerer', 'Wizard']) {
      assert.strictEqual(spellSlotTable(sheetOf(cls, 17)).slots[8], 1, `${cls} 17`);
      assert.ok(!spellSlotTable(sheetOf(cls, 16)).slots[8], `${cls} 16`);
    }
    for (const cls of ['Paladin', 'Ranger']) {
      assert.ok((spellSlotTable(sheetOf(cls, 17)).slots[4] ?? 0) >= 1, `${cls} 17: a 5th`);
      assert.ok(!spellSlotTable(sheetOf(cls, 16)).slots[4], `${cls} 16`);
    }
    assert.ok(levelGains('Warlock', 17).choices.some(c => c.kind === 'spell' && c.spellLevel === 9));
    assert.strictEqual(resourceMax(sheetOf('Warlock', 17), 'mysticArcanum9'), 1);
    assert.ok(levelGains('Sorcerer', 17).choices.some(c => 'key' in c && c.key === 'Metamagic' && 'count' in c && c.count === 2));
    assert.strictEqual(resourceMax(sheetOf('Fighter', 17), 'actionSurge'), 2);
    assert.strictEqual(resourceMax(sheetOf('Fighter', 16), 'actionSurge'), 1);
    assert.strictEqual(resourceMax(sheetOf('Fighter', 17), 'indomitable'), 3);
    assert.strictEqual(resourceMax(sheetOf('Barbarian', 17), 'rage'), 6);
    assert.strictEqual(martialArtsDie(17), '1d12');
    assert.ok(levelGains('Wizard', 17, 'Evoker').choices.some(c => 'key' in c && c.key === 'Evocation Savant'));
    assert.deepStrictEqual(levelGains('Paladin', 17, 'Oath of Devotion').spells.map(s => s.name), ['Commune', 'Flame Strike']);
  });
});
