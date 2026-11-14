// Level 6, every class (2024 PHB / SRD 5.2.1): the class features (Empowered Strikes, Aura of Protection, Roving, Rogue
// Expertise, Fighter's ASI) and each SRD subclass's level-6 feature, a block per class.
//   LLM_STUB=1 npx vitest run src/combat/classes/level6.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ChainMail, characterDamageResistances, freeCastKeyForSpell, levelGains, restChoiceFeatures, speedFt } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { applyShortRest } from '@/rest.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { auraSaveLines } from '@/combat/runtime/auras.ts';
import { buildPlayerParticipant } from '@/combat/runtime/lifecycle.ts';
import { SLUG, aria, castAt, character, castAttack, check, bootFixture, dealtTypes, dungeon, fight, hpOf, idOf, replyToOffers, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: level >= 5 ? 3 : 2,
    stats: { str: 16, dex: 16, con: 10, int: 10, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, inventory: [sword] as never, equipment: { mainHand: 'longsword' },
    ...rest,
  } as Character;
});
const sheet = async (id = ARIA) => (await getCharacter(SLUG, id))!;
function myTurn(withAlly = false, hp = 40) {
  const f = fight({ z1: { gx: 3, gy: 5 } }, withAlly);
  f.aria.currentHp = hp; // the sheet's, which tests set below full
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const use = async (abilityKey: string, targetId = ARIA) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId });
  await sleep(700);
};
const punch = (targetId = 'z1') => withDice(0.5, async () => {
  aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId, weapon: { id: 'unarmed-strike', name: 'Unarmed Strike' }, actionType: 'action' });
  await sleep(1500);
});
const auraValue = async (id: string) => (await auraSaveLines(SLUG, id))[0]?.value ?? 0;

