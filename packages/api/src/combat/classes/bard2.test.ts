// Bard level 2 — Expertise (level-up pick) and Jack of All Trades (every skill check: exploration, combat, parley), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/bard2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, RollBreakdown } from 'shared';
import { applyLevelUp, levelUpSections, ALL_SOURCES } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { rollSkillCheck, rollCheck } from '@/combat/runtime/rolls.ts';
import { skillBounds } from '@/combat/parley.ts';
import { getStateEngine } from '@/state.ts';
import { SLUG, aria, bootFixture, check, fight, idOf, shutdownFixture, sleep } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
// Background Sage: Arcana + History. Sheet: Perception. Not proficient: Stealth, Athletics, Persuasion.
const asBard = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Bard', level, classes: [{ class: 'Bard', level }], proficiencyBonus: level >= 17 ? 6 : level >= 13 ? 5 : level >= 9 ? 4 : level >= 5 ? 3 : 2,
  skillProficiencies: ['Perception'], expertiseSkills: [], conditions: [], ...extra,
}));
const line = (b: RollBreakdown | undefined, label: string) => b?.modifiers?.find(m => m.label === label)?.value;
const char = async () => (await getCharacter(SLUG, ARIA))!;
const explorationCheck = async (stat: string, skill?: string) => {
  const results: { breakdown: RollBreakdown }[] = [];
  const fn = (r: { breakdown: RollBreakdown }) => results.push(r);
  aria.on('roll:result', fn);
  aria.emit('roll:check', { campaignId: SLUG, characterId: ARIA, stat, ...(skill ? { skill } : {}) });
  await sleep(800);
  aria.off('roll:result', fn);
  return results.at(-1)?.breakdown;
};

describe('Bard 2', () => {
  beforeAll(async () => { await bootFixture('bard2'); });
  afterAll(shutdownFixture);

  // ── Jack of All Trades ──
  check('Jack of All Trades: half Proficiency on an unproficient skill, rounded down, by level', async () => {
    for (const [level, want] of [[2, 1], [5, 1], [9, 2], [13, 2], [17, 3]] as const) {
      await asBard(level);
      const b = rollCheck(getStateEngine(SLUG), ARIA, (await char()).stats, await char(), await char(), 'dex', 'Stealth');
      assert.strictEqual(line(b, 'Jack of All Trades'), want, `Bard ${level}`);
    }
  });

  check('Jack of All Trades: not on a proficient skill (sheet or background), a plain check, or Bard 1', async () => {
    await asBard(2);
    const c = await char();
    const engine = getStateEngine(SLUG);
    assert.strictEqual(line(rollCheck(engine, ARIA, c.stats, c, c, 'wis', 'Perception'), 'Jack of All Trades'), undefined, 'sheet proficiency');
    assert.strictEqual(line(rollCheck(engine, ARIA, c.stats, c, c, 'int', 'Arcana'), 'Jack of All Trades'), undefined, 'background proficiency');
    assert.strictEqual(line(rollCheck(engine, ARIA, c.stats, c, c, 'str'), 'Jack of All Trades'), undefined, 'no skill');
    await asBard(1);
    const c1 = await char();
    assert.strictEqual(line(rollCheck(engine, ARIA, c1.stats, c1, c1, 'dex', 'Stealth'), 'Jack of All Trades'), undefined, 'Bard 1');
  });

  check('Jack of All Trades: a Rogue 3 / Bard 2 has it; a Bard 1 / Rogue 4 does not', async () => {
    const engine = getStateEngine(SLUG);
    await asBard(5, { class: 'Rogue', classes: [{ class: 'Rogue', level: 3 }, { class: 'Bard', level: 2 }] });
    let c = await char();
    assert.strictEqual(line(rollCheck(engine, ARIA, c.stats, c, c, 'str', 'Athletics'), 'Jack of All Trades'), 1);
    await asBard(5, { class: 'Bard', classes: [{ class: 'Bard', level: 1 }, { class: 'Rogue', level: 4 }] });
    c = await char();
    assert.strictEqual(line(rollCheck(engine, ARIA, c.stats, c, c, 'str', 'Athletics'), 'Jack of All Trades'), undefined);
  });

  check('Jack of All Trades: exploration roll, a mid-fight skill check and a parley all count it', async () => {
    await asBard(2);
    assert.strictEqual(line(await explorationCheck('dex', 'Stealth'), 'Jack of All Trades'), 1, 'exploration');
    assert.strictEqual(line(await explorationCheck('dex'), 'Jack of All Trades'), undefined, 'exploration, no skill');
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const r = await rollSkillCheck(SLUG, ARIA, 'Athletics', 10);
    assert.strictEqual(line(r.breakdown, 'Jack of All Trades'), 1, 'combat');
    f.teardown();
    const c = await char();
    assert.strictEqual(skillBounds(c, 'Persuasion').mod, 0 + 1, 'parley: Cha 10 (+0) + Jack of All Trades');
    assert.strictEqual(skillBounds({ ...c, classes: [{ class: 'Bard', level: 1 }], level: 1 }, 'Persuasion').mod, 0, 'parley, Bard 1');
  });

  // ── Expertise ──
  check('Expertise: Bard 1 → 2 asks for two proficient skills and they double Proficiency', async () => {
    await asBard(1, { skillProficiencies: ['Perception', 'Performance', 'Stealth'] });
    const c = await char();
    const ctx = { character: c, classes: c.classes!, className: 'Bard', allSpells: [], enabledSources: ALL_SOURCES };
    const section = levelUpSections(ctx, {}).find(s => s.id.startsWith('expertise:'));
    assert.ok(section, 'an Expertise pick');
    assert.strictEqual(section.count, 2);
    const offered = section.options.map(o => o.name);
    assert.ok(offered.includes('Stealth') && offered.includes('Arcana'), `sheet and background skills: ${offered}`);
    assert.ok(!offered.includes('Athletics'), 'never a skill she isn\'t proficient in');
    const patch = applyLevelUp(ctx, { [section.id]: ['Stealth', 'Arcana'] });
    assert.deepStrictEqual(patch.expertiseSkills, ['Stealth', 'Arcana']);
    await updateCharacter(SLUG, ARIA, x => ({ ...x, ...patch, level: 2, proficiencyBonus: 2 }));
    const after = await char();
    const b = rollCheck(getStateEngine(SLUG), ARIA, after.stats, after, after, 'dex', 'Stealth');
    assert.deepStrictEqual([line(b, 'Proficiency'), line(b, 'Expertise'), line(b, 'Jack of All Trades')], [2, 2, undefined]);
  });
});
