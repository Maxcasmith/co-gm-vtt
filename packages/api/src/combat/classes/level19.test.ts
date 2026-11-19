// Level 19, every class (2024 PHB / SRD 5.2.1): the Epic Boon — every boon's mechanic (feats count as features: hasFeature
// reads `feats`), and the columns that step at 19.
//   LLM_STUB=1 npx vitest run src/combat/classes/level19.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ALL_SOURCES, SKILL_ABILITY, levelGains, resourceMax, spellSlotTable, characterDamageResistances, restChoiceFeatures, resourceCurrent, applyLevelUp, characterSenses, featureHitPoints, levelUpHitPoints, levelUpSections, speedFt } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { Round } from '@/domain/encounter.ts';
import { buildPlayerParticipant } from '@/combat/runtime/lifecycle.ts';
import { canSeeSubject } from '@/combat/runtime/invisibility.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { applyDamageToPlayer, applyHealingToPlayer } from '@/combat/runtime/damage.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { Round as R } from '@/domain/encounter.ts';
import { SLUG, aria, bootFixture, castAt, dungeon, replyToOffers, character, check, fight, hasCondition, hpOf, idOf, plainSwing, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';
import { getStateEngine } from '@/state.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { DamageResistanceHook } from '@/combat/stateEngine/hooks/DamageResistanceHook.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const as = (cls: string, level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: cls, level, classes: [{ class: cls, level }], proficiencyBonus: 6,
  stats: { str: 16, dex: 16, con: 16, int: 16, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined,
  resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, skillProficiencies: [],
  expertiseSkills: [], inventory: [sword] as never, equipment: { mainHand: 'longsword' }, damageResistances: [], wildShape: undefined,
  ...extra,
}) as Character);
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
function myTurn(zombies: Record<string, { gx: number; gy: number }> = { z1: { gx: 3, gy: 5 } }) {
  const f = fight(zombies, true); // Bex stands by
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const turn = (id: string, round: number) => ({ participantId: id, participantName: id, isPlayer: id !== 'z1', round });
const use = async (abilityKey: string, extra: Record<string, unknown> = {}) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA, ...extra });
  await sleep(700);
};
/** Takes an Epic Boon at Fighter 18 → 19, with `more` picks on the same screen; returns what the level-up writes. */
const takeBoon = async (boon: string, more: Record<string, string[]> = {}) => {
  const c = { ...(await sheet()), class: 'Fighter', level: 18, classes: [{ class: 'Fighter', level: 18 }] } as Character;
  const ctx = { character: c, classes: c.classes!, className: 'Fighter', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
  return { c, ctx, sections: levelUpSections(ctx, { feat: [boon] }), out: applyLevelUp(ctx, { feat: [boon], abilities: ['con'], ...more }) };
};

describe('Level 19', () => {
  beforeAll(async () => { await bootFixture('level19'); });
  afterAll(shutdownFixture);

  check('Epic Boon: every class at 19 picks one; the boons are on the list', async () => {
    const { sections } = await takeBoon('Boon of Truesight');
    const names = sections.find(s => s.id === 'feat')?.options.map(o => o.name) ?? [];
    for (const b of ['Boon of Combat Prowess', 'Boon of Dimensional Travel', 'Boon of Energy Resistance', 'Boon of Fate', 'Boon of Fortitude', 'Boon of Irresistible Offense', 'Boon of Recovery', 'Boon of Skill', 'Boon of Speed', 'Boon of the Night Spirit', 'Boon of Truesight']) {
      assert.ok(names.includes(b), b);
    }
    assert.ok(!names.includes('Boon of Spell Recall'), 'a Fighter has no Spellcasting feature');
  });

  // ── Boon of Truesight ──
  check('Boon of Truesight: Truesight 60 ft — sees an Invisible z2 55 ft off; without it, no', async () => {
    for (const [feats, sees] of [[['Boon of Truesight'], true], [[], false]] as const) {
      await as('Fighter', 19, { feats: [...feats] });
      assert.strictEqual(characterSenses(await sheet()).some(s => s.kind === 'truesight' && s.rangeFt === 60), sees);
      const f = myTurn({ z2: { gx: 13, gy: 5 } });
      f.aria.senses = buildPlayerParticipant(SLUG, 'Aria', await sheet(), false).senses;
      await applyCondition(SLUG, 'z2', 'Invisible', undefined);
      assert.strictEqual(canSeeSubject(SLUG, ARIA, 'z2'), sees, feats.join() || 'no boon');
      f.teardown();
    }
  });

  // ── Boon of Speed ──
  check('Boon of Speed: +30 ft Speed; Escape Artist — a Bonus Action Disengage that ends Grappled', async () => {
    await as('Fighter', 19, { feats: ['Boon of Speed'], conditions: [{ name: 'Grappled', grappledBy: 'z1' }] as never });
    assert.strictEqual(speedFt(await sheet()), 60);
    const f = myTurn();
    await use('escapeArtist');
    assert.ok(!(await hasCondition(ARIA, 'Grappled')), 'free of the grapple');
    assert.ok(f.aria.disengaging, 'Disengaged');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    f.teardown();
    await as('Fighter', 19, { conditions: [{ name: 'Grappled', grappledBy: 'z1' }] as never });
    assert.strictEqual(speedFt(await sheet()), 30);
    const g = myTurn();
    await use('escapeArtist');
    assert.ok(await hasCondition(ARIA, 'Grappled'), 'no boon: no Escape Artist');
    g.teardown();
  });

  // ── Boon of Skill ──
  check('Boon of Skill: proficiency in every skill and Expertise in the one picked', async () => {
    await as('Fighter', 18, { skillProficiencies: ['Athletics'] });
    const { sections, out } = await takeBoon('Boon of Skill', { 'expertise:19:boon': ['Stealth'] });
    assert.ok(sections.some(s => s.id === 'expertise:19:boon'), 'the Expertise pick');
    assert.deepStrictEqual([...out.skillProficiencies!].sort(), Object.keys(SKILL_ABILITY).sort());
    assert.ok(out.expertiseSkills?.includes('Stealth'));
  });

  // ── Boon of Fortitude ──
  check('Boon of Fortitude: +40 Hit Point maximum (level-up adds it); one healing a turn gives Con (+3) more', async () => {
    await as('Fighter', 18);
    const { c, out } = await takeBoon('Boon of Fortitude');
    assert.strictEqual(featureHitPoints({ ...c, feats: out.feats }), 40);
    const after = { ...c, level: 19, classes: [{ class: 'Fighter', level: 19 }], stats: out.stats! };
    const plain = levelUpHitPoints('average', 10, c, undefined, after).gain;
    assert.strictEqual(levelUpHitPoints('average', 10, c, undefined, { ...after, feats: out.feats }).gain - plain, 40, 'level-up adds the 40');
    await as('Fighter', 19, { feats: ['Boon of Fortitude'] });
    const f = myTurn();
    f.aria.fortitudeHeal = buildPlayerParticipant(SLUG, 'Aria', await sheet(), false).fortitudeHeal;
    f.aria.currentHp = 10;
    applyHealingToPlayer(SLUG, f.aria, ARIA, 5, 'Potion', ARIA);
    assert.strictEqual(f.aria.currentHp, 10 + 5 + 3, 'Con +3 on the first');
    applyHealingToPlayer(SLUG, f.aria, ARIA, 5, 'Potion', ARIA);
    assert.strictEqual(f.aria.currentHp, 18 + 5, 'not twice a turn');
    f.aria.refillResources();
    applyHealingToPlayer(SLUG, f.aria, ARIA, 5, 'Potion', ARIA);
    assert.strictEqual(f.aria.currentHp, 23 + 5 + 3, 'back at her next turn');
    f.teardown();
  });

  // ── Boon of Spell Recall ──
  check('Boon of Spell Recall: a level 1 slot cast keeps its slot on a d4 of 1, spends it on a 4; without the boon a 1 spends it', async () => {
    for (const [feats, roll, kept] of [[['Boon of Spell Recall'], 0.1, true], [['Boon of Spell Recall'], 0.9, false], [[], 0.1, false]] as const) {
      await as('Wizard', 19, { feats: [...feats], spells: ['Magic Missile'] });
      const f = myTurn();
      await withDice(roll, () => castAt('Magic Missile', ['z1'], 1));
      assert.ok(hpOf(f, 'z1') < 100, 'it was cast');
      assert.strictEqual(((await sheet()).spellSlotsUsed?.[0] ?? 0) === 0, kept, `${feats.join() || 'no boon'}, d4 ${roll}`);
      f.teardown();
    }
  });

  // ── Boon of Irresistible Offense ──
  check('Boon of Irresistible Offense: her Slashing ignores z1’s Resistance; a natural 20 adds her Strength (16)', async () => {
    const swing = async (feats: string[], roll: number) => {
      await as('Fighter', 19, { feats });
      const f = myTurn();
      f.aria.ignoresPhysicalResistance = buildPlayerParticipant(SLUG, 'Aria', await sheet(), false).ignoresPhysicalResistance;
      getStateEngine(SLUG).register(new DamageResistanceHook({ id: 'z1-resist', ownerId: 'z1', source: 'innate:Slashing', kind: 'damageResistance', damageType: 'Slashing', mode: 'resistance' }));
      await withDice(roll, () => plainSwing('z1'));
      const dealt = 100 - hpOf(f, 'z1');
      f.teardown();
      return dealt;
    };
    assert.strictEqual(await swing(['Boon of Irresistible Offense'], 0.5), 8, 'Resistance ignored: 5 + Str 3');
    assert.strictEqual(await swing([], 0.5), 4, 'resisted: halved');
    assert.strictEqual(await swing(['Boon of Irresistible Offense'], 0.999), 8 + 8 + 3 + 16, 'a natural 20: crit 2d8 + 3, Overwhelming Strike +16, not halved');
    assert.strictEqual(await swing([], 0.999), Math.floor((8 + 8 + 3) / 2), 'without: the crit, halved');
    await as('Fighter', 19, { spells: [] });
    const plain = measureHero(await sheet()).dpr;
    await as('Fighter', 19, { spells: [], feats: ['Boon of Irresistible Offense'] });
    assert.ok(measureHero(await sheet()).dpr > plain, 'measureHero counts Overwhelming Strike');
  });

  // ── Boon of Recovery ──
  check('Boon of Recovery: Last Stand — dropped to 0, up at 1 + half her maximum (21), once a Long Rest; Recover Vitality heals the d10s spent', async () => {
    await as('Fighter', 19, { feats: ['Boon of Recovery'] });
    let f = myTurn();
    await applyDamageToPlayer(SLUG, f.aria, 50, { charId: ARIA });
    assert.strictEqual(f.aria.currentHp, 21, 'Last Stand');
    await applyDamageToPlayer(SLUG, f.aria, 50, { charId: ARIA });
    assert.strictEqual(f.aria.currentHp, 0, 'once a Long Rest');
    f.teardown();
    await as('Fighter', 19);
    f = myTurn();
    await applyDamageToPlayer(SLUG, f.aria, 50, { charId: ARIA });
    assert.strictEqual(f.aria.currentHp, 0, 'no boon');
    f.teardown();
    await as('Fighter', 19, { feats: ['Boon of Recovery'], currentHp: 10 });
    f = myTurn();
    f.aria.currentHp = 10;
    await withDice(0.5, () => use('recoverVitality', { chosenAmount: 3 }));
    assert.strictEqual(f.aria.currentHp, 10 + 18, '3d10 (6 each)');
    assert.strictEqual(resourceCurrent(await sheet(), 'recoverVitality'), 7);
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    f.teardown();
  });

  // ── Boon of Dimensional Travel ──
  check('Boon of Dimensional Travel: the Attack action, or a Magic-action spell, gives 30 ft that doesn’t provoke; without the boon, none', async () => {
    for (const [feats, ft] of [[['Boon of Dimensional Travel'], 30], [[], 0]] as const) {
      await as('Fighter', 19, { feats: [...feats], spells: ['Sacred Flame'] });
      let f = myTurn();
      await withDice(0.5, () => plainSwing('z1'));
      assert.strictEqual(f.aria.freeMoveFt, ft, `${feats.join() || 'no boon'}: the Attack action`);
      f.teardown();
      f = myTurn();
      await withDice(0.5, () => castAt('Sacred Flame', ['z1'], 0));
      assert.strictEqual(f.aria.freeMoveFt, ft, `${feats.join() || 'no boon'}: the Magic action`);
      f.teardown();
    }
  });

  // ── Boon of Combat Prowess ──
  check('Boon of Combat Prowess: a miss (AC 30) becomes a hit — once until the start of her next turn; without the boon it stays a miss', async () => {
    const swing = async (reply: string | null) => {
      const r = replyToOffers(reply);
      const result = await withDice(0.5, () => plainSwing('z1'));
      r.stop();
      return { hit: result.hit, offered: r.offers.some(o => o.options.some(x => x.kind === 'combatProwess')) };
    };
    await as('Fighter', 19, { feats: ['Boon of Combat Prowess'] });
    const f = myTurn();
    f.z['z1']!.creature!.ac = 30;
    assert.deepStrictEqual(await swing('Boon of Combat Prowess'), { hit: true, offered: true });
    f.aria.actionsRemaining = 1;
    assert.deepStrictEqual(await swing('Boon of Combat Prowess'), { hit: false, offered: false }, 'used until her next turn');
    f.aria.refillResources();
    assert.deepStrictEqual(await swing(null), { hit: false, offered: true }, 'back at her next turn (declined here)');
    f.teardown();
    await as('Fighter', 19);
    const g = myTurn();
    g.z['z1']!.creature!.ac = 30;
    assert.deepStrictEqual(await swing('Boon of Combat Prowess'), { hit: false, offered: false }, 'no boon');
    g.teardown();
  });

  // ── Boon of the Night Spirit ──
  check('Boon of the Night Spirit: in darkness Merge with Shadows makes her Invisible until the turn she acts ends; refused in bright light; Shadowy Form resists all but Psychic and Radiant in the dark only', async () => {
    const hit = async (damageType: string) => (await getStateEngine(SLUG).trigger('beforeDamage', { sourceId: 'z1', targetId: ARIA, targetName: 'Aria', amount: 20, damageType, sourceName: 'Lash' })).amount;
    await as('Fighter', 19, { feats: ['Boon of the Night Spirit'] });
    try {
      let f = myTurn();
      buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
      await use('mergeWithShadows');
      assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'bright light: refused');
      assert.strictEqual(await hit('Fire'), 20, 'no Shadowy Form in bright light');
      f.teardown();
      dungeon.illumination = 0.2;
      f = myTurn();
      buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
      await use('mergeWithShadows');
      assert.ok(await hasCondition(ARIA, 'Invisible'), 'in the dark');
      await getStateEngine(SLUG).trigger('afterTurn', turn(ARIA, 1));
      assert.ok(await hasCondition(ARIA, 'Invisible'), 'the Bonus Action that merged doesn’t end it');
      f.aria.refillResources();
      await withDice(0.5, () => plainSwing('z1'));
      assert.ok(await hasCondition(ARIA, 'Invisible'), 'still Invisible through the action');
      await getStateEngine(SLUG).trigger('afterTurn', turn(ARIA, 2));
      await sleep(100);
      assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'gone once the turn she acted in ends');
      assert.strictEqual(await hit('Fire'), 10, 'Shadowy Form');
      assert.strictEqual(await hit('Psychic'), 20, 'not Psychic');
      assert.strictEqual(await hit('Radiant'), 20, 'not Radiant');
      f.teardown();
    } finally { dungeon.illumination = undefined as never; }
  });

  // ── Boon of Energy Resistance ──
  check('Boon of Energy Resistance: two types picked at level-up and resisted, changed on a Long Rest; Energy Redirection sends a Fire hit back (Dex save, 2d12 + Con)', async () => {
    await as('Fighter', 18);
    const { sections, out } = await takeBoon('Boon of Energy Resistance', { 'option:Boon of Energy Resistance': ['Fire', 'Cold'] });
    assert.strictEqual(sections.find(x => x.id === 'option:Boon of Energy Resistance')?.count, 2);
    assert.deepStrictEqual(out.featureChoices?.['Boon of Energy Resistance'], ['Fire', 'Cold']);
    await as('Fighter', 19, { feats: ['Boon of Energy Resistance'], featureChoices: { 'Boon of Energy Resistance': ['Fire', 'Cold'] } });
    const me = await sheet();
    assert.ok(characterDamageResistances(me).includes('Fire') && characterDamageResistances(me).includes('Cold'));
    assert.ok(restChoiceFeatures(me, 'long', [] as never).some(r => r.key === 'Boon of Energy Resistance'), 'a Long Rest swap');
    assert.ok(!restChoiceFeatures(me, 'short', [] as never).some(r => r.key === 'Boon of Energy Resistance'), 'not a Short Rest');

    const f = fight({ z1: { gx: 3, gy: 5 } });
    const round = new R(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
    buildPlayerParticipant(SLUG, 'Aria', me, false);
    const r = replyToOffers('z1'); // the creature picked (the option's key)
    await withDice(0.5, () => getStateEngine(SLUG).trigger('afterDamage', { sourceId: 'z1', targetId: ARIA, targetName: 'Aria', amount: 10, damageType: 'Fire', sourceName: 'Fire Lash' }));
    r.stop();
    assert.strictEqual(100 - hpOf(f, 'z1'), 7 + 7 + 3, 'failed its Dex save: 2d12 (7 each) + Con 3');
    assert.ok(!f.aria.hasResource('reaction'), 'a Reaction');
    f.aria.refillResources();
    const before = hpOf(f, 'z1');
    const s2 = replyToOffers('z1');
    await withDice(0.5, () => getStateEngine(SLUG).trigger('afterDamage', { sourceId: 'z1', targetId: ARIA, targetName: 'Aria', amount: 10, damageType: 'Lightning', sourceName: 'Shock' }));
    s2.stop();
    assert.strictEqual(hpOf(f, 'z1'), before, 'not a chosen type');
    f.teardown();
  });

  // ── Boon of Fate ──
  check('Boon of Fate: −2d4 turns z1’s made save into a failure, once a fight; +2d4 lifts Bex’s failed one; no boon, no offer', async () => {
    const save = async (who: string, dc: number, reply: string | null) => {
      const r = replyToOffers(reply);
      const out = await withDice(0.5, () => rollSavingThrow(SLUG, who, 'wis', dc));
      r.stop();
      return { saved: out.saved, offered: r.offers.some(o => o.options.some(x => x.kind === 'fate')) };
    };
    await as('Fighter', 19, { feats: ['Boon of Fate'] });
    const holds = async () => buildPlayerParticipant(SLUG, 'Aria', await sheet(), false).hasFate; // what joining the fight sets
    let f = myTurn();
    f.aria.hasFate = await holds();
    assert.deepStrictEqual(await save('z1', 30, null), { saved: false, offered: false }, 'a foe’s failure: nothing to twist');
    assert.deepStrictEqual(await save(BEX, 1, null), { saved: true, offered: false }, 'an ally’s success: nothing to twist');
    // z1's Wisdom is 1: an 11 on the die totals 6 — DC 5 made, less 2d4 (6) it's 0.
    assert.deepStrictEqual(await save('z1', 5, 'Boon of Fate'), { saved: false, offered: true }, 'a foe’s made save, less 2d4');
    assert.deepStrictEqual(await save('z1', 5, 'Boon of Fate'), { saved: true, offered: false }, 'once a fight');
    f.teardown();
    f = myTurn();
    f.aria.hasFate = await holds();
    const bex = (await withDice(0.5, () => rollSavingThrow(SLUG, BEX, 'wis', 99))).total; // offered and declined: not used
    assert.deepStrictEqual(await save(BEX, bex + 3, 'Boon of Fate'), { saved: true, offered: true }, 'an ally’s failure plus 2d4 (6)');
    f.teardown();
    await as('Fighter', 19);
    f = myTurn();
    f.aria.hasFate = await holds();
    assert.deepStrictEqual(await save('z1', 5, 'Boon of Fate'), { saved: true, offered: false }, 'no boon');
    f.teardown();
  });

  // ── The rest at 19 (data) ──
  check('Level 19 data: every class gains Epic Boon; a second 6th-level slot for full casters, the second 5th for half casters; 19 Focus and Sorcery Points', async () => {
    const CLASSES = ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'];
    for (const cls of CLASSES) assert.deepStrictEqual(levelGains(cls, 19).features.map(f => f.name), ['Epic Boon'], cls);
    const sheetOf = (cls: string, level: number) => ({ class: cls, level, classes: [{ class: cls, level }] }) as Character;
    for (const cls of ['Bard', 'Cleric', 'Druid', 'Sorcerer', 'Wizard']) {
      assert.strictEqual(spellSlotTable(sheetOf(cls, 19)).slots[5], 2, `${cls} 19: two 6th`);
      assert.strictEqual(spellSlotTable(sheetOf(cls, 18)).slots[5], 1, `${cls} 18: one 6th`);
    }
    for (const cls of ['Paladin', 'Ranger']) {
      assert.strictEqual(spellSlotTable(sheetOf(cls, 19)).slots[4], 2, `${cls} 19: two 5th`);
      assert.strictEqual(spellSlotTable(sheetOf(cls, 18)).slots[4], 1, `${cls} 18`);
    }
    assert.strictEqual(resourceMax(sheetOf('Monk', 19), 'focusPoints'), 19);
    assert.strictEqual(resourceMax(sheetOf('Sorcerer', 19), 'sorceryPoints'), 19);
  });
});
