// Level 15, every class (2024 PHB / SRD 5.2.1): Persistent Rage, Improved Elemental Fury, Superior Critical, Perfect Focus,
// Smite of Protection, Superior Hunter's Defense, Slippery Mind, Mystic Arcanum (8th), 8th-level slots.
//   LLM_STUB=1 npx vitest run src/combat/classes/level15.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { bardicDie, invocationPicks, levelGains, proficientSaves, resourceCurrent, resourceMax, spellSlotTable, withFeatureRange, spellRangeFeet } from 'shared';
import { saveModifiers } from '@/combat/runtime/rolls.ts';
import { getStateEngine } from '@/state.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { auraCover } from '@/combat/runtime/auras.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { registerFight, unregisterFight } from '@/state.ts';
import { Encounter, Round, PLAYERS_TEAM_ID } from '@/domain/encounter.ts';
import { addPlayersToFight, buildPlayerParticipant } from '@/combat/runtime/lifecycle.ts';
import { SLUG, bootFixture, castAttack, character, check, dungeon, fight, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, smiteSwing, spellOf, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const turn = (id: string, round: number) => ({ participantId: id, participantName: id, isPlayer: id !== 'z1', round });
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 5,
    stats: { str: 16, dex: 16, con: 10, int: 16, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, skillProficiencies: [],
    inventory: [sword] as never, equipment: { mainHand: 'longsword' }, damageResistances: [],
    ...rest,
  } as Character;
});
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
/** Rolls Initiative: Aria joins a fresh fight (the "when you roll Initiative" features fire), then it's torn down. */
const rollInitiative = async () => {
  const enc = new Encounter(SLUG); enc.arenaId = dungeon.id; enc.team(PLAYERS_TEAM_ID, 'Players');
  registerFight(SLUG, enc);
  await withDice(0, async () => { addPlayersToFight(SLUG, enc, [await sheet()], ['Aria']); await sleep(600); });
  enc.ended = true; unregisterFight(SLUG, enc);
};
function myTurn(zombies: Record<string, { gx: number; gy: number }> = { z1: { gx: 3, gy: 5 } }) {
  const f = fight(zombies, true); // Bex stands by
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const uses = async (key: string) => resourceCurrent(await sheet(), key);

describe('Level 15', () => {
  beforeAll(async () => { await bootFixture('level15'); });
  afterAll(shutdownFixture);

  // ── Barbarian: Persistent Rage ──
  check('Persistent Rage: a Barbarian 15 at half her Rages or less gets them all back on Initiative, once per Long Rest; Barbarian 14 doesn\'t', async () => {
    await as('Barbarian', 15, { resourceUses: { rage: 3 } }); // 3 of 5 left: kept for a worse day
    await rollInitiative();
    assert.strictEqual(await uses('rage'), 3, 'more than half left');
    assert.strictEqual(await uses('persistentRage'), 1);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, resourceUses: { ...c.resourceUses, rage: 2 } }));
    await rollInitiative();
    assert.strictEqual(await uses('rage'), 5, 'all back');
    assert.strictEqual(await uses('persistentRage'), 0);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, resourceUses: { ...c.resourceUses, rage: 0 } }));
    await rollInitiative();
    assert.strictEqual(await uses('rage'), 0, 'once per Long Rest');
    await as('Barbarian', 14, { resourceUses: { rage: 0 } });
    await rollInitiative();
    assert.strictEqual(await uses('rage'), 0, 'Barbarian 14');
  });

  // ── Monk: Perfect Focus ──
  check('Perfect Focus: a Monk 15 with Uncanny Metabolism spent gets Focus back up to 4 on Initiative; not above 3; Monk 14 none', async () => {
    await as('Monk', 15, { resourceUses: { uncannyMetabolism: 0, focusPoints: 1 } });
    await rollInitiative();
    assert.strictEqual(await uses('focusPoints'), 4);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, resourceUses: { ...c.resourceUses, focusPoints: 5 } }));
    await rollInitiative();
    assert.strictEqual(await uses('focusPoints'), 5, 'more than 3: nothing');
    await as('Monk', 15, { resourceUses: { focusPoints: 1 } });
    await rollInitiative();
    assert.strictEqual(await uses('focusPoints'), 15, 'Uncanny Metabolism used instead: full');
    assert.strictEqual(await uses('uncannyMetabolism'), 0);
    await as('Monk', 14, { resourceUses: { uncannyMetabolism: 0, focusPoints: 1 } });
    await rollInitiative();
    assert.strictEqual(await uses('focusPoints'), 1, 'Monk 14');
  });

  // ── Druid: Improved Elemental Fury ──
  check('Improved Elemental Fury: Primal Strike is 2d8 at Druid 15 (1d8 at 14); measureHero counts it', async () => {
    for (const [level, extra] of [[15, 10], [14, 5]] as const) {
      await as('Druid', level, { featureChoices: { 'Elemental Fury': ['Primal Strike'] } });
      const f = myTurn();
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      await withDice(0.5, () => plainSwing('z1'));
      assert.strictEqual(100 - hpOf(f, 'z1'), 8 + extra, `Druid ${level}`);
      f.teardown();
    }
    await as('Druid', 14, { featureChoices: { 'Elemental Fury': ['Primal Strike'] }, spells: [] });
    const fourteen = measureHero(await sheet()).dpr;
    await as('Druid', 15, { featureChoices: { 'Elemental Fury': ['Primal Strike'] }, spells: [] });
    assert.ok(measureHero(await sheet()).dpr >= fourteen + 4.5);
  });

  check('Improved Elemental Fury: with Potent Spellcasting a Druid cantrip reaches 300 ft farther — Thorn Whip hits z1 55 ft off; not at 14, not with Primal Strike, not a leveled spell', async () => {
    const whip = spellOf('Thorn Whip');
    const potent = { featureChoices: { 'Elemental Fury': ['Potent Spellcasting'] } };
    await as('Druid', 15, potent);
    assert.strictEqual(spellRangeFeet(withFeatureRange(await sheet(), whip)), 330);
    assert.strictEqual(spellRangeFeet(withFeatureRange(await sheet(), spellOf('Ice Knife'))), spellRangeFeet(spellOf('Ice Knife')), 'a leveled spell');
    await as('Druid', 15, { featureChoices: { 'Elemental Fury': ['Primal Strike'] } });
    assert.strictEqual(spellRangeFeet(withFeatureRange(await sheet(), whip)), 30, 'Primal Strike picked');
    for (const [level, reaches] of [[15, true], [14, false]] as const) {
      await as('Druid', level, potent);
      const f = myTurn({ z1: { gx: 13, gy: 5 } });
      await withDice(0.9, () => castAttack('Thorn Whip', ['z1']));
      assert.strictEqual(hpOf(f, 'z1') < 100, reaches, `Druid ${level}`);
      f.teardown();
    }
  });

  // ── Fighter (Champion): Superior Critical ──
  check('Superior Critical: a Champion 15 crits on 18 (hits AC 30, dice twice); a Champion 14 misses; measureHero counts it', async () => {
    const at18 = (18 - 0.5) / 20; // the d20 lands on 18
    for (const [level, crit] of [[15, true], [14, false]] as const) {
      await as('Fighter', level, { subclass: 'Champion' });
      const f = myTurn();
      f.z['z1']!.creature!.ac = 30;
      const r = await withDice(at18, () => plainSwing('z1'));
      assert.strictEqual(!!(r.hit && r.isCrit), crit, `Champion ${level}`);
      if (crit) assert.strictEqual(r.critRolls?.length, 2);
      f.teardown();
    }
    await as('Fighter', 14, { subclass: 'Champion', spells: [] });
    const fourteen = measureHero(await sheet()).dpr;
    await as('Fighter', 15, { subclass: 'Champion', spells: [] });
    assert.ok(measureHero(await sheet()).dpr > fourteen);
  });

  // ── Paladin (Devotion): Smite of Protection ──
  check("Smite of Protection: a Devotion 15's Divine Smite gives her and Bex (in her aura) Half Cover until her next turn; Devotion 14 doesn't", async () => {
    const smiter = { subclass: 'Oath of Devotion', spells: ['Divine Smite'], spellSources: { 'Divine Smite': "Paladin's Smite" } };
    await as('Paladin', 15, smiter);
    const f = myTurn();
    assert.strictEqual(await auraCover(SLUG, BEX, 'none'), 'none', 'not before the smite');
    await withDice(0.99, () => smiteSwing('Divine Smite', 'z1', 1));
    assert.ok(hpOf(f, 'z1') < 100, 'it hit');
    assert.strictEqual(await auraCover(SLUG, BEX, 'none'), 'half', 'Bex');
    assert.strictEqual(await auraCover(SLUG, ARIA, 'none'), 'half', 'the paladin');
    dungeon.positions!.Bex = { gx: 2, gy: 9 }; // 20 ft off: outside the 10-foot aura
    assert.strictEqual(await auraCover(SLUG, BEX, 'none'), 'none', 'out of the aura');
    const engine = getStateEngine(SLUG);
    await engine.trigger('afterTurn', turn(ARIA, 1));
    await engine.trigger('beforeTurn', turn(ARIA, 2));
    assert.strictEqual(await auraCover(SLUG, ARIA, 'none'), 'none', 'gone at the start of her next turn');
    f.teardown();
    await as('Paladin', 14, smiter);
    const g = myTurn();
    await withDice(0.99, () => smiteSwing('Divine Smite', 'z1', 1));
    assert.ok(hpOf(g, 'z1') < 100, 'it hit');
    assert.strictEqual(await auraCover(SLUG, BEX, 'none'), 'none', 'Devotion 14');
    g.teardown();
  });

  // ── Ranger (Hunter): Superior Hunter's Defense ──
  check("Superior Hunter's Defense: a Hunter 15 takes a Reaction to resist Fire for the rest of the turn; Cold isn't; next turn asks again; Hunter 14 isn't offered", async () => {
    const DEFENSE = "Superior Hunter's Defense";
    const hit = async (damageType: string, reply: string | null) => {
      const r = replyToOffers(reply);
      const ctx = await getStateEngine(SLUG).trigger('beforeDamage', { sourceId: 'z1', targetId: ARIA, targetName: 'Aria', amount: 20, damageType, sourceName: 'Lash' });
      r.stop();
      return { amount: ctx.amount, offered: r.offers.some(o => o.options.some(x => x.kind === 'huntersDefense')) };
    };
    await as('Ranger', 15, { subclass: 'Hunter' });
    const f = myTurn();
    buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
    assert.deepStrictEqual(await hit('Fire', DEFENSE), { amount: 10, offered: true });
    assert.ok(!f.aria.hasResource('reaction'), 'a Reaction');
    assert.deepStrictEqual(await hit('Fire', DEFENSE), { amount: 10, offered: false }, 'same type, same turn: no ask');
    assert.deepStrictEqual(await hit('Cold', DEFENSE), { amount: 20, offered: false }, 'another type (and no Reaction left)');
    const round = new Round(2); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
    assert.deepStrictEqual(await hit('Fire', null), { amount: 20, offered: true }, 'next turn: asked again, declined');
    f.teardown();
    await as('Ranger', 15, { subclass: 'Hunter', damageResistances: ['Fire'] });
    const h = myTurn();
    buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
    assert.deepStrictEqual(await hit('Fire', DEFENSE), { amount: 10, offered: false }, 'already resistant: no stacking');
    h.teardown();
    await as('Ranger', 14, { subclass: 'Hunter' });
    const g = myTurn();
    buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
    assert.deepStrictEqual(await hit('Fire', DEFENSE), { amount: 20, offered: false }, 'Hunter 14');
    g.teardown();
  });

  // ── Rogue: Slippery Mind ──
  check('Slippery Mind: a Rogue 15 adds Proficiency to Wisdom and Charisma saves (Dex/Int already); Rogue 14 only Dex and Int; measureHero sees it', async () => {
    const proficient = async (ability: 'wis' | 'cha' | 'str') => saveModifiers(getStateEngine(SLUG), ARIA, (await sheet()).stats, await sheet(), ability).some(l => l.label === 'Proficiency');
    await as('Rogue', 15);
    assert.ok(await proficient('wis') && await proficient('cha') && !await proficient('str'));
    assert.deepStrictEqual(proficientSaves(await sheet()).sort(), ['cha', 'dex', 'int', 'wis']);
    const fifteen = measureHero(await sheet()).save;
    await as('Rogue', 14);
    assert.ok(!await proficient('wis') && !await proficient('cha'));
    assert.deepStrictEqual(proficientSaves(await sheet()).sort(), ['dex', 'int']);
    assert.ok(fifteen > measureHero(await sheet()).save, 'the Wisdom save counts in the party profile');
    await as('Monk', 14);
    assert.strictEqual(proficientSaves(await sheet()).length, 6, 'Disciplined Survivor still: all six');
  });

  // ── The rest at 15 (data) ──
  check('Level 15 data: an 8th-level slot for every full caster (none at 14), Bardic d12, Mystic Arcanum (8th), a ninth invocation, Evocation Savant, 15 Focus', async () => {
    const sheetOf = (cls: string, level: number) => ({ class: cls, level, classes: [{ class: cls, level }] }) as Character;
    for (const cls of ['Bard', 'Cleric', 'Druid', 'Sorcerer', 'Wizard']) {
      assert.strictEqual(spellSlotTable(sheetOf(cls, 15)).slots[7], 1, `${cls} 15`);
      assert.ok(!spellSlotTable(sheetOf(cls, 14)).slots[7], `${cls} 14`);
    }
    assert.strictEqual(bardicDie(15), 12);
    assert.strictEqual(bardicDie(14), 10);
    assert.ok(levelGains('Warlock', 15).choices.some(c => c.kind === 'spell' && c.spellLevel === 8));
    assert.strictEqual(resourceMax(sheetOf('Warlock', 15), 'mysticArcanum8'), 1);
    assert.strictEqual(resourceCurrent(sheetOf('Warlock', 14), 'mysticArcanum8'), 0);
    assert.strictEqual(invocationPicks('Warlock', 14, 15), 1, 'the ninth');
    assert.ok(levelGains('Wizard', 15, 'Evoker').choices.some(c => c.key === 'Evocation Savant'));
    assert.strictEqual(resourceMax(sheetOf('Monk', 15), 'focusPoints'), 15);
  });
});
