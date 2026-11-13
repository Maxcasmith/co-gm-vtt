// Bard level 3 — College of Lore: Bonus Proficiencies (three skills) and Cutting Words (Reaction: cut an enemy's attack
// roll or its damage by the Bardic Die), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/bard3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ALL_SOURCES, applyLevelUp, bardicDie, levelUpSections, resourceCurrent } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { resolveCreatureAttack } from '@/combat/runtime/ai.ts';
import { registerReactionOffers } from '@/combat/runtime/lifecycle.ts';
import { getStateEngine } from '@/state.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { SLUG, answerReaction, bootFixture, check, creatureAttack, dungeon, fight, idOf, registerBarbs, shutdownFixture, sleep, startRound, swings, withSeq } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const LORE = 'College of Lore';
const ATTACK = 'Cutting Words>attack';
const DAMAGE = 'Cutting Words>damage';
/** Aria as a Bard (AC 10, Charisma 16: three Bardic Inspirations), no reaction spells unless asked. */
const asBard = (level: number, subclass: string | undefined = LORE, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Bard', level, classes: [{ class: 'Bard', level, ...(subclass ? { subclass } : {}) }], stats: { ...c.stats, dex: 10, cha: 16 },
  conditions: [], resourceUses: {}, spells: [], currentHp: 40, tempHp: 0, ...extra,
}));
const inspirations = async () => resourceCurrent((await getCharacter(SLUG, ARIA))!, 'bardicInspiration');
/** z1 slams Aria: `seq` pins the dice in order — the d20, then whatever's rolled next (the Bardic Die, the damage). */
const slam = (f: ReturnType<typeof fight>, seq: number[], atk: { bonus: number; damage: string } = { bonus: 0, damage: '1d4' }) =>
  withSeq(seq, async () => { await creatureAttack(f, 'z1', { name: 'Slam', ...atk }); await sleep(800); });
const keys = (ans: ReturnType<typeof answerReaction>) => (ans.offers[0]?.options ?? []).map(o => o.key ?? o.spellName);

