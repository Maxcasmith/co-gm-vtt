// Level 9, every class (2024 PHB / SRD 5.2.1): Brutal Strike, Indomitable, Tactical Master, Abjure Foes, Supreme Sneak,
// Contact Patron, Acrobatic Movement, Bard and Ranger Expertise, and 5th-level spellcasting.
//   LLM_STUB=1 npx vitest run src/combat/classes/level9.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { FEATURE_SPELLS, freeCastKeyForSpell, levelGains, resourceCurrent, spellSlotTable } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { getStateEngine } from '@/state.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { summarizeParty } from '@/session-processor/entitySummaries.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { SLUG, aria, bootFixture, bow, character, check, conditionsOf, dungeon, fight, hasCondition, hasHookOf, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, spellOf, swingAt, sword, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: level >= 9 ? 4 : 3,
    stats: { str: 16, dex: 16, con: 10, int: 10, wis: 10, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, skillProficiencies: [],
    inventory: [sword, bow] as never, equipment: { mainHand: 'longsword' },
    ...rest,
  } as Character;
});
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
function myTurn(zAt = { gx: 3, gy: 5 }) {
  const f = fight({ z1: zAt });
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const use = async (abilityKey: string) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA });
  await sleep(700);
};
const offered = (r: { offers: { options: { kind: string }[] }[] }, kind: string) => r.offers.some(o => o.options.some(x => x.kind === kind));

