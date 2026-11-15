// Level 14, every class (2024 PHB / SRD 5.2.1): Intimidating Presence, Peerless Skill, Improved Blessed Strikes, Nature's
// Sanctuary, Disciplined Survivor, Restoring Touch, Nature's Veil, Devious Strikes, Dragon Wings, Hurl Through Hell, Overchannel.
//   LLM_STUB=1 npx vitest run src/combat/classes/level14.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { FEATURE_SPELLS, levelGains, resourceCurrent } from 'shared';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { getStateEngine } from '@/state.ts';
import { rollSavingThrow, rollSkillCheck, saveModifiers } from '@/combat/runtime/rolls.ts';
import { auraCover, auraSaveLines } from '@/combat/runtime/auras.ts';
import { buildPlayerParticipant } from '@/combat/runtime/lifecycle.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { SLUG, aria, bootFixture, castAt, character, check, conditionsOf, dungeon, fight, hasCondition, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 5,
    stats: { str: 16, dex: 16, con: 10, int: 16, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, skillProficiencies: [],
    inventory: [sword] as never, equipment: { mainHand: 'longsword' },
    ...rest,
  } as Character;
});
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
function myTurn() {
  const f = fight({ z1: { gx: 3, gy: 5 } }, true); // Bex stands by
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const use = async (abilityKey: string, extra: Record<string, unknown> = {}) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA, ...extra });
  await sleep(700);
};
const castFeature = async (name: string, targetIds: string[], roll: number) => {
  const spell = FEATURE_SPELLS[name]!.build(await sheet())!;
  await withDice(roll, async () => { aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell, slotLevel: 0, targetIds }); await sleep(2000); });
};
const offered = (r: { offers: { options: { kind: string }[] }[] }, kind: string) => r.offers.some(o => o.options.some(x => x.kind === kind));
const turn = (id: string, round: number) => ({ participantId: id, participantName: id, isPlayer: id !== 'z1', round });

