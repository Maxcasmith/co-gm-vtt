// Ranger level 2 — Deft Explorer's Expertise and Fighting Style / Druidic Warrior (Druid cantrips cast with Wisdom).
// Deft Explorer's two languages are not modelled: the game has no languages (Laterbase).
//   LLM_STUB=1 npx vitest run src/combat/classes/ranger2.test.ts   (from packages/api)
import { describe, it } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { applyLevelUp, levelUpSections, spellcastingAbilityFor, ALL_SOURCES } from 'shared';
import { ALL_SPELLS } from '@/routes/spells.ts';

const ranger1 = {
  id: 'r', campaignId: 'x', name: 'Rowan', species: 'Human', background: 'Sage', class: 'Ranger', level: 1, classes: [{ class: 'Ranger', level: 1 }],
  stats: { str: 12, dex: 16, con: 12, int: 18, wis: 14, cha: 8 }, skillProficiencies: ['Survival', 'Stealth'], password: '', portraitPath: '', tokenPath: '', createdAt: '',
} as unknown as Character;
const ctx = (c: Character) => ({ character: c, classes: c.classes!, className: 'Ranger', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES });

describe('Ranger 2', () => {
  it('Deft Explorer: one Expertise, from her proficient skills (sheet or background)', () => {
    const s = levelUpSections(ctx(ranger1), {}).find(x => x.id.startsWith('expertise:'))!;
    assert.strictEqual(s.count, 1);
    const names = s.options.map(o => o.name);
    assert.ok(names.includes('Survival') && names.includes('Arcana'), names.join());
    assert.ok(!names.includes('Athletics'));
  });

  it('Fighting Style or Druidic Warrior: two Druid cantrips, cast with Wisdom (not her higher Intelligence)', () => {
    const fs = levelUpSections(ctx(ranger1), {}).find(x => x.id.startsWith('fs:'))!;
    assert.ok(fs.options.some(o => o.name === 'Druidic Warrior') && fs.options.some(o => o.name === 'Archery'));
    const cantrips = levelUpSections(ctx(ranger1), { [fs.id]: ['Druidic Warrior'] }).find(x => x.title === 'Druidic Warrior Cantrips')!;
    assert.strictEqual(cantrips.count, 2);
    assert.ok(cantrips.options.some(o => o.name === 'Thorn Whip') && !cantrips.options.some(o => o.name === 'Fire Bolt'), 'Druid list only');
    const picks = { [fs.id]: ['Druidic Warrior'], [cantrips.id]: ['Thorn Whip', 'Guidance'], 'expertise:2:0': ['Survival'] };
    const after = { ...ranger1, ...applyLevelUp(ctx(ranger1), picks) } as Character;
    assert.ok(after.spells?.includes('Thorn Whip'));
    assert.strictEqual(spellcastingAbilityFor(after, 'Thorn Whip'), 'wis');
    assert.deepStrictEqual(after.expertiseSkills, ['Survival']);
  });

  it('Fighting Style: picking Archery sets the style the attack code reads', () => {
    const fs = levelUpSections(ctx(ranger1), {}).find(x => x.id.startsWith('fs:'))!;
    const after = applyLevelUp(ctx(ranger1), { [fs.id]: ['Archery'], 'expertise:2:0': ['Stealth'] });
    assert.strictEqual(after.fightingStyle, 'Archery');
  });
});
