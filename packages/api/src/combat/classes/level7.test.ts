// Level 7, every class (2024 PHB / SRD 5.2.1): the class features (Feral Instinct, Instinctive Pounce, Countercharm,
// Blessed Strikes, Elemental Fury, Evasion, Reliable Talent, Sorcery Incarnate) and each SRD subclass's level-7 feature.
//   LLM_STUB=1 npx vitest run src/combat/classes/level7.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { hasFightingStyle, levelGains, resourceCurrent, spellSlotTable } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { damageAfterSave } from '@/combat/runtime/evasion.ts';
import { buildPlayerParticipant, registerReactionOffers } from '@/combat/runtime/lifecycle.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { getStateEngine } from '@/state.ts';
import { SLUG, aria, blocked, castAt, character, check, bootFixture, creatureAttack, dungeon, fight, granted, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, spellOf, sword, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}, id = ARIA) => updateCharacter(SLUG, id, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: level >= 5 ? 3 : 2,
    stats: { str: 16, dex: 16, con: 10, int: 10, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, skillProficiencies: [],
    fightingStyle: undefined, inventory: [sword] as never, equipment: { mainHand: 'longsword' },
    ...rest,
  } as Character;
});
const sheet = async (id = ARIA) => (await getCharacter(SLUG, id))!;
function myTurn(withAlly = false) {
  const f = fight({ z1: { gx: 3, gy: 5 } }, withAlly);
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
/** Registers what a hero's turn start and fight join would (passive hooks, spell bonuses, reaction brokers). */
const joined = async () => {
  const char = await sheet();
  buildPlayerParticipant(SLUG, 'Aria', char, false);
  registerPassiveClassHooks(getStateEngine(SLUG), ARIA, char);
};
const use = async (abilityKey: string) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA });
  await sleep(700);
};

