// Homebrew Origin feats (the vault's Homebrew/Feats/Origin): Spellbreaker (Witch Hunter) and Cursed Blood (Lycanthrope).
//   LLM_STUB=1 npx vitest run src/combat/classes/originFeats.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { WEREWOLF_CLAWS_ID, activeMastery, calcACBreakdown, isMagicWeapon } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { Round } from '@/domain/encounter.ts';
import { isMagicalEffect, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyHealingToPlayer } from '@/combat/runtime/damage.ts';
import { feralTarget } from '@/combat/runtime/feralTurn.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { WEREWOLF_SOURCE } from '@/combat/stateEngine/hooks/WerewolfHooks.ts';
import { SLUG, aria, beginTurn, blocked, bootFixture, check, creatureAttack, fight, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const as = (background: string, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, background, currentHp: 40, maxHp: 40, tempHp: 0, conditions: [], werewolf: undefined, equipment: { mainHand: 'longsword' },
  inventory: (c.inventory ?? []).filter(i => i.id !== WEREWOLF_CLAWS_ID), ...extra,
}) as Character);
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
const use = async (abilityKey: string) => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA }); await sleep(600); };
/** A fight on Aria's turn (z1 next to her). */
function myTurnFight(withAlly = false, zombies: Record<string, { gx: number; gy: number }> = { z1: { gx: 3, gy: 5 } }) {
  const f = fight(zombies, withAlly);
  const round = new Round(1);
  f.enc.rounds.push(round);
  round.addTurn(f.aria);
  f.aria.refillResources();
  return f;
}
/** A sure creature hit (d20 11 + 20) for a flat amount. */
const hitFor = (f: ReturnType<typeof fight>, damage: number, extra: Record<string, unknown> = {}) =>
  withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Claw', bonus: 20, damage: String(damage), damageType: 'Slashing', ...extra }));
const spellbreakerLine = (b: { modifiers: { label: string; value: number }[] } | undefined) => b?.modifiers.find(m => m.label === 'Spellbreaker')?.value;

