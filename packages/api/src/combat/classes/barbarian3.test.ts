// Barbarian level 3 — Primal Knowledge (skill pick + Strength-for-skills while raging), Rage's Strength Advantage it leans
// on, and the Path of the Berserker's Frenzy, on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/barbarian3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, RollBreakdown } from 'shared';
import { ABILITY_DEFS, ALL_SOURCES, applyLevelUp, levelUpSections } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { rollCheck, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { Round } from '@/domain/encounter.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { SLUG, aria, blocked, bootFixture, bow, swings, check, fight, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BERSERKER = 'Path of the Berserker';
const STATS = { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 10 };
const asBarbarian = (level: number, subclass?: string, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Barbarian', level, classes: [{ class: 'Barbarian', level, ...(subclass ? { subclass } : {}) }], stats: STATS,
  conditions: [], resourceUses: {}, tactics: [], skillProficiencies: ['Perception'], equipment: { mainHand: 'longsword' }, ...extra,
}));
const labels = (b: RollBreakdown | undefined) => (b?.modeSources ?? []).map(s => s.label);
/** A fight on Aria's turn, with her start-of-turn passives (Frenzy) armed the way the lifecycle arms them. */
async function myTurnFight() {
  const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 4 } });
  const round = new Round(1);
  f.enc.rounds.push(round);
  round.addTurn(f.aria);
  f.aria.refillResources();
  registerPassiveClassHooks(getStateEngine(SLUG), ARIA, (await getCharacter(SLUG, ARIA))!);
  return f;
}
const use = async (abilityKey: string) => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA }); await sleep(600); };
/** A sure hit with every die at 4 (d6) — Frenzy's 2d6 is 8, Rage's +2 is 2. */
const hit = async (weapon = sword, target = 'z1') => {
  const before = swings.length;
  const r = await withDice(0.5, () => plainSwing(target, weapon));
  assert.ok(swings.length > before, `the swing went through: ${blocked.at(-1)}`);
  return r;
};
const frenzyOn = (r: { bonusSpellName?: string | undefined }) => (r.bonusSpellName ?? '').includes('Frenzy');

/** Rage's hooks on a bare engine — the Primal Knowledge / Rage-Advantage unit checks. */
async function ragingEngine(name: string) {
  const engine = new StateEngine(name);
  await registerSpellHooks(engine, ABILITY_DEFS['rage']!.hooks!, 'Rage', { ownerId: 'b', casterId: 'b', casterLevel: 3, slotLevel: 0, currentRound: 1 });
  return engine;
}
const barb = (level: number, extra: Partial<Character> = {}) => ({
  id: 'b', name: 'Brakka', class: 'Barbarian', level, classes: [{ class: 'Barbarian', level }], stats: STATS, skillProficiencies: ['Perception', 'Stealth'],
  background: 'Soldier', proficiencyBonus: 2, conditions: [], ...extra,
}) as unknown as Character;

