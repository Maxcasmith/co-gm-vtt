// Wizard level 3 — Evoker: Evocation Savant (two level 1-2 Evocation spells into the spellbook for free, one more at each
// new spell level) and Potent Cantrip (a missed cantrip attack, or a made save against one, still takes half its damage).
//   LLM_STUB=1 npx vitest run src/combat/classes/wizard3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ALL_SOURCES, applyLevelUp, levelUpSections } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { ALL_SPELLS, findSpell } from '@/routes/spells.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { SLUG, bootFixture, cast, castAttack, check, fight, hpOf, idOf, shutdownFixture, withDice, withSeq } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const EVOKER = 'Evoker';
const wiz = (level: number, extra: Partial<Character> = {}) => ({
  id: 'w', name: 'Wren', class: 'Wizard', level, classes: [{ class: 'Wizard', level }], background: 'Sage', stats: { str: 8, dex: 14, con: 12, int: 16, wis: 12, cha: 10 },
  skillProficiencies: ['Arcana'], proficiencyBonus: 2, spells: ['Fire Bolt', 'Mage Hand', 'Light', 'Shield', 'Sleep'], spellbook: ['Shield', 'Sleep', 'Magic Missile', 'Detect Magic', 'Feather Fall', 'Mage Armor'],
  spellSources: {}, ...extra,
}) as unknown as Character;
const ctxOf = (c: Character) => ({ character: c, classes: c.classes!, className: 'Wizard', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES });
const asEvoker = (subclass: string = EVOKER, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Wizard', level: 3, classes: [{ class: 'Wizard', level: 3, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 2, conditions: [], spellSlotsUsed: [], ...extra,
}));
function onMyTurn(ac = 30) {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  f.z['z1']!.creature!.ac = ac;
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}

describe('Wizard 3', () => {
  beforeAll(async () => { await bootFixture('wizard3'); });
  afterAll(shutdownFixture);

  // ── Evocation Savant ──
  check('Evocation Savant: two Wizard Evocation spells of level 1-2 she lacks — no cantrips, no other school — into the spellbook, not prepared', async () => {
    const w2 = wiz(2);
    const sec = levelUpSections(ctxOf(w2), { subclass: [EVOKER] }).find(s => s.title === 'Evocation Savant')!;
    assert.ok(sec, 'offered');
    assert.strictEqual(sec.count, 2);
    const spells = sec.options.map(o => findSpell(o.name)!);
    assert.ok(spells.length > 2);
    assert.ok(spells.every(s => s.school === 'Evocation' && s.level >= 1 && s.level <= 2), JSON.stringify(spells.map(s => `${s.name} ${s.level} ${s.school}`)));
    assert.ok(spells.every(s => s.classes.some(c => c.startsWith('Wizard'))), 'Wizard list');
    assert.ok(!sec.options.some(o => o.name === 'Magic Missile'), 'not one already in the book');
    assert.ok(sec.options.some(o => o.name === 'Scorching Ray'), 'level 2 is in reach at Wizard 3');
    const picks: Record<string, string[]> = { subclass: [EVOKER], [sec.id]: ['Burning Hands', 'Scorching Ray'] };
    for (const s of levelUpSections(ctxOf(w2), picks)) if (!picks[s.id]) picks[s.id] = s.options.filter(o => !['Burning Hands', 'Scorching Ray'].includes(o.name)).slice(0, s.count).map(o => o.name);
    const after = applyLevelUp(ctxOf(w2), picks);
    assert.ok(after.spellbook?.includes('Burning Hands') && after.spellbook.includes('Scorching Ray'), 'in the book');
    assert.ok(!after.spells?.includes('Burning Hands') && !after.spells?.includes('Scorching Ray'), 'not prepared for free');
  });

  check('Evocation Savant: one more at Wizard 5 (level 3 now in reach), none at 4 or 6; nothing for a Wizard of another subclass', async () => {
    const w = (level: number, subclass?: string) => wiz(level, { classes: [{ class: 'Wizard', level, ...(subclass ? { subclass } : {}) }] });
    const savant = (c: Character) => levelUpSections(ctxOf(c), {}).find(s => s.title === 'Evocation Savant');
    const at5 = savant(w(4, EVOKER))!;
    assert.strictEqual(at5.count, 1);
    assert.ok(at5.options.some(o => o.name === 'Fireball'), 'level 3 now');
    assert.ok(at5.options.every(o => (findSpell(o.name)?.level ?? 0) >= 1));
    assert.ok(!savant(w(3, EVOKER)), 'Wizard 4: none');
    assert.ok(!savant(w(5, EVOKER)), 'Wizard 6: none');
    assert.ok(!savant(w(4)), 'no subclass');
  });

  // ── Potent Cantrip ──
  check('Potent Cantrip: a missed Fire Bolt still deals half (d10 of 10 → 5); a plain Wizard 3\'s miss deals nothing', async () => {
    await asEvoker();
    let f = onMyTurn();
    await withSeq([0.05, 0.95], () => castAttack('Fire Bolt', ['z1'])); // d20 2 misses AC 30; d10 10
    assert.strictEqual(hpOf(f, 'z1'), 100 - 5);
    f.teardown();
    await asEvoker('');
    f = onMyTurn();
    await withSeq([0.05, 0.95], () => castAttack('Fire Bolt', ['z1']));
    assert.strictEqual(hpOf(f, 'z1'), 100);
    f.teardown();
  });

  check('Potent Cantrip: a made save against Sacred Flame still takes half (d8 of 8 → 4); without it, nothing; a leveled spell is untouched', async () => {
    await asEvoker();
    let f = onMyTurn(8);
    await withDice(0.99, () => cast('Sacred Flame', ['z1'])); // z1 rolls 20, saves
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4);
    f.teardown();
    await asEvoker('');
    f = onMyTurn(8);
    await withDice(0.99, () => cast('Sacred Flame', ['z1']));
    assert.strictEqual(hpOf(f, 'z1'), 100);
    f.teardown();
  });

  check('Potent Cantrip: measureHero counts the half on a miss', async () => {
    await asEvoker('', { spells: ['Fire Bolt'], inventory: [] as never, equipment: {} });
    const plain = measureHero((await getCharacter(SLUG, ARIA))!);
    await asEvoker(EVOKER, { spells: ['Fire Bolt'], inventory: [] as never, equipment: {} });
    const evoker = measureHero((await getCharacter(SLUG, ARIA))!);
    assert.ok(evoker.dpr > plain.dpr, `${evoker.dpr} > ${plain.dpr}`);
  });
});