describe('Homebrew Origin feats', () => {
  beforeAll(async () => { await bootFixture('originFeats'); });
  afterAll(async () => { await as('Sage'); await shutdownFixture(); });

  // ── Spellbreaker ──
  check('Spellbreaker: what counts as magic — a catalogue spell, non-physical damage, or no damage at all', async () => {
    assert.ok(isMagicalEffect('Burning Hands', 'Fire'), 'a spell');
    assert.ok(isMagicalEffect('Ember Breath', 'Fire'), 'Fire damage');
    assert.ok(isMagicalEffect('Withering Curse', undefined), 'a damage-less debuff');
    assert.ok(!isMagicalEffect('Boulder Slam', 'Bludgeoning'), 'plain physical damage is not');
    assert.ok(!isMagicalEffect('Tail Sweep', 'slashing'), 'case-insensitive');
  });

  check('Spellbreaker: +1 on a save against magic, for a Witch Hunter only', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    try {
      await as('Witch Hunter');
      assert.strictEqual(spellbreakerLine((await rollSavingThrow(SLUG, ARIA, 'wis', 10, [], [], true)).breakdown), 1, 'vs magic: +1');
      assert.strictEqual(spellbreakerLine((await rollSavingThrow(SLUG, ARIA, 'wis', 10, [], [], false)).breakdown), undefined, 'vs a shove: nothing');
      await as('Sage');
      assert.strictEqual(spellbreakerLine((await rollSavingThrow(SLUG, ARIA, 'wis', 10, [], [], true)).breakdown), undefined, 'without the feat: nothing');
    } finally { f.teardown(); }
  });

  // ── Weapon flags ──
  check('Weapons: magic when flagged or carrying a +N', async () => {
    assert.ok(!isMagicWeapon({ attackBonus: 0 }));
    assert.ok(isMagicWeapon({ attackBonus: 1 }), 'a +1 weapon');
    assert.ok(isMagicWeapon({ attackBonus: 0, magic: true }), 'flagged');
  });

  // ── Cursed Blood ──
  check('Cursed Blood: Werewolf Form — Claws in both hands with Vex, AC 10 + Con + Dex, and back again', async () => {
    const f = myTurnFight();
    try {
      await as('Lycanthrope', { stats: { str: 10, dex: 14, con: 16, int: 10, wis: 10, cha: 10 } });
      await use('werewolfForm');
      const c = await sheet();
      assert.ok(c.werewolf && !c.werewolf.forced, 'in the form by choice');
      assert.strictEqual(c.equipment?.mainHand, WEREWOLF_CLAWS_ID);
      assert.strictEqual(c.equipment?.offHand, WEREWOLF_CLAWS_ID);
      const claws = c.inventory!.find(i => i.id === WEREWOLF_CLAWS_ID)!;
      assert.strictEqual(activeMastery(c, claws as never), 'Vex', 'Vex without a Weapon Mastery pick');
      assert.strictEqual(calcACBreakdown(c).total, 10 + 3 + 2, '10 + Con + Dex');
      assert.ok(getStateEngine(SLUG).hooksFrom(ARIA, WEREWOLF_SOURCE).length > 0, 'the form hooks are on');
      f.aria.refillResources();
      await use('leaveWerewolfForm');
      const back = await sheet();
      assert.ok(!back.werewolf, 'own shape');
      assert.strictEqual(back.equipment?.mainHand, 'longsword', 'the sword back in hand');
      assert.ok(!back.inventory!.some(i => i.id === WEREWOLF_CLAWS_ID), 'claws gone');
      assert.strictEqual(getStateEngine(SLUG).hooksFrom(ARIA, WEREWOLF_SOURCE).length, 0, 'hooks gone');
    } finally { f.teardown(); }
  });

  check('Cursed Blood: no feat, no form; below half the form is the curse\'s, not a choice', async () => {
    const f = myTurnFight();
    try {
      await as('Sage');
      await use('werewolfForm');
      assert.ok(!(await sheet()).werewolf, 'a Sage has no werewolf form');
      await as('Lycanthrope');
      f.aria.currentHp = 15;
      await use('werewolfForm');
      assert.ok(!(await sheet()).werewolf, 'refused below half');
      assert.match(blocked.at(-1) ?? '', /curse decides/);
    } finally { f.teardown(); }
  });

  check('Cursed Blood: falling below half turns them, forced; resistance to nonmagical B/P/S only; healing back to half drops it', async () => {
    const f = myTurnFight();
    try {
      await as('Lycanthrope');
      await hitFor(f, 20);
      assert.strictEqual(f.aria.currentHp, 20, 'exactly half: still themselves');
      assert.ok(!(await sheet()).werewolf);
      await hitFor(f, 1);
      assert.strictEqual(f.aria.currentHp, 19);
      assert.ok((await sheet()).werewolf?.forced, 'below half: the curse takes them');
      await hitFor(f, 4);
      assert.strictEqual(f.aria.currentHp, 17, 'a plain claw is halved');
      await hitFor(f, 4, { magic: true });
      assert.strictEqual(f.aria.currentHp, 13, 'a magic weapon is not');
      await hitFor(f, 4, { damageType: 'Fire' });
      assert.strictEqual(f.aria.currentHp, 9, 'Fire is not');
      f.aria.refillResources();
      await use('leaveWerewolfForm');
      assert.ok((await sheet()).werewolf?.forced, 'a forced form can\'t be dropped by choice');
      applyHealingToPlayer(SLUG, f.aria, ARIA, 10, 'Cure Wounds', undefined);
      await sleep(400);
      assert.strictEqual(f.aria.currentHp, 19);
      assert.ok((await sheet()).werewolf, 'still under half: still the wolf');
      applyHealingToPlayer(SLUG, f.aria, ARIA, 1, 'Cure Wounds', undefined);
      await sleep(400);
      assert.ok(!(await sheet()).werewolf, 'back to half: the curse lets go');
    } finally { f.teardown(); }
  });

  check('Cursed Blood: a chosen form turns forced below half, but stays when healed', async () => {
    const f = myTurnFight();
    try {
      await as('Lycanthrope');
      await use('werewolfForm');
      await hitFor(f, 30); // halved to 15 by the form's resistance: 25 left, still above half
      assert.strictEqual(f.aria.currentHp, 25);
      assert.ok(!(await sheet()).werewolf?.forced, 'above half: still in control');
      await hitFor(f, 12);
      assert.ok((await sheet()).werewolf?.forced, 'below half: the curse has it now');
      applyHealingToPlayer(SLUG, f.aria, ARIA, 30, 'Cure Wounds', undefined);
      await sleep(400);
      assert.ok(!(await sheet()).werewolf, 'a form the curse took drops at half, however it started');
    } finally { f.teardown(); }
  });

  check('Cursed Blood: regeneration at turn start (Con + level), blocked by silver until the attacker\'s next turn', async () => {
    const f = myTurnFight();
    try {
      await as('Lycanthrope', { stats: { str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10 } }); // Con +2, level 5
      await hitFor(f, 30);
      assert.strictEqual(f.aria.currentHp, 10);
      await beginTurn(ARIA, 2, true);
      assert.strictEqual(f.aria.currentHp, 17, '+2 Con +5 level');
      await hitFor(f, 4, { silvered: true });
      assert.strictEqual(f.aria.currentHp, 15, 'a silvered (nonmagical) claw is still resisted');
      await beginTurn(ARIA, 3, true);
      assert.strictEqual(f.aria.currentHp, 15, 'silver: no regeneration');
      await beginTurn('z1', 3, false); // the attacker's next turn starts: the block ends
      await beginTurn(ARIA, 4, true);
      assert.strictEqual(f.aria.currentHp, 22, 'regenerating again');
    } finally { f.teardown(); }
  });

  check('Cursed Blood: 0 HP drops the form', async () => {
    const f = myTurnFight();
    try {
      await as('Lycanthrope');
      await hitFor(f, 30);
      assert.ok((await sheet()).werewolf);
      await hitFor(f, 50);
      assert.strictEqual(f.aria.currentHp, 0);
      assert.ok(!(await sheet()).werewolf, 'down: their own shape');
    } finally { f.teardown(); }
  });

  check('Cursed Blood: the curse goes for the closest creature it can see — an ally included', async () => {
    const f = myTurnFight(true, { z1: { gx: 6, gy: 5 } }); // Bex beside Aria, the zombie four cells off
    try {
      assert.strictEqual(feralTarget(SLUG, f.aria)?.name, 'Bex', 'the ally is closest');
      f.bex!.currentHp = 0;
      assert.strictEqual(feralTarget(SLUG, f.aria)?.id, 'z1', 'a downed ally is skipped');
    } finally { f.teardown(); }
  });

  check('Cursed Blood: measureHero counts the two claw swings', async () => {
    const fighter = { class: 'Fighter', level: 1, classes: [{ class: 'Fighter', level: 1 }], spells: [] } as Partial<Character>; // no cantrip to outdo both
    const restore = await sheet();
    await as('Sage', fighter);
    const sage = measureHero(await sheet());
    await as('Lycanthrope', fighter);
    const wolf = measureHero(await sheet());
    await updateCharacter(SLUG, ARIA, () => restore);
    assert.ok(wolf.dpr > sage.dpr, `claws (${wolf.dpr}) beat the longsword (${sage.dpr})`);
  });
});