describe('Level 7', () => {
  beforeAll(async () => { await bootFixture('level7'); });
  afterAll(shutdownFixture);

  // ── Barbarian: Feral Instinct, Instinctive Pounce ──
  check('Feral Instinct: Barbarian 7 rolls Initiative with Advantage; Barbarian 6 doesn\'t', async () => {
    await as('Barbarian', 7);
    assert.ok(buildPlayerParticipant(SLUG, 'Aria', await sheet(), false).initiativeRoll?.modeSources.some(s => s.label === 'Feral Instinct'));
    await as('Barbarian', 6);
    assert.ok(!buildPlayerParticipant(SLUG, 'Aria', await sheet(), false).initiativeRoll?.modeSources.some(s => s.label === 'Feral Instinct'));
  });

  check('Instinctive Pounce: entering a Rage at Barbarian 7 grants half her Speed (40 → 20 ft); Barbarian 6 none', async () => {
    await as('Barbarian', 7);
    let f = myTurn();
    granted.length = 0;
    await use('rage');
    assert.deepStrictEqual(granted, [20]);
    f.teardown();
    await as('Barbarian', 6);
    f = myTurn();
    granted.length = 0;
    await use('rage');
    assert.deepStrictEqual(granted, []);
    f.teardown();
  });

  // ── Bard: Countercharm ──
  check('Countercharm: Bex fails a save against Charmed — Bard 7 rerolls it with Advantage; not for Prone, not for a foe, not at Bard 6', async () => {
    const failedSave = (targetId: string, against: string[]) => getStateEngine(SLUG).trigger('afterSave', {
      casterId: 'z1', targetId, targetName: targetId, targetIsPlayer: targetId !== 'z1', spellName: 'Charm Person', ability: 'wis', dc: 15, d20: 2, saveBonus: 0, total: 2, saved: false, againstConditions: against,
    });
    await as('Bard', 7);
    let f = myTurn(true);
    registerReactionOffers(SLUG, await sheet());
    let r = replyToOffers('Countercharm');
    const ctx = await withDice(0.95, () => failedSave(BEX, ['Charmed']));
    r.stop();
    assert.ok(r.offers.some(o => o.options.some(x => x.kind === 'countercharm')));
    assert.strictEqual(ctx.saved, true, 'the reroll with Advantage (a 20) saves');
    assert.ok(!f.aria.hasResource('reaction'), 'spent the Reaction');
    f.aria.refillResources();
    r = replyToOffers(null);
    await failedSave(BEX, ['Prone']);
    await failedSave('z1', ['Charmed']);
    r.stop();
    assert.ok(!r.offers.some(o => o.options.some(x => x.kind === 'countercharm')), 'Prone, or a foe');
    r = replyToOffers(null);
    await failedSave(ARIA, ['Frightened']);
    r.stop();
    assert.ok(r.offers.some(o => o.options.some(x => x.kind === 'countercharm')), 'her own save too');
    f.teardown();
    await as('Bard', 6);
    f = myTurn(true);
    registerReactionOffers(SLUG, await sheet());
    r = replyToOffers(null);
    await failedSave(BEX, ['Charmed']);
    r.stop();
    assert.ok(!r.offers.some(o => o.options.some(x => x.kind === 'countercharm')), 'Bard 6');
    f.teardown();
  });

  // ── Cleric: Blessed Strikes ──
  check('Divine Strike: a Cleric 7 hit adds 1d8 once a turn; Cleric 6 none', async () => {
    const strike = async (level: number) => {
      await as('Cleric', level, { featureChoices: { 'Blessed Strikes': ['Divine Strike'] } });
      const f = myTurn();
      await joined();
      await withDice(0.5, () => plainSwing('z1'));
      const first = 100 - hpOf(f, 'z1');
      f.aria.actionsRemaining++;
      await withDice(0.5, () => plainSwing('z1'));
      const second = 100 - hpOf(f, 'z1') - first;
      f.teardown();
      return [first, second];
    };
    assert.deepStrictEqual(await strike(7), [8 + 5, 8], 'Longsword 5 + Str 3, then +1d8 (5) once');
    assert.deepStrictEqual(await strike(6), [8, 8]);
  });

  check('Potent Spellcasting: a Cleric 7 Sacred Flame adds Wis 3; Divine Strike picked instead, none', async () => {
    const flame = async (pick: string) => {
      await as('Cleric', 7, { featureChoices: { 'Blessed Strikes': [pick] } });
      const f = myTurn();
      await joined();
      await withDice(0.5, () => castAt('Sacred Flame', ['z1'], 0));
      const dealt = 100 - hpOf(f, 'z1');
      f.teardown();
      return dealt;
    };
    assert.strictEqual(await flame('Potent Spellcasting'), 10 + 3, '2d8 (5+5) + Wis 3');
    assert.strictEqual(await flame('Divine Strike'), 10);
  });

  // ── Druid: Elemental Fury ──
  check('Primal Strike: a Druid 7 weapon hit adds 1d8; Potent Spellcasting picked instead, none', async () => {
    const strike = async (pick: string) => {
      await as('Druid', 7, { featureChoices: { 'Elemental Fury': [pick] } });
      const f = myTurn();
      await joined();
      await withDice(0.5, () => plainSwing('z1'));
      const dealt = 100 - hpOf(f, 'z1');
      f.teardown();
      return dealt;
    };
    assert.strictEqual(await strike('Primal Strike'), 8 + 5);
    assert.strictEqual(await strike('Potent Spellcasting'), 8);
  });

  check('measureHero counts Divine Strike and Potent Spellcasting', async () => {
    await as('Cleric', 7, { featureChoices: {}, spells: [] });
    const none = measureHero(await sheet()).dpr;
    await as('Cleric', 7, { featureChoices: { 'Blessed Strikes': ['Divine Strike'] }, spells: [] });
    assert.ok(measureHero(await sheet()).dpr > none, 'Divine Strike');
    await as('Cleric', 7, { featureChoices: {}, inventory: [] as never, equipment: {}, spells: ['Sacred Flame'] });
    const plain = measureHero(await sheet()).dpr;
    await as('Cleric', 7, { featureChoices: { 'Blessed Strikes': ['Potent Spellcasting'] }, inventory: [] as never, equipment: {}, spells: ['Sacred Flame'] });
    assert.ok(measureHero(await sheet()).dpr > plain, 'Potent Spellcasting');
  });

  // ── Fighter (Champion): Additional Fighting Style ──
  check('Additional Fighting Style: Champion 7 picks a second style and has both', async () => {
    assert.ok(levelGains('Fighter', 7, 'Champion').choices.some(c => c.kind === 'fightingStyle'));
    await as('Fighter', 7, { subclass: 'Champion', fightingStyle: 'Archery', featureChoices: { 'Additional Fighting Style': ['Defense'] } });
    const c = await sheet();
    assert.ok(hasFightingStyle(c, 'Archery') && hasFightingStyle(c, 'Defense'));
  });

  // ── Monk / Rogue: Evasion ──
  check('Evasion: a Monk 7 takes none on a made Dex save for half, half on a failed one; not a Con save, not Incapacitated, not Monk 6', async () => {
    await as('Monk', 7);
    assert.strictEqual(await damageAfterSave(SLUG, ARIA, 'dex', 20, true, true), 0);
    assert.strictEqual(await damageAfterSave(SLUG, ARIA, 'dex', 20, false, true), 10);
    assert.strictEqual(await damageAfterSave(SLUG, ARIA, 'con', 20, true, true), 10, 'a Con save');
    assert.strictEqual(await damageAfterSave(SLUG, ARIA, 'dex', 20, false, false), 20, 'a save that avoids it whole');
    await as('Rogue', 7, { conditions: [{ name: 'Stunned' }] as never });
    assert.strictEqual(await damageAfterSave(SLUG, ARIA, 'dex', 20, false, true), 20, 'Incapacitated');
    await as('Rogue', 7);
    assert.strictEqual(await damageAfterSave(SLUG, ARIA, 'dex', 20, true, true), 0, 'Rogue 7');
    await as('Monk', 6);
    assert.strictEqual(await damageAfterSave(SLUG, ARIA, 'dex', 20, true, true), 10, 'Monk 6');
  });

  check('Evasion in a spell: Aria\'s Burning Hands — Bex (Rogue 7) makes the save and takes nothing; a Rogue 6 Bex takes half', async () => {
    const burn = async (level: number) => {
      await as('Wizard', 5);
      await as('Rogue', level, {}, BEX);
      const f = myTurn(true);
      dungeon.positions!.Bex = { gx: 4, gy: 5 };
      await withDice(0.95, () => castAt('Burning Hands', ['z1', BEX], 1, { aimGx: 4, aimGy: 5 }));
      const bex = 40 - f.bex!.currentHp;
      f.teardown();
      return bex;
    };
    assert.strictEqual(await burn(7), 0);
    assert.ok(await burn(6) > 0);
  });

  // ── Rogue: Reliable Talent ──
  check('Reliable Talent: a Rogue 7\'s proficient Stealth turns a 2 into a 10; not proficient, or Rogue 6, it stays 2', async () => {
    const d20 = async () => (await withDice(0.05, () => rollSkillCheck(SLUG, ARIA, 'Stealth', 15))).roll;
    await as('Rogue', 7, { skillProficiencies: ['Stealth'] });
    assert.strictEqual(await d20(), 10);
    await as('Rogue', 7);
    assert.strictEqual(await d20(), 2, 'not proficient');
    await as('Rogue', 6, { skillProficiencies: ['Stealth'] });
    assert.strictEqual(await d20(), 2, 'Rogue 6');
  });

  // ── Paladin (Devotion): Aura of Devotion ──
  check('Aura of Devotion: Bex beside a Devotion 7 paladin can\'t be Charmed; 20 ft away, or Devotion 6, she can', async () => {
    const charm = async (level: number, bexAt = { gx: 2, gy: 6 }) => {
      await as('Paladin', level, { subclass: 'Oath of Devotion' });
      await updateCharacter(SLUG, BEX, c => ({ ...c, conditions: [] }));
      const f = myTurn(true);
      dungeon.positions!.Bex = bexAt;
      await applyCondition(SLUG, BEX, 'Charmed', 'z1');
      f.teardown();
      return !!(await sheet(BEX)).conditions?.some(c => c.name === 'Charmed');
    };
    assert.strictEqual(await charm(7), false);
    assert.strictEqual(await charm(7, { gx: 2, gy: 9 }), true, '20 ft away');
    assert.strictEqual(await charm(6), true, 'Devotion 6');
  });

  // ── Ranger (Hunter): Defensive Tactics ──
  check('Escape the Horde: an Opportunity Attack on a Hunter 7 has Disadvantage', async () => {
    await as('Ranger', 7, { subclass: 'Hunter', featureChoices: { 'Defensive Tactics': ['Escape the Horde'] } });
    const f = myTurn();
    const before = swings.length;
    await withDice(0.5, () => checkMovementTriggers(SLUG, ARIA, 2, 5, 0, 5));
    await sleep(500);
    const oa = swings.slice(before).at(-1);
    assert.ok(oa?.breakdown.modeSources.some(s => s.label === 'Escape the Horde'), JSON.stringify(oa?.breakdown.modeSources));
    f.teardown();
  });

  check('Multiattack Defense: after z1 hits a Hunter 7, its next attack this turn has Disadvantage; Escape the Horde picked, no', async () => {
    const twice = async (pick: string) => {
      await as('Ranger', 7, { subclass: 'Hunter', featureChoices: { 'Defensive Tactics': [pick] } });
      const f = myTurn();
      const atk = { name: 'Slam', bonus: 20, damage: '1' };
      await withDice(0.5, () => creatureAttack(f, 'z1', atk));
      const before = swings.length;
      await withDice(0.5, () => creatureAttack(f, 'z1', atk));
      const second = swings.slice(before).at(-1);
      f.teardown();
      return !!second?.breakdown.modeSources.some(s => s.label === 'Multiattack Defense');
    };
    assert.strictEqual(await twice('Multiattack Defense'), true);
    assert.strictEqual(await twice('Escape the Horde'), false);
  });

  // ── Sorcerer: Sorcery Incarnate ──
  check('Sorcery Incarnate: out of Innate Sorcery, a Sorcerer 7 pays 2 Sorcery Points for it; Sorcerer 6 can\'t', async () => {
    await as('Sorcerer', 7, { resourceUses: { innateSorcery: 0, sorceryPoints: 7 } });
    let f = myTurn();
    await use('innateSorcery');
    assert.strictEqual(resourceCurrent(await sheet(), 'sorceryPoints'), 5);
    assert.ok(getStateEngine(SLUG).hasHookFromSource(ARIA, 'Innate Sorcery'));
    f.teardown();
    await as('Sorcerer', 6, { resourceUses: { innateSorcery: 0, sorceryPoints: 6 } });
    f = myTurn();
    await use('innateSorcery');
    assert.strictEqual(resourceCurrent(await sheet(), 'sorceryPoints'), 6);
    assert.ok(!getStateEngine(SLUG).hasHookFromSource(ARIA, 'Innate Sorcery'));
    f.teardown();
  });

  check('Sorcery Incarnate: two Metamagic options on one spell while Innate Sorcery is active; refused without it', async () => {
    const known = { Metamagic: ['Seeking Spell', 'Empowered Spell'] };
    const fireBolt = async () => {
      aria.emit('combat:spell:attack', { casterId: ARIA, casterName: 'Aria', spell: spellOf('Fire Bolt'), slotLevel: 0, targetIds: ['z1'], metamagic: ['Seeking Spell', 'Empowered Spell'] });
      await sleep(1500);
    };
    await as('Sorcerer', 7, { featureChoices: known, resourceUses: { sorceryPoints: 7 } });
    let f = myTurn();
    await use('innateSorcery');
    await withDice(0.5, fireBolt);
    assert.strictEqual(resourceCurrent(await sheet(), 'sorceryPoints'), 5, 'both options paid');
    f.teardown();
    await as('Sorcerer', 7, { featureChoices: known, resourceUses: { sorceryPoints: 7 } });
    f = myTurn();
    blocked.length = 0;
    await withDice(0.5, fireBolt);
    assert.ok(blocked.some(b => b.includes('one Metamagic')), JSON.stringify(blocked));
    assert.strictEqual(resourceCurrent(await sheet(), 'sorceryPoints'), 7);
    f.teardown();
  });

  // ── Spellcasting at 7 ──
  check('Level 7 spellcasting: a full caster has a 4th-level slot; Life, Draconic and Fiend grant their level-4 spells, which exist', async () => {
    assert.strictEqual(spellSlotTable({ class: 'Wizard', level: 7, classes: [{ class: 'Wizard', level: 7 }] } as Character).slots[3], 1);
    for (const [cls, sub, spells] of [['Cleric', 'Life Domain', ['Aura of Life', 'Death Ward']], ['Sorcerer', 'Draconic Sorcery', ['Arcane Eye', 'Charm Monster']], ['Warlock', 'Fiend Patron', ['Fire Shield', 'Wall of Fire']]] as const) {
      assert.deepStrictEqual(levelGains(cls, 7, sub).spells.map(s => s.name), [...spells], sub);
      for (const s of spells) assert.strictEqual(spellOf(s).level, 4, s);
    }
  });
});