describe('Level 9', () => {
  beforeAll(async () => { await bootFixture('level9'); });
  afterAll(shutdownFixture);

  // ── Barbarian: Brutal Strike ──
  check('Brutal Strike: a Reckless Barbarian 9 forgoes Advantage for +1d10 and Forceful Blow (15 ft); once a turn; not Reckless or at 8, no offer', async () => {
    await as('Barbarian', 9);
    let f = myTurn();
    f.aria.activeEffects.push('Reckless');
    let r = replyToOffers('Forceful Blow');
    const hit = await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(offered(r, 'brutalStrike'));
    assert.ok(!hit.breakdown.modeSources.some(s => s.sign > 0), 'no Advantage');
    assert.strictEqual(100 - hpOf(f, 'z1'), 5 + 3 + 6, 'Longsword 5 + Str 3 + 1d10 (6)');
    assert.strictEqual(dungeon.positions!.z1!.gx, 6, 'pushed 15 ft');
    f.aria.actionsRemaining++;
    dungeon.positions!.z1 = { gx: 3, gy: 5 }; // back in reach
    r = replyToOffers('Forceful Blow');
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(!offered(r, 'brutalStrike'), 'once a turn');
    f.teardown();
    f = myTurn();
    f.aria.activeEffects.push('Reckless');
    r = replyToOffers('Hamstring Blow');
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(hasHookOf('z1', 'speedModifier'), 'Hamstring Blow');
    f.teardown();
    f = myTurn();
    r = replyToOffers(null);
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(!offered(r, 'brutalStrike'), 'not Reckless');
    f.teardown();
    await as('Barbarian', 8);
    f = myTurn();
    f.aria.activeEffects.push('Reckless');
    r = replyToOffers(null);
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(!offered(r, 'brutalStrike'), 'Barbarian 8');
    f.teardown();
  });

  check('measureHero counts Brutal Strike\'s 1d10 for a Barbarian 9', async () => {
    await as('Barbarian', 9, { spells: [] });
    const nine = measureHero(await sheet()).dpr;
    await as('Barbarian', 8, { spells: [], proficiencyBonus: 4 });
    assert.ok(nine >= measureHero(await sheet()).dpr + 5.5, String(nine));
  });

  // ── Fighter: Indomitable, Tactical Master ──
  check('Indomitable: a Fighter 9\'s failed save rerolls with +9, once a Long Rest; Fighter 8, no offer', async () => {
    await as('Fighter', 9);
    let r = replyToOffers('Indomitable');
    const save = await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'wis', 25));
    r.stop();
    assert.ok(save.breakdown?.modifiers.some(m => m.label === 'Indomitable (+9)' && m.value === 9), JSON.stringify(save.breakdown?.modifiers));
    assert.strictEqual(resourceCurrent(await sheet(), 'indomitable'), 0);
    r = replyToOffers('Indomitable');
    await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'wis', 25));
    r.stop();
    assert.ok(!offered(r, 'indomitable'), 'spent');
    await as('Fighter', 8);
    r = replyToOffers(null);
    await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'wis', 25));
    r.stop();
    assert.ok(!offered(r, 'indomitable'), 'Fighter 8');
  });

  check('Tactical Master: a Fighter 9\'s Longsword (Sap) hit can Push instead; Fighter 8 Saps', async () => {
    const mastery = { 'Weapon Mastery': ['Longsword'] };
    await as('Fighter', 9, { featureChoices: mastery });
    let f = myTurn();
    let r = replyToOffers('Push');
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(offered(r, 'tacticalMaster'));
    assert.strictEqual(dungeon.positions!.z1!.gx, 5, 'pushed 10 ft');
    assert.ok(!hasHookOf('z1', 'grantAdvantageSelf') && !hasHookOf('z1', 'grantDisadvantageSelf'), 'no Sap');
    f.teardown();
    await as('Fighter', 8, { featureChoices: mastery });
    f = myTurn();
    r = replyToOffers(null);
    await withDice(0.5, () => plainSwing('z1'));
    r.stop();
    assert.ok(!offered(r, 'tacticalMaster'), 'Fighter 8');
    assert.strictEqual(dungeon.positions!.z1!.gx, 3, 'not pushed');
    f.teardown();
  });

  // ── Paladin: Abjure Foes ──
  check('Abjure Foes: Paladin 9, Channel Divinity — a failed Wis save is Frightened and limited to an action or a Bonus Action; Paladin 8 doesn\'t have it', async () => {
    await as('Paladin', 9);
    const def = FEATURE_SPELLS['Abjure Foes']!;
    assert.ok(def.owns(await sheet()));
    const spell = def.build(await sheet())!;
    assert.strictEqual(spell.combat?.targetsMax, 3, 'Cha 3');
    const f = myTurn();
    await withDice(0.05, async () => { aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell, slotLevel: 0, targetIds: ['z1'] }); await sleep(2000); });
    assert.ok(conditionsOf(f, 'z1').includes('Frightened'));
    assert.ok(hasHookOf('z1', 'linkedActionEconomy'));
    const turn = (round: number) => ({ participantId: 'z1', participantName: 'z1', isPlayer: false, round });
    await getStateEngine(SLUG).trigger('beforeTurn', turn(2));
    assert.ok(f.z['z1']!.linkedActionEconomy, 'its next turn');
    await getStateEngine(SLUG).trigger('afterTurn', turn(2));
    assert.ok(!f.z['z1']!.linkedActionEconomy);
    await getStateEngine(SLUG).trigger('beforeTurn', turn(3));
    assert.ok(f.z['z1']!.linkedActionEconomy, 'and every turn it lasts');
    f.teardown();
    await as('Paladin', 8);
    assert.ok(!def.owns(await sheet()));
  });

  // ── Rogue (Thief): Supreme Sneak ──
  check('Supreme Sneak: a hidden Thief 9 picks Stealth Attack — still Invisible after the shot; out of cover at the turn\'s end, revealed; Thief 8 isn\'t offered it', async () => {
    const shoot = async (level: number, pick: string | null, hide = true) => {
      await as('Rogue', level, { subclass: 'Thief', skillProficiencies: ['Stealth'], equipment: { mainHand: 'bow' } });
      const f = fight({ z1: { gx: 6, gy: 5 } }, !hide);
      const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
      if (!hide) dungeon.positions!.Bex = { gx: 6, gy: 6 }; // beside z1: Sneak Attack without the Hide's Advantage
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      if (hide) await withDice(0.999, () => use('cunningHide'));
      assert.strictEqual(await hasCondition(ARIA, 'Invisible'), hide);
      const r = replyToOffers(pick);
      await withDice(0.5, () => swingAt('z1', bow));
      r.stop();
      return { f, r };
    };
    let { f, r } = await shoot(9, 'Cunning Strike: Stealth Attack');
    assert.ok(r.offers.some(o => o.options.some(x => x.spellName === 'Cunning Strike: Stealth Attack')));
    assert.ok(await hasCondition(ARIA, 'Invisible'), 'the shot keeps the Hide');
    await getStateEngine(SLUG).trigger('afterTurn', { participantId: ARIA, participantName: 'Aria', isPlayer: true, round: 1 });
    await sleep(200);
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'no cover at the turn\'s end');
    f.teardown();
    ({ f, r } = await shoot(9, null, false));
    assert.ok(!r.offers.some(o => o.options.some(x => x.spellName === 'Cunning Strike: Stealth Attack')), 'not hidden: nothing to keep');
    f.teardown();
    ({ f, r } = await shoot(8, null));
    assert.ok(!r.offers.some(o => o.options.some(x => x.spellName === 'Cunning Strike: Stealth Attack')), 'Thief 8');
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'revealed by the shot');
    f.teardown();
    void swings;
  });

  // ── Warlock: Contact Patron; Monk: Acrobatic Movement; Expertise ──
  check('Contact Patron, Acrobatic Movement, Bard and Ranger Expertise at 9', async () => {
    assert.deepStrictEqual(levelGains('Warlock', 9).spells.map(s => s.name), ['Contact Other Plane']);
    await as('Warlock', 9, { spellSources: { 'Contact Other Plane': 'Contact Patron' } });
    assert.strictEqual(freeCastKeyForSpell(await sheet(), 'Contact Other Plane'), 'contactPatron');
    await as('Monk', 9);
    assert.ok(summarizeParty([await sheet()]).includes('vertical surfaces'), 'told to the narrator');
    await as('Monk', 8);
    assert.ok(!summarizeParty([await sheet()]).includes('vertical surfaces'));
    for (const cls of ['Bard', 'Ranger']) assert.ok(levelGains(cls, 9).choices.some(c => c.kind === 'expertise' && c.count === 2), cls);
  });

  // ── Spellcasting at 9 ──
  check('Level 9 spellcasting: a 5th-level slot for full casters, 3rd for half casters; the subclass spells exist at their levels', async () => {
    const slots = (cls: string) => spellSlotTable({ class: cls, level: 9, classes: [{ class: cls, level: 9 }] } as Character).slots;
    assert.strictEqual(slots('Wizard')[4], 1);
    assert.strictEqual(slots('Paladin')[2], 2);
    for (const [cls, sub, want] of [['Cleric', 'Life Domain', { 'Greater Restoration': 5, 'Mass Cure Wounds': 5 }], ['Paladin', 'Oath of Devotion', { 'Beacon of Hope': 3, 'Dispel Magic': 3 }], ['Sorcerer', 'Draconic Sorcery', { 'Legend Lore': 5, 'Summon Dragon': 5 }], ['Warlock', 'Fiend Patron', { Geas: 5, 'Insect Plague': 5 }]] as const) {
      const granted = levelGains(cls, 9, sub).spells.map(s => s.name);
      for (const [name, level] of Object.entries(want)) {
        assert.ok(granted.includes(name), `${sub}: ${name}`);
        assert.strictEqual(spellOf(name).level, level, name);
      }
    }
  });
});