describe('Barbarian 3', () => {
  beforeAll(async () => { await bootFixture('barbarian3'); });
  afterAll(shutdownFixture);

  // ── Primal Knowledge: the pick ──
  check('Primal Knowledge: level 3 asks for the subclass and one more Barbarian skill, not one she has', async () => {
    const b2 = barb(2, { skillProficiencies: ['Perception', 'Athletics'] });
    const ctx = { character: b2, classes: b2.classes!, className: 'Barbarian', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
    const sections = levelUpSections(ctx, {});
    assert.ok(sections.some(s => s.id === 'subclass'));
    const skill = sections.find(s => s.id.startsWith('skill:'))!;
    assert.strictEqual(skill.count, 1);
    assert.deepStrictEqual(skill.options.map(o => o.name).sort(), ['Animal Handling', 'Nature', 'Survival'], 'a Soldier already has Intimidation');
    const after = applyLevelUp(ctx, { subclass: [BERSERKER], [skill.id]: ['Survival'] });
    assert.ok(after.skillProficiencies.includes('Survival'));
    assert.deepStrictEqual(after.classes, [{ class: 'Barbarian', level: 3, subclass: BERSERKER }]);
  });

  // ── Rage's Strength Advantage (2024 PHB Rage; Primal Knowledge's Strength checks lean on it) ──
  check('Rage: Advantage on Strength checks and Strength saves; not on Dexterity', async () => {
    const engine = await ragingEngine('rage-adv');
    const c = barb(3);
    assert.strictEqual(rollCheck(engine, 'b', STATS, c, c, 'str', 'Athletics').mode, 'advantage');
    assert.ok(labels(rollCheck(engine, 'b', STATS, c, c, 'str')).includes('Rage'));
    assert.strictEqual(rollCheck(engine, 'b', STATS, c, c, 'dex', 'Sleight of Hand').mode, 'normal');
    // Saves through the real fight path.
    await asBarbarian(3);
    const f = fight({ z1: { gx: 6, gy: 5 } });
    assert.strictEqual((await rollSavingThrow(SLUG, ARIA, 'str', 10)).breakdown?.mode, 'normal', 'not raging yet');
    await registerSpellHooks(getStateEngine(SLUG), ABILITY_DEFS['rage']!.hooks!, 'Rage', { ownerId: ARIA, casterId: ARIA, casterLevel: 3, slotLevel: 0, currentRound: 1 });
    const save = await rollSavingThrow(SLUG, ARIA, 'str', 10);
    assert.strictEqual(save.breakdown?.mode, 'advantage');
    assert.ok(labels(save.breakdown).includes('Rage'));
    assert.ok(!labels((await rollSavingThrow(SLUG, ARIA, 'wis', 10)).breakdown).includes('Rage'), 'Wisdom save untouched');
    f.teardown();
  });

  // ── Primal Knowledge: Strength for five skills while raging ──
  check('Primal Knowledge: raging, Perception/Stealth/Acrobatics/Intimidation/Survival roll on Strength, with Advantage and proficiency kept', async () => {
    const engine = await ragingEngine('pk');
    const c = barb(3);
    for (const [skill, ability] of [['Perception', 'wis'], ['Stealth', 'dex'], ['Acrobatics', 'dex'], ['Intimidation', 'cha'], ['Survival', 'wis']] as const) {
      const b = rollCheck(engine, 'b', STATS, c, c, ability, skill);
      assert.strictEqual(b.modifiers?.[0]?.label, 'Strength', skill);
      assert.strictEqual(b.modifiers?.[0]?.value, 3, skill);
      assert.strictEqual(b.mode, 'advantage', `${skill}: a Strength check, so Rage's Advantage`);
    }
    const perception = rollCheck(engine, 'b', STATS, c, c, 'wis', 'Perception');
    assert.ok(perception.modifiers?.some(m => m.label === 'Proficiency'), 'proficiency still applies');
  });

  check('Primal Knowledge: not other skills, not unraged, not at Barbarian 2, not when the skill\'s own ability is better', async () => {
    const raging = await ragingEngine('pk-neg');
    const calm = new StateEngine('pk-calm');
    const c3 = barb(3);
    assert.strictEqual(rollCheck(raging, 'b', STATS, c3, c3, 'int', 'Investigation').modifiers?.[0]?.label, 'Intelligence', 'not one of the five');
    assert.strictEqual(rollCheck(raging, 'b', STATS, c3, c3, 'dex', 'Sleight of Hand').modifiers?.[0]?.label, 'Dexterity');
    assert.strictEqual(rollCheck(calm, 'b', STATS, c3, c3, 'wis', 'Perception').modifiers?.[0]?.label, 'Wisdom', 'not raging');
    const c2 = barb(2);
    assert.strictEqual(rollCheck(raging, 'b', STATS, c2, c2, 'wis', 'Perception').modifiers?.[0]?.label, 'Wisdom', 'Barbarian 2');
    const sage = barb(3, { stats: { ...STATS, wis: 18 } });
    assert.strictEqual(rollCheck(raging, 'b', sage.stats, sage, sage, 'wis', 'Perception').modifiers?.[0]?.label, 'Wisdom', 'Wisdom +4 beats Strength +3');
  });

  check('Primal Knowledge: a Fighter 5 / Barbarian 3 has it; Fighter 5 / Barbarian 2 does not', async () => {
    const raging = await ragingEngine('pk-multi');
    const yes = barb(8, { class: 'Fighter', classes: [{ class: 'Fighter', level: 5 }, { class: 'Barbarian', level: 3 }] });
    const no = barb(7, { class: 'Fighter', classes: [{ class: 'Fighter', level: 5 }, { class: 'Barbarian', level: 2 }] });
    assert.strictEqual(rollCheck(raging, 'b', STATS, yes, yes, 'dex', 'Stealth').modifiers?.[0]?.label, 'Strength');
    assert.strictEqual(rollCheck(raging, 'b', STATS, no, no, 'dex', 'Stealth').modifiers?.[0]?.label, 'Dexterity');
  });

  // ── Rage's damage, now gated to Strength attacks ──
  check('Rage: +2 on a Strength weapon hit, nothing on a Dexterity (bow) hit', async () => {
    await asBarbarian(3, undefined, { inventory: [sword, bow, { id: 'arrows', name: 'Arrows', type: 'ammunition', quantity: 20, usableBySlug: 'arrow' }] as never });
    const f = await myTurnFight();
    await use('rage');
    const melee = await hit();
    assert.ok((melee.bonusSpellName ?? '').includes('Rage'), `melee: ${melee.bonusSpellName}`);
    f.aria.actionsRemaining = 1;
    const ranged = await withDice(0.5, () => plainSwing('z1', bow));
    assert.ok(!(ranged.bonusSpellName ?? '').includes('Rage'), `bow: ${ranged.bonusSpellName}`);
    f.teardown();
  });

  // ── Frenzy ──
  check('Frenzy: raging + Reckless, the first Strength hit this turn takes 2d6 more; the second hit does not', async () => {
    await asBarbarian(3, BERSERKER);
    const f = await myTurnFight();
    await use('rage');
    await use('recklessAttack');
    const first = await hit();
    assert.ok(frenzyOn(first), `first: ${first.bonusSpellName}`);
    assert.strictEqual(first.bonusDamage, 2 + 8, 'Rage +2 and Frenzy 2d6 at 4s');
    f.aria.actionsRemaining = 1; // a second attack this turn (Extra Attack's stand-in) — Reckless stays on
    const second = await hit(sword, 'z2');
    assert.ok(!frenzyOn(second), 'once per turn');
    // Next turn it's back.
    f.aria.refillResources();
    registerPassiveClassHooks(getStateEngine(SLUG), ARIA, (await getCharacter(SLUG, ARIA))!);
    await use('recklessAttack'); // declared afresh on the new turn's first attack
    const nextTurn = await hit();
    assert.ok(frenzyOn(nextTurn), 'armed again at her next turn start');
    f.teardown();
  });

  check('Frenzy: not without Rage, not without Reckless Attack', async () => {
    await asBarbarian(3, BERSERKER);
    let f = await myTurnFight();
    await use('recklessAttack');
    assert.ok(!frenzyOn(await hit()), 'reckless, not raging');
    f.teardown();
    f = await myTurnFight();
    await use('rage');
    assert.ok(!frenzyOn(await hit()), 'raging, not reckless');
    f.teardown();
  });

  check('Frenzy: not on a Dexterity (bow) attack, and a missed Dexterity hit does not spend it', async () => {
    await asBarbarian(3, BERSERKER, { inventory: [sword, bow, { id: 'arrows', name: 'Arrows', type: 'ammunition', quantity: 20, usableBySlug: 'arrow' }] as never });
    const f = await myTurnFight();
    await use('rage');
    await use('recklessAttack');
    const shot = await withDice(0.5, () => plainSwing('z1', bow));
    assert.ok(!frenzyOn(shot), 'bow');
    f.aria.actionsRemaining = 1;
    assert.ok(frenzyOn(await hit()), 'still there for the Strength hit');
    f.teardown();
  });

  check('Frenzy: not on someone else\'s turn (an Opportunity Attack), and a Barbarian 3 of no subclass has none', async () => {
    await asBarbarian(3, BERSERKER);
    const f = await myTurnFight();
    await use('rage');
    await use('recklessAttack');
    const hook = getStateEngine(SLUG).getHooksOwnedBy(ARIA, 'onHitBonusDamage').find(h => h.source === 'Frenzy')!;
    assert.ok(hook, 'armed');
    f.enc.advanceTurn(); // the next in the order — a zombie's turn now
    assert.strictEqual(hook.activeNow(getStateEngine(SLUG)), false, 'own turn only');
    f.teardown();
    await asBarbarian(3);
    const g = await myTurnFight();
    assert.ok(!getStateEngine(SLUG).getHooksOwnedBy(ARIA, 'onHitBonusDamage').some(h => h.source === 'Frenzy'), 'no subclass, no Frenzy');
    g.teardown();
  });

  check('Frenzy: scales with Rage Damage — 3d6 at Barbarian 9', async () => {
    await asBarbarian(9, BERSERKER);
    const f = await myTurnFight();
    await use('rage');
    await use('recklessAttack');
    const declined = replyToOffers(null); // Brutal Strike (Barbarian 9) is asked first: keep the Advantage
    const r = await hit();
    declined.stop();
    assert.strictEqual(r.bonusDamage, 3 + 12, 'Rage +3 and Frenzy 3d6 at 4s');
    f.teardown();
  });

  check('Frenzy: a Critical Hit rolls its dice twice', async () => {
    await asBarbarian(3, BERSERKER);
    const f = await myTurnFight();
    await use('rage');
    await use('recklessAttack');
    const r = await withDice(0.999, () => plainSwing('z1')); // a natural 20, every die at its max
    assert.ok(r.isCrit, 'crit');
    assert.strictEqual(r.bonusDamage, 2 + 24, 'Rage +2 once, Frenzy 4d6 at 6s');
    f.teardown();
  });

  check('measureHero: a Berserker counts Frenzy, a plain Barbarian 3 does not', async () => {
    await asBarbarian(3, BERSERKER);
    const berserker = measureHero((await getCharacter(SLUG, ARIA))!);
    await asBarbarian(3);
    const plain = measureHero((await getCharacter(SLUG, ARIA))!);
    assert.strictEqual(Math.round((berserker.dpr - plain.dpr) * 10) / 10, 7, 'Rage Damage 2 × 3.5');
  });
});