describe('Level 14', () => {
  beforeAll(async () => { await bootFixture('level14'); });
  afterAll(shutdownFixture);

  // ── Barbarian (Berserker): Intimidating Presence ──
  check('Intimidating Presence: Berserker 14 Frightens z1 (Wis save); then a Rage use pays for it; Berserker 13 hasn\'t got it', async () => {
    await as('Barbarian', 14, { subclass: 'Path of the Berserker' });
    const f = myTurn();
    await castFeature('Intimidating Presence', ['z1'], 0.05);
    assert.ok(conditionsOf(f, 'z1').includes('Frightened'));
    assert.strictEqual(resourceCurrent(await sheet(), 'intimidatingPresence'), 0);
    const rage = resourceCurrent(await sheet(), 'rage');
    f.aria.refillResources();
    await castFeature('Intimidating Presence', ['z1'], 0.05);
    assert.strictEqual(resourceCurrent(await sheet(), 'rage'), rage - 1, 'a Rage use the second time');
    f.teardown();
    await as('Barbarian', 13, { subclass: 'Path of the Berserker' });
    assert.ok(!FEATURE_SPELLS['Intimidating Presence']!.owns(await sheet()));
  });

  // ── Bard (Lore): Peerless Skill ──
  check('Peerless Skill: a failed check takes the Bardic d10 — spent only if it turns the roll; an attack roll is offered too; Lore 13 none', async () => {
    await as('Bard', 14, { subclass: 'College of Lore' });
    let r = replyToOffers('Peerless Skill');
    const near = await withDice(0.5, () => rollSkillCheck(SLUG, ARIA, 'Stealth', 18)); // 11 + Dex 3 + Jack of All Trades 2 = 16; +6 makes it
    r.stop();
    assert.ok(near.succeeded && near.breakdown?.modifiers.some(m => m.label === 'Peerless Skill (1d10)'));
    const spent = resourceCurrent(await sheet(), 'bardicInspiration');
    r = replyToOffers('Peerless Skill');
    await withDice(0.5, () => rollSkillCheck(SLUG, ARIA, 'Stealth', 30)); // still short: kept
    r.stop();
    assert.strictEqual(resourceCurrent(await sheet(), 'bardicInspiration'), spent, 'not spent on a miss');
    const f = myTurn();
    f.z['z1']!.creature!.ac = 30;
    r = replyToOffers(null);
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(offered(r, 'peerlessSkill'), 'an attack roll');
    f.teardown();
    await as('Bard', 13, { subclass: 'College of Lore' });
    r = replyToOffers(null);
    await withDice(0.5, () => rollSkillCheck(SLUG, ARIA, 'Stealth', 15));
    r.stop();
    assert.ok(!offered(r, 'peerlessSkill'), 'Lore 13');
  });

  // ── Cleric: Improved Blessed Strikes ──
  check('Improved Blessed Strikes: Divine Strike is 2d8 at Cleric 14 (1d8 at 13); Potent Spellcasting gives twice Wis in Temporary HP', async () => {
    for (const [level, extra] of [[14, 10], [13, 5]] as const) {
      await as('Cleric', level, { featureChoices: { 'Blessed Strikes': ['Divine Strike'] } });
      const f = myTurn();
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      await withDice(0.5, () => plainSwing('z1'));
      assert.strictEqual(100 - hpOf(f, 'z1'), 8 + extra, `Cleric ${level}`);
      f.teardown();
    }
    await as('Cleric', 14, { featureChoices: { 'Blessed Strikes': ['Potent Spellcasting'] } });
    const f = myTurn();
    buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
    await withDice(0.5, () => castAt('Sacred Flame', ['z1'], 0));
    assert.strictEqual(f.aria.tempHp, 6, '2 × Wis 3');
    f.teardown();
  });

  // ── Druid (Land): Nature's Sanctuary ──
  check('Nature\'s Sanctuary: a Land 14 (Arid) spends a Wild Shape use — Bex beside her gets Half Cover and Fire Resistance; not before', async () => {
    await as('Druid', 14, { subclass: 'Circle of the Land', featureChoices: { Land: ['Arid'] } });
    const f = myTurn();
    assert.strictEqual(await auraCover(SLUG, BEX, 'none'), 'none', 'not up yet');
    const uses = resourceCurrent(await sheet(), 'wildShape');
    await use('naturesSanctuary');
    assert.strictEqual(resourceCurrent(await sheet(), 'wildShape'), uses - 1);
    assert.strictEqual(await auraCover(SLUG, BEX, 'none'), 'half');
    assert.ok((await auraSaveLines(SLUG, BEX, 'dex')).some(l => l.value === 2), 'Half Cover on a Dex save');
    const fire = await getStateEngine(SLUG).trigger('beforeDamage', { sourceId: 'z1', targetId: BEX, targetName: 'Bex', amount: 20, damageType: 'Fire', sourceName: 'Fire Lash' });
    assert.strictEqual(fire.amount, 10, 'Fire Resistance');
    f.teardown();
  });

  // ── Monk: Disciplined Survivor ──
  check('Disciplined Survivor: a Monk 14 adds Proficiency to every save, and rerolls a failed one for a Focus Point; Monk 13 neither', async () => {
    await as('Monk', 14);
    assert.ok(saveModifiers(getStateEngine(SLUG), ARIA, (await sheet()).stats, await sheet(), 'cha').some(l => l.label === 'Proficiency'));
    const focus = resourceCurrent(await sheet(), 'focusPoints');
    let r = replyToOffers('Disciplined Survivor');
    await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'cha', 30));
    r.stop();
    assert.ok(offered(r, 'disciplinedSurvivor'));
    assert.strictEqual(resourceCurrent(await sheet(), 'focusPoints'), focus - 1);
    await as('Monk', 13);
    assert.ok(!saveModifiers(getStateEngine(SLUG), ARIA, (await sheet()).stats, await sheet(), 'cha').some(l => l.label === 'Proficiency'));
    r = replyToOffers(null);
    await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'cha', 30));
    r.stop();
    assert.ok(!offered(r, 'disciplinedSurvivor'), 'Monk 13');
  });

  // ── Paladin: Restoring Touch ──
  check('Restoring Touch: a Paladin 14\'s Lay on Hands lifts Stunned off Bex for 5 points; a Paladin 13 can only lift Poisoned', async () => {
    for (const [level, lifted] of [[14, true], [13, false]] as const) {
      await as('Paladin', level);
      await updateCharacter(SLUG, BEX, c => ({ ...c, conditions: [{ name: 'Stunned' }] as never }));
      const f = myTurn();
      dungeon.positions!.Bex = { gx: 2, gy: 6 };
      await use('layOnHands', { targetId: BEX, chosenAmount: 5, cureCondition: 'Stunned' });
      assert.strictEqual(!(await hasCondition(BEX, 'Stunned')), lifted, `Paladin ${level}`);
      f.teardown();
    }
  });

  // ── Ranger: Nature's Veil ──
  check('Nature\'s Veil: a Ranger 14 is Invisible until the end of her next turn; Ranger 13 can\'t', async () => {
    await as('Ranger', 14);
    const f = myTurn();
    await use('naturesVeil');
    assert.ok(await hasCondition(ARIA, 'Invisible'));
    const engine = getStateEngine(SLUG);
    await engine.trigger('afterTurn', turn(ARIA, 1));
    assert.ok(await hasCondition(ARIA, 'Invisible'), 'through this turn');
    await engine.trigger('beforeTurn', turn(ARIA, 2));
    await engine.trigger('afterTurn', turn(ARIA, 2));
    await sleep(100);
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'gone at the end of the next');
    f.teardown();
    await as('Ranger', 13);
    const g = myTurn();
    await use('naturesVeil');
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'Ranger 13');
    g.teardown();
  });

  // ── Rogue: Devious Strikes ──
  check('Devious Strikes: a Rogue 14 can Knock Out (6d6 of her 7d6) — z1 falls Unconscious; Rogue 13 isn\'t offered it', async () => {
    const rapier = { ...sword, id: 'rapier', name: 'Rapier', isFinesse: true };
    for (const [level, out] of [[14, true], [13, false]] as const) {
      await as('Rogue', level, { inventory: [rapier] as never, equipment: { mainHand: 'rapier' } });
      const f = myTurn();
      dungeon.positions!.Bex = { gx: 4, gy: 5 };
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      const r = replyToOffers('Cunning Strike: Knock Out');
      await withDice(0.5, () => plainSwing('z1', rapier));
      r.stop();
      assert.strictEqual(conditionsOf(f, 'z1').includes('Unconscious'), out, `Rogue ${level}`);
      assert.strictEqual(r.offers.some(o => o.options.some(x => x.spellName === 'Cunning Strike: Knock Out')), out);
      f.teardown();
    }
  });

  // ── Sorcerer (Draconic): Dragon Wings ──
  check('Dragon Wings: a Draconic 14 takes wing (Flying); again for 3 Sorcery Points; Draconic 13 can\'t', async () => {
    await as('Sorcerer', 14, { subclass: 'Draconic Sorcery', resourceUses: { sorceryPoints: 14 } });
    const f = myTurn();
    await use('dragonWings');
    assert.ok(await hasCondition(ARIA, 'Flying'));
    f.aria.refillResources();
    await use('dragonWings');
    assert.strictEqual(resourceCurrent(await sheet(), 'sorceryPoints'), 11, '3 Sorcery Points the second time');
    f.teardown();
    await as('Sorcerer', 13, { subclass: 'Draconic Sorcery' });
    const g = myTurn();
    await use('dragonWings');
    assert.ok(!(await hasCondition(ARIA, 'Flying')));
    g.teardown();
  });

  // ── Warlock (Fiend): Hurl Through Hell ──
  check('Hurl Through Hell: a Fiend 14 hit makes z1 vanish until the end of her next turn, back for 8d10 Psychic; Fiend 13 none', async () => {
    await as('Warlock', 14, { subclass: 'Fiend Patron' });
    let f = myTurn();
    buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
    const r = replyToOffers('Hurl Through Hell');
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(f.z['z1']!.vanished && !dungeon.positions!.z1, 'gone: off the map');
    const afterHit = hpOf(f, 'z1');
    const engine = getStateEngine(SLUG);
    await withDice(0.5, () => engine.trigger('afterTurn', turn(ARIA, 1)));
    assert.strictEqual(hpOf(f, 'z1'), afterHit, 'not this turn');
    await withDice(0.5, () => engine.trigger('afterTurn', turn(ARIA, 2)));
    assert.strictEqual(afterHit - hpOf(f, 'z1'), 48, '8d10 (6 each)');
    assert.ok(!f.z['z1']!.vanished && dungeon.positions!.z1, 'back on the map');
    f.teardown();
    await as('Warlock', 13, { subclass: 'Fiend Patron' });
    f = myTurn();
    buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
    const s = replyToOffers('Hurl Through Hell');
    await withDice(0.5, () => plainSwing('z1'));
    s.stop();
    assert.ok(!offered(s, 'hurlThroughHell'), 'Fiend 13');
    f.teardown();
  });

  // ── Wizard (Evoker): Overchannel ──
  check('Overchannel: an Evoker 14\'s armed Burning Hands deals its most (18); the second use costs her 2d12 Necrotic; Evoker 13 can\'t arm it', async () => {
    await as('Wizard', 14, { subclass: 'Evoker' });
    let f = myTurn();
    await use('overchannel');
    assert.ok(f.aria.activeEffects.includes('Overchannel'));
    await withDice(0.05, () => castAt('Burning Hands', ['z1'], 1, { aimGx: 4, aimGy: 5 }));
    assert.strictEqual(100 - hpOf(f, 'z1'), 18, '3d6 at its most');
    assert.ok(!f.aria.activeEffects.includes('Overchannel'), 'used');
    f.aria.refillResources();
    await use('overchannel');
    const hp = f.aria.currentHp;
    await withDice(0.05, () => castAt('Burning Hands', ['z1'], 1, { aimGx: 4, aimGy: 5 }));
    assert.strictEqual(hp - f.aria.currentHp, 2, 'the second: 2d12 of 1s');
    f.teardown();
    await as('Wizard', 13, { subclass: 'Evoker' });
    f = myTurn();
    await use('overchannel');
    assert.ok(!f.aria.activeEffects.includes('Overchannel'), 'Evoker 13');
    f.teardown();
  });

  check('Fighter 14: an Ability Score Improvement; measureHero counts Divine Strike\'s 2d8', async () => {
    assert.ok(levelGains('Fighter', 14).choices.some(c => String(c.kind) === 'feat'));
    await as('Cleric', 13, { featureChoices: { 'Blessed Strikes': ['Divine Strike'] }, spells: [] });
    const thirteen = measureHero(await sheet()).dpr;
    await as('Cleric', 14, { featureChoices: { 'Blessed Strikes': ['Divine Strike'] }, spells: [] });
    assert.ok(measureHero(await sheet()).dpr >= thirteen + 4.5);
  });
});