describe('Level 6', () => {
  beforeAll(async () => { await bootFixture('level6'); });
  afterAll(shutdownFixture);

  // ── Barbarian (Berserker): Mindless Rage ──
  check('Mindless Rage: a raging Berserker 6 can\'t be Frightened or Charmed; entering a Rage ends Charmed; not raging, or Berserker 5, it lands', async () => {
    await as('Barbarian', 6, { subclass: 'Path of the Berserker', conditions: [{ name: 'Charmed' }] as never });
    let f = myTurn();
    await use('rage');
    assert.ok(!(await sheet()).conditions?.some(c => c.name === 'Charmed'), 'Rage ended Charmed');
    await applyCondition(SLUG, ARIA, 'Frightened', 'z1');
    await applyCondition(SLUG, ARIA, 'Charmed', 'z1');
    assert.deepStrictEqual((await sheet()).conditions?.map(c => c.name) ?? [], [], 'immune while raging');
    await applyCondition(SLUG, ARIA, 'Prone', 'z1');
    assert.ok((await sheet()).conditions?.some(c => c.name === 'Prone'), 'other conditions still land');
    f.teardown();
    await as('Barbarian', 6, { subclass: 'Path of the Berserker' });
    await applyCondition(SLUG, ARIA, 'Frightened', 'z1');
    assert.ok((await sheet()).conditions?.some(c => c.name === 'Frightened'), 'not raging');
    await as('Barbarian', 5, { subclass: 'Path of the Berserker' });
    f = myTurn();
    await use('rage');
    await applyCondition(SLUG, ARIA, 'Frightened', 'z1');
    assert.ok((await sheet()).conditions?.some(c => c.name === 'Frightened'), 'Berserker 5');
    f.teardown();
  });

  // ── Bard (Lore): Magical Discoveries ──
  check('Magical Discoveries: Lore 6 picks two always-prepared spells from the Cleric, Druid or Wizard lists', async () => {
    const pick = levelGains('Bard', 6, 'College of Lore').choices.find(c => c.kind === 'spell' && c.key === 'Magical Discoveries');
    assert.ok(pick && pick.kind === 'spell');
    assert.strictEqual(pick.count, 2);
    assert.strictEqual(pick.prepare, true);
    assert.deepStrictEqual(pick.fromClasses, ['Cleric', 'Druid', 'Wizard']);
  });

  // ── Cleric (Life): Blessed Healer ──
  check('Blessed Healer: a Life 6 Cure Wounds on Bex heals the cleric 2 + 1; on herself, nothing extra; Life 5, nothing', async () => {
    const cure = async (level: number, target: string) => {
      await as('Cleric', level, { subclass: 'Life Domain', currentHp: 20 });
      await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 10 }));
      const f = myTurn(true, 20);
      f.bex!.currentHp = 10;
      await withDice(0.5, () => castAt('Cure Wounds', [target], 1));
      f.teardown();
      return (await sheet()).currentHp;
    };
    assert.strictEqual(await cure(6, BEX), 23);
    assert.strictEqual(await cure(5, BEX), 20, 'Life 5');
    const self = (await cure(6, ARIA)) ?? 0;
    // Cure Wounds 2d8 (5+5) + Wis 3 + Disciple of Life 3 = 16 — and no Blessed Healer on top.
    assert.strictEqual(self, 36);
  });

  // ── Druid (Land): Natural Recovery ──
  check('Natural Recovery: a Land 6 circle spell is free once a Long Rest, then a slot; a Short Rest offers slots up to 3 levels, once', async () => {
    await as('Druid', 6, { subclass: 'Circle of the Land', featureChoices: { Land: ['Arid'] }, spellSources: { 'Burning Hands': 'Circle of the Land' } });
    assert.strictEqual(freeCastKeyForSpell(await sheet(), 'Burning Hands'), 'naturalRecovery');
    const f = myTurn();
    await withDice(0.5, () => castAt('Burning Hands', ['z1'], 1));
    assert.strictEqual((await sheet()).spellSlotsUsed?.[0] ?? 0, 0, 'the free cast');
    assert.strictEqual((await sheet()).resourceUses?.naturalRecovery, 0);
    f.aria.refillResources();
    await withDice(0.5, () => castAt('Burning Hands', ['z1'], 1));
    assert.strictEqual((await sheet()).spellSlotsUsed?.[0], 1, 'then a slot');
    f.teardown();
    await as('Druid', 5, { subclass: 'Circle of the Land', spellSources: { 'Burning Hands': 'Circle of the Land' } });
    const f5 = myTurn();
    await withDice(0.5, () => castAt('Burning Hands', ['z1'], 1));
    assert.strictEqual((await sheet()).spellSlotsUsed?.[0], 1, 'Land 5 pays a slot');
    f5.teardown();

    const druid = (level: number, used: number[], slotsLeft = 1) => ({ id: 'd', name: 'D', class: 'Druid', level, classes: [{ class: 'Druid', level, subclass: 'Circle of the Land' }], stats: { str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 10 }, currentHp: 30, maxHp: 30, spellSlotsUsed: used, resourceUses: { naturalRecoverySlots: slotsLeft } }) as unknown as Character;
    const offer = restChoiceFeatures(druid(6, [2, 1, 1]), 'short', []).find(x => x.key === 'naturalRecoverySlots');
    assert.ok(offer && offer.target.type === 'arcaneRecovery' && offer.target.budget === 3);
    assert.ok(!restChoiceFeatures(druid(5, [2, 1, 1]), 'short', []).some(x => x.key === 'naturalRecoverySlots'), 'Land 5');
    assert.ok(!restChoiceFeatures(druid(6, [2, 1, 1], 0), 'short', []).some(x => x.key === 'naturalRecoverySlots'), 'used already');
    const out = applyShortRest(druid(6, [2, 1, 1]), 0); // offline: picked for them, highest first
    assert.deepStrictEqual(out.spellSlotsUsed.slice(0, 3), [2, 1, 0]);
    assert.strictEqual(out.resourceUses.naturalRecoverySlots, 0);
  });

  // ── Fighter: ASI at 6; Second Wind is Fighter level ──
  check('Fighter 6 takes an Ability Score Improvement; Second Wind adds Fighter level, not character level', async () => {
    assert.ok(levelGains('Fighter', 6).choices.some(c => String(c.kind) === 'feat'), JSON.stringify(levelGains('Fighter', 6).choices.map(c => c.kind)));
    await as('Fighter', 6, { classes: [{ class: 'Fighter', level: 2 }, { class: 'Wizard', level: 4 }], currentHp: 10 });
    const f = myTurn(false, 10);
    await withDice(0.5, () => use('secondWind'));
    assert.strictEqual((await sheet()).currentHp, 10 + 6 + 2, '1d10 (6) + Fighter 2');
    f.teardown();
  });

  // ── Monk: Empowered Strikes; Open Hand: Wholeness of Body ──
  check('Empowered Strikes: a Monk 6 Unarmed Strike deals Force; Bludgeoning to a Force-resistant target; Monk 5 Bludgeoning', async () => {
    await as('Monk', 6, { inventory: [] as never, equipment: {} });
    let f = myTurn();
    await punch();
    assert.strictEqual(dealtTypes.at(-1), 'Force');
    f.teardown();
    f = myTurn();
    f.z['z1']!.creature!.damageResistances = ['Force'];
    await punch();
    assert.strictEqual(dealtTypes.at(-1)?.toLowerCase(), 'bludgeoning', 'resists Force');
    f.teardown();
    await as('Monk', 5, { inventory: [] as never, equipment: {} });
    f = myTurn();
    await punch();
    assert.strictEqual(dealtTypes.at(-1)?.toLowerCase(), 'bludgeoning');
    f.teardown();
  });

  check('Wholeness of Body: Open Hand 6, Bonus Action, Martial Arts d8 (5) + Wis 3; Wis-mod uses; Open Hand 5 has none', async () => {
    await as('Monk', 6, { subclass: 'Warrior of the Open Hand', currentHp: 20 });
    let f = myTurn(false, 20);
    await withDice(0.5, () => use('wholenessOfBody'));
    assert.strictEqual((await sheet()).currentHp, 28);
    assert.strictEqual((await sheet()).resourceUses?.wholenessOfBody, 2);
    assert.strictEqual(f.aria.hasResource('bonusAction'), false);
    f.teardown();
    await as('Monk', 5, { subclass: 'Warrior of the Open Hand', currentHp: 20 });
    f = myTurn(false, 20);
    await withDice(0.5, () => use('wholenessOfBody'));
    assert.strictEqual((await sheet()).currentHp, 20);
    f.teardown();
  });

  // ── Paladin: Aura of Protection ──
  check('Aura of Protection: Paladin 6 adds Cha 3 to her saves and Bex\'s within 10 ft; not 20 ft away, not Incapacitated, not Paladin 5; min +1', async () => {
    await as('Paladin', 6);
    let f = myTurn(true);
    assert.strictEqual(await auraValue(ARIA), 3);
    assert.strictEqual(await auraValue(BEX), 3);
    const save = await withDice(0.5, () => rollSavingThrow(SLUG, BEX, 'wis', 10));
    assert.ok(save.breakdown?.modifiers.some(m => m.label === 'Aura of Protection' && m.value === 3), 'on a real save');
    dungeon.positions!.Bex = { gx: 2, gy: 9 };
    assert.strictEqual(await auraValue(BEX), 0, '20 ft away');
    dungeon.positions!.Bex = { gx: 2, gy: 7 };
    assert.strictEqual(await auraValue(BEX), 3, '10 ft');
    f.teardown();
    await as('Paladin', 6, { conditions: [{ name: 'Incapacitated' }] as never });
    f = myTurn(true);
    assert.strictEqual(await auraValue(BEX), 0, 'Incapacitated');
    f.teardown();
    await as('Paladin', 6, { stats: { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 8 } });
    assert.strictEqual(await auraValue(ARIA), 1, 'out of a fight, her own saves; at least +1');
    await as('Paladin', 5);
    assert.strictEqual(await auraValue(ARIA), 0, 'Paladin 5');
  });

  // ── Ranger: Roving ──
  check('Roving: a Ranger 6 is +10 ft (none in Heavy armor, none at 5); with Fast Movement, +20', async () => {
    const r = (level: number, extra: Partial<Character> = {}) => speedFt({ class: 'Ranger', level, classes: [{ class: 'Ranger', level }], speed: 30, ...extra } as Character);
    assert.strictEqual(r(6), 40);
    assert.strictEqual(r(5), 30);
    const mail = { ...new ChainMail(), id: 'mail' };
    assert.strictEqual(r(6, { inventory: [mail] as never, equipment: { body: 'mail' } }), 30, 'Heavy armor');
    assert.strictEqual(speedFt({ class: 'Ranger', level: 11, classes: [{ class: 'Ranger', level: 6 }, { class: 'Barbarian', level: 5 }], speed: 30 } as Character), 50);
  });

  // ── Rogue: Expertise ──
  check('Rogue 6 picks Expertise in two more skills', async () => {
    const pick = levelGains('Rogue', 6).choices.find(c => c.kind === 'expertise');
    assert.ok(pick && pick.kind === 'expertise' && pick.count === 2);
  });

  // ── Sorcerer (Draconic): Elemental Affinity ──
  check('Elemental Affinity: Draconic 6 (Fire) resists Fire, and Fire Bolt adds Cha 3 once; Draconic 5 neither; a Wizard-sourced Fire Bolt none', async () => {
    const draconic = (level: number, extra: Partial<Character> = {}) => as('Sorcerer', level, { subclass: 'Draconic Sorcery', featureChoices: { 'Elemental Affinity': ['Fire'] }, ...extra });
    const bolt = async () => {
      const f = myTurn();
      buildPlayerParticipant(SLUG, 'Aria', await sheet(), false); // registers the fight's hooks, as joining does
      await withDice(0.5, () => castAttack('Fire Bolt', ['z1']));
      const dealt = 100 - hpOf(f, 'z1');
      f.teardown();
      return dealt;
    };
    await draconic(6);
    assert.ok(characterDamageResistances(await sheet()).includes('Fire'));
    assert.strictEqual(await bolt(), 12 + 3, '2d10 (6+6) + Cha 3');
    assert.ok(measureHero(await sheet()).dpr > 0);
    await draconic(6, { spellSources: { 'Fire Bolt': 'Wizard' }, classes: [{ class: 'Sorcerer', level: 6, subclass: 'Draconic Sorcery' }, { class: 'Wizard', level: 1 }] as never });
    assert.strictEqual(await bolt(), 12, 'a Wizard spell');
    await draconic(5);
    assert.ok(!characterDamageResistances(await sheet()).includes('Fire'));
    assert.strictEqual(await bolt(), 12, 'Draconic 5');
  });

  check('Elemental Affinity: measureHero counts the Cha on a matching cantrip', async () => {
    await as('Sorcerer', 6, { subclass: 'Draconic Sorcery', featureChoices: { 'Elemental Affinity': ['Fire'] }, spells: ['Fire Bolt'], inventory: [] as never, equipment: {} });
    const fire = measureHero(await sheet()).dpr;
    await as('Sorcerer', 6, { subclass: 'Draconic Sorcery', featureChoices: { 'Elemental Affinity': ['Cold'] }, spells: ['Fire Bolt'], inventory: [] as never, equipment: {} });
    const cold = measureHero(await sheet()).dpr;
    assert.ok(fire > cold, `${fire} vs ${cold}`);
  });

  // ── Warlock (Fiend): Dark One's Own Luck ──
  check('Dark One\'s Own Luck: a failed save offers +1d10, spending a use; declined, nothing; a made save, no offer; Fiend 5, no offer', async () => {
    await as('Warlock', 6, { subclass: 'Fiend Patron' });
    let r = replyToOffers("Dark One's Own Luck");
    let save = await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'wis', 25));
    r.stop();
    assert.ok(save.breakdown?.modifiers.some(m => m.label.startsWith("Dark One's Own Luck")), 'the d10 joins the roll');
    assert.strictEqual((await sheet()).resourceUses?.darkOnesOwnLuck, 2);
    r = replyToOffers(null);
    save = await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'wis', 25));
    r.stop();
    assert.ok(r.offers.some(o => o.options.some(x => x.kind === 'darkLuck')), 'offered');
    assert.ok(!save.breakdown?.modifiers.some(m => m.label.startsWith("Dark One's Own Luck")), 'declined');
    assert.strictEqual((await sheet()).resourceUses?.darkOnesOwnLuck, 2);
    r = replyToOffers(null);
    await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'wis', 5));
    r.stop();
    assert.ok(!r.offers.some(o => o.options.some(x => x.kind === 'darkLuck')), 'a made save');
    await as('Warlock', 5, { subclass: 'Fiend Patron' });
    r = replyToOffers(null);
    await withDice(0.5, () => rollSavingThrow(SLUG, ARIA, 'wis', 25));
    r.stop();
    assert.ok(!r.offers.some(o => o.options.some(x => x.kind === 'darkLuck')), 'Fiend 5');
  });

  // ── Wizard (Evoker): Sculpt Spells ──
  check('Sculpt Spells: an Evoker 6 Burning Hands spares Bex (saves, no damage) while z1 burns; Evoker 5 burns Bex too', async () => {
    const burn = async (level: number) => {
      await as('Wizard', level, { subclass: 'Evoker' });
      await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 40, conditions: [] }));
      const f = myTurn(true);
      dungeon.positions!.Bex = { gx: 4, gy: 5 }; // behind z1, in the cone
      await withDice(0.05, () => castAt('Burning Hands', ['z1', BEX], 1, { aimGx: 4, aimGy: 5 }));
      const z1 = 100 - hpOf(f, 'z1');
      const bex = 40 - f.bex!.currentHp;
      f.teardown();
      return { z1, bex };
    };
    const six = await burn(6);
    assert.ok(six.z1 > 0, 'z1 burns');
    assert.strictEqual(six.bex, 0, 'Bex sculpted out');
    const five = await burn(5);
    assert.ok(five.bex > 0, 'Evoker 5');
  });
});