describe('Bard 3', () => {
  beforeAll(async () => { await bootFixture('bard3'); });
  afterAll(shutdownFixture);

  // ── Bonus Proficiencies ──
  check('Bonus Proficiencies: picking Lore at Bard 3 asks for three skills of any kind she lacks, and grants them', async () => {
    const b2 = { id: 'b', name: 'Lyra', class: 'Bard', level: 2, classes: [{ class: 'Bard', level: 2 }], background: 'Sage', stats: { str: 8, dex: 14, con: 12, int: 10, wis: 10, cha: 16 },
      skillProficiencies: ['Performance', 'Persuasion', 'Deception'], expertiseSkills: ['Performance', 'Persuasion'], proficiencyBonus: 2, spells: [] } as unknown as Character;
    const ctx = { character: b2, classes: b2.classes!, className: 'Bard', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
    assert.ok(!levelUpSections(ctx, {}).some(s => s.id.startsWith('skill:')), 'no skill pick before the subclass is chosen');
    const skill = levelUpSections(ctx, { subclass: [LORE] }).find(s => s.id.startsWith('skill:'))!;
    assert.strictEqual(skill.count, 3);
    const names = skill.options.map(o => o.name);
    assert.ok(names.includes('Athletics') && names.includes('Stealth'), 'any skill, not a class list');
    assert.ok(!names.includes('Performance') && !names.includes('Arcana'), 'not one she has (Sage gives Arcana)');
    const spells = levelUpSections(ctx, { subclass: [LORE] }).find(s => s.id === 'spells');
    const after = applyLevelUp(ctx, { subclass: [LORE], [skill.id]: ['Athletics', 'Stealth', 'Insight'], ...(spells ? { spells: spells.options.slice(0, spells.count).map(o => o.name) } : {}) });
    for (const s of ['Athletics', 'Stealth', 'Insight']) assert.ok(after.skillProficiencies.includes(s), s);
  });

  // ── Cutting Words ──
  check('Cutting Words: an enemy\'s hit on her is offered both cuts; cutting the attack roll by 4 turns 11 vs AC 10 into a miss, spending the Reaction and a Bardic Inspiration', async () => {
    await asBard(3);
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    const ans = answerReaction(ATTACK);
    await slam(f, [0.5, 0.5]); // d20 10 → 11 total; the d6 comes up 4
    ans.stop();
    assert.deepStrictEqual(keys(ans).sort(), [ATTACK, DAMAGE].sort());
    assert.strictEqual(swings.at(-1)!.hit, false, `cut to a miss: ${swings.at(-1)!.total}`);
    assert.strictEqual(f.aria.reactionsRemaining, 0, 'Reaction spent');
    assert.strictEqual(await inspirations(), 2, 'one of three Bardic Inspirations spent');
    assert.strictEqual(f.aria.currentHp, 40);
    f.teardown();
  });

  check('Cutting Words: a hit the die can\'t turn (21 vs AC 10) is only offered the damage cut, which takes the die off the damage', async () => {
    await asBard(3);
    const g = fight({ z1: { gx: 4, gy: 5 } }); startRound(g);
    registerBarbs();
    const ans2 = answerReaction(DAMAGE);
    await slam(g, [0.9, 0.5], { bonus: 2, damage: '10' }); // 19 + 2 = 21; d6 4 off 10 damage
    ans2.stop();
    assert.deepStrictEqual(keys(ans2), [DAMAGE], 'the attack cut could not make it miss');
    assert.strictEqual(swings.at(-1)!.hit, true);
    assert.strictEqual(g.aria.currentHp, 40 - 6, '10 damage − 4');
    assert.strictEqual(await inspirations(), 2);
    g.teardown();
  });

  check('Cutting Words: a natural 20 is never offered the attack cut', async () => {
    await asBard(3);
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    const ans = answerReaction('decline');
    await slam(f, [0.99], { bonus: -15, damage: '1d4' }); // a natural 20 at −15 still hits
    ans.stop();
    assert.deepStrictEqual(keys(ans), [DAMAGE]);
    assert.strictEqual(await inspirations(), 3, 'declined: nothing spent');
    assert.strictEqual(f.aria.reactionsRemaining, 1);
    f.teardown();
  });

  check('Cutting Words: an enemy hitting her ally Bex within 60 feet is offered too, and the cut saves Bex', async () => {
    await asBard(3);
    const f = fight({ z1: { gx: 4, gy: 6 } }, true); startRound(f);
    registerBarbs();
    const ans = answerReaction(ATTACK);
    await withSeq([0.5, 0.5], async () => {
      await resolveCreatureAttack(SLUG, f.z['z1']!, f.z['z1']!.creature!, { name: 'Slam', bonus: 0, damage: '1d4' } as never, f.bex!, dungeon.positions!, dungeon.positions!.Bex);
      await sleep(800);
    });
    ans.stop();
    assert.ok(keys(ans).includes(ATTACK), `offered on Bex's behalf: ${JSON.stringify(keys(ans))}`);
    assert.strictEqual(swings.at(-1)!.hit, false);
    assert.strictEqual(await inspirations(), 2);
    f.teardown();
  });

  check('Cutting Words: not with no Bardic Inspiration left, not on a miss, not past 60 feet, not for a Bard 3 of another college', async () => {
    const offered = async (setup: () => Promise<unknown>, z: { gx: number; gy: number }, seq: number[], aria?: { gx: number; gy: number }) => {
      await setup();
      const f = fight({ z1: z }); startRound(f);
      if (aria) dungeon.positions!.Aria = aria;
      registerBarbs();
      const ans = answerReaction('decline');
      await slam(f, seq, { bonus: 0, damage: '1d4' });
      ans.stop();
      f.teardown();
      return ans.offers.length > 0;
    };
    assert.ok(await offered(() => asBard(3), { gx: 4, gy: 5 }, [0.5]), 'control: offered');
    assert.ok(!await offered(() => asBard(3, LORE, { resourceUses: { bardicInspiration: 0 } }), { gx: 4, gy: 5 }, [0.5]), 'no Bardic Inspiration');
    assert.ok(!await offered(() => asBard(3), { gx: 4, gy: 5 }, [0]), 'a miss');
    assert.ok(!await offered(() => asBard(3), { gx: 13, gy: 5 }, [0.5], { gx: 0, gy: 5 }), '65 feet away');
    assert.ok(!await offered(() => asBard(3, ''), { gx: 4, gy: 5 }, [0.5]), 'no subclass');
    assert.ok(!await offered(() => asBard(2), { gx: 4, gy: 5 }, [0.5]), 'Bard 2');
  });

  check('Cutting Words: a fight registers the hit brokers for a Lore bard with no reaction spells, not for a plain Bard 3', async () => {
    const brokers = async () => {
      const f = fight({ z1: { gx: 4, gy: 5 } });
      registerReactionOffers(SLUG, (await getCharacter(SLUG, ARIA))!);
      const engine = getStateEngine(SLUG);
      const on = [`reaction-broker:defend:${ARIA}`, `reaction-broker:reroll-attack:${ARIA}`].filter(id => engine.has(id));
      f.teardown();
      return on.length;
    };
    await asBard(3);
    assert.strictEqual(await brokers(), 2, 'the hit on her, and the hit on anyone else');
    await asBard(3, '');
    assert.strictEqual(await brokers(), 0);
  });

  check('Cutting Words: one sidebar with Silvery Barbs — one Reaction, one pick', async () => {
    await asBard(3, LORE, { spells: ['Silvery Barbs'] });
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    const ans = answerReaction(DAMAGE);
    await slam(f, [0.5, 0.5]);
    ans.stop();
    assert.strictEqual(ans.offers.length, 1);
    const names = new Set((ans.offers[0]?.options ?? []).map(o => o.spellName));
    assert.deepStrictEqual([...names].sort(), ['Cutting Words', 'Silvery Barbs']);
    f.teardown();
  });

  check('Cutting Words: the die is the Bardic Die — d6 to Bard 4, d8 at 5, d10 at 10, d12 at 15', async () => {
    assert.deepStrictEqual([1, 4, 5, 9, 10, 15, 20].map(bardicDie), [6, 6, 8, 8, 10, 12, 12]);
    await asBard(5);
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    registerBarbs();
    const ans = answerReaction('decline');
    await slam(f, [0.5]);
    ans.stop();
    assert.ok((ans.offers[0]?.options ?? []).some(o => (o as { sourceName?: string }).sourceName === 'damage (1d8)'), JSON.stringify(ans.offers[0]?.options));
    f.teardown();
  });
});
