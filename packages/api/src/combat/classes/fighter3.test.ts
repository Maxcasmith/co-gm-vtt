// Fighter level 3 — Champion: Improved Critical (weapon / Unarmed Strike crits on 19-20) and Remarkable Athlete
// (Advantage on Initiative and Athletics; after a crit, half Speed that doesn't provoke), on the fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/fighter3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, RollBreakdown } from 'shared';
import { critThreshold } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { rollCheck } from '@/combat/runtime/rolls.ts';
import { buildPlayerParticipant } from '@/combat/runtime/lifecycle.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { resolveHit } from '@/combat/dice.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { SLUG, answerReaction, bootFixture, castAttack, check, dungeon, fight, granted, idOf, plainSwing, shutdownFixture, sleep, swings, swingsSpell, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const CHAMPION = 'Champion';
const asFighter = (level: number, subclass: string = CHAMPION, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Fighter', level, classes: [{ class: 'Fighter', level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: level >= 5 ? 3 : 2,
  stats: { ...c.stats, str: 16, dex: 10 }, conditions: [], resourceUses: {}, equipment: { mainHand: 'longsword' }, ...extra,
}));
const labels = (b: RollBreakdown | undefined) => (b?.modeSources ?? []).map(s => s.label);
/** On Aria's turn, z1 beside her with AC 30 — only a Critical Hit lands. */
function onMyTurn(ac = 30) {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  f.z['z1']!.creature!.ac = ac;
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
/** A d20 pinned to `face` (every other die to the same fraction). */
const at = (face: number) => (face - 0.5) / 20;
const swingWith = (face: number) => withDice(at(face), () => plainSwing('z1'));

describe('Fighter 3', () => {
  beforeAll(async () => { await bootFixture('fighter3'); });
  afterAll(shutdownFixture);

  // ── Improved Critical ──
  check('Improved Critical: a 19 is a Critical Hit — hits AC 30 and rolls the weapon\'s dice twice', async () => {
    await asFighter(3);
    const f = onMyTurn();
    const r = await swingWith(19);
    assert.ok(r.hit && r.isCrit, `19: hit ${r.hit} crit ${r.isCrit}`);
    assert.strictEqual(r.critRolls?.length, 2, 'two passes of the dice');
    f.teardown();
  });

  check('Improved Critical: an 18 is not; a Fighter 3 of no subclass (or a Champion 2) crits only on 20', async () => {
    await asFighter(3);
    let f = onMyTurn();
    const r18 = await swingWith(18);
    assert.ok(!r18.isCrit && !r18.hit, '18 vs AC 30 misses');
    f.teardown();
    for (const [level, sub] of [[3, ''], [2, CHAMPION]] as const) {
      await asFighter(level, sub);
      f = onMyTurn();
      const r = await swingWith(19);
      assert.ok(!r.isCrit && !r.hit, `${level} ${sub || 'no subclass'}: 19 is an ordinary roll`);
      f.aria.actionsRemaining = 1;
      const r20 = await swingWith(20);
      assert.ok(r20.isCrit, 'a 20 always crits');
      f.teardown();
    }
  });

  check('Improved Critical: weapon attacks only — a 19 on a spell attack (Fire Bolt) is no crit', async () => {
    await asFighter(3, CHAMPION, { spells: ['Fire Bolt'] });
    const f = onMyTurn(5);
    const before = swings.length;
    await withDice(at(19), () => castAttack('Fire Bolt', ['z1']));
    const spellSwings = swingsSpell as { isCrit?: boolean }[];
    assert.ok(!spellSwings.at(-1)?.isCrit, 'spell attack: 19 is not a crit');
    assert.strictEqual(swings.length, before, 'it went down the spell path');
    f.teardown();
  });

  check('Improved Critical: her Opportunity Attack crits on a 19 too (AC 30 still hit)', async () => {
    await asFighter(3);
    const f = onMyTurn();
    const ans = answerReaction('Attack of Opportunity');
    const hp = f.z['z1']!.creature!.currentHp;
    await withDice(at(19), () => checkMovementTriggers(SLUG, 'z1', 3, 5, 9, 5));
    await sleep(500);
    ans.stop();
    assert.ok(ans.offers.length === 1, 'offered');
    assert.ok(f.z['z1']!.creature!.currentHp < hp, 'the 19 crit lands against AC 30');
    f.teardown();
  });

  check('Improved Critical: Superior Critical at 15 widens it to 18; multiclass reads the Fighter levels', () => {
    const ch = (classes: Character['classes']) => ({ class: 'Fighter', level: 1, classes }) as Character;
    assert.strictEqual(critThreshold(ch([{ class: 'Fighter', level: 3, subclass: CHAMPION }])), 19);
    assert.strictEqual(critThreshold(ch([{ class: 'Fighter', level: 15, subclass: CHAMPION }])), 18);
    assert.strictEqual(critThreshold(ch([{ class: 'Rogue', level: 5 }, { class: 'Fighter', level: 3, subclass: CHAMPION }])), 19);
    assert.strictEqual(critThreshold(ch([{ class: 'Fighter', level: 20 }])), 20);
    assert.strictEqual(critThreshold(undefined), 20, 'a creature');
    assert.ok(resolveHit(19, 0, 30, 19) && !resolveHit(19, 0, 30) && !resolveHit(1, 99, 2, 19), 'a crit hits; a 1 misses');
    return Promise.resolve();
  });

  check('Improved Critical: measureHero counts the 19s', async () => {
    await asFighter(3);
    const champ = measureHero((await getCharacter(SLUG, ARIA))!);
    await asFighter(3, '');
    const plain = measureHero((await getCharacter(SLUG, ARIA))!);
    assert.ok(champ.dpr > plain.dpr, `${champ.dpr} > ${plain.dpr}`);
  });

  // ── Remarkable Athlete ──
  check('Remarkable Athlete: Advantage on Initiative and on Athletics — not on other checks, not without the subclass', async () => {
    await asFighter(3);
    const champ = (await getCharacter(SLUG, ARIA))!;
    assert.ok(labels(buildPlayerParticipant(SLUG, 'Aria', champ, false).initiativeRoll).includes('Remarkable Athlete'));
    const engine = new StateEngine('ra');
    assert.strictEqual(rollCheck(engine, ARIA, champ.stats, champ, champ, 'str', 'Athletics').mode, 'advantage');
    assert.strictEqual(rollCheck(engine, ARIA, champ.stats, champ, champ, 'dex', 'Acrobatics').mode, 'normal');
    assert.strictEqual(rollCheck(engine, ARIA, champ.stats, champ, champ, 'str').mode, 'normal', 'a plain Strength check');
    const surprised = buildPlayerParticipant(SLUG, 'Aria', champ, true).initiativeRoll!;
    assert.strictEqual(surprised.mode, 'normal', 'Surprised Disadvantage and the Advantage cancel');
    await asFighter(3, '');
    const plain = (await getCharacter(SLUG, ARIA))!;
    assert.ok(!labels(buildPlayerParticipant(SLUG, 'Aria', plain, false).initiativeRoll).includes('Remarkable Athlete'));
    assert.strictEqual(rollCheck(engine, ARIA, plain.stats, plain, plain, 'str', 'Athletics').mode, 'normal');
  });

  check('Remarkable Athlete: a crit on her turn grants 15 ft (half of 30) that doesn\'t provoke; past it, leaving reach provokes', async () => {
    await asFighter(3);
    const f = onMyTurn();
    granted.length = 0;
    await swingWith(19);
    assert.deepStrictEqual(granted, [15], 'half Speed granted');
    assert.strictEqual(f.aria.freeMoveFt, 15);
    // Step out of z1's reach (2,5) → (0,5): 10 ft, inside the 15.
    const before = swings.length;
    await withDice(0.5, () => checkMovementTriggers(SLUG, ARIA, 2, 5, 0, 5));
    await sleep(500);
    assert.strictEqual(swings.length, before, 'no Opportunity Attack');
    assert.strictEqual(f.aria.freeMoveFt, 5);
    // Back in, then out again for 10 more: over what's left — z1 swings.
    dungeon.positions!.Aria = { gx: 2, gy: 5 };
    await withDice(0.5, () => checkMovementTriggers(SLUG, ARIA, 2, 5, 0, 5));
    await sleep(800);
    assert.ok(swings.length > before, 'the free move ran out, so leaving reach provokes');
    f.teardown();
  });

  check('Remarkable Athlete: no move on a non-crit hit, none for a non-Champion crit, and it is gone at her next turn', async () => {
    await asFighter(3);
    let f = onMyTurn(5);
    granted.length = 0;
    await swingWith(12);
    assert.deepStrictEqual(granted, [], 'an ordinary hit');
    f.teardown();
    await asFighter(3, '');
    f = onMyTurn(5);
    await swingWith(20);
    assert.deepStrictEqual(granted, [], 'a plain Fighter\'s crit');
    f.teardown();
    await asFighter(3);
    f = onMyTurn();
    await swingWith(19);
    f.aria.refillResources();
    assert.strictEqual(f.aria.freeMoveFt, 0, 'per turn');
    f.teardown();
  });
});
