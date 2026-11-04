// Wizard level 2 — Scholar: Expertise in one of Arcana, History, Investigation, Medicine, Nature or Religion that she's
// proficient in (sheet or background); applies to every check with it.
//   LLM_STUB=1 npx vitest run src/combat/classes/wizard2.test.ts   (from packages/api)
import { describe, it } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { applyLevelUp, levelUpSections, ALL_SOURCES } from 'shared';
import { checkModifiers } from '@/combat/runtime/rolls.ts';
import { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';

const wiz1 = {
  id: 'w', campaignId: 'x', name: 'Wren', species: 'Human', background: 'Acolyte', class: 'Wizard', level: 1, classes: [{ class: 'Wizard', level: 1 }],
  stats: { str: 8, dex: 14, con: 12, int: 16, wis: 12, cha: 10 }, skillProficiencies: ['Arcana', 'Stealth', 'Medicine'], proficiencyBonus: 2,
  spells: [], password: '', portraitPath: '', tokenPath: '', createdAt: '',
} as unknown as Character;
const ctx = { character: wiz1, classes: wiz1.classes!, className: 'Wizard', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };

describe('Wizard 2', () => {
  it('Scholar: one Expertise, only from the six scholarly skills she is proficient in — Acolyte\'s Religion counts, Stealth never', () => {
    const s = levelUpSections(ctx, {}).find(x => x.id.startsWith('expertise:'))!;
    assert.strictEqual(s.count, 1);
    assert.deepStrictEqual(s.options.map(o => o.name).sort(), ['Arcana', 'Medicine', 'Religion']);
  });

  it('Scholar: the pick doubles Proficiency on the check', () => {
    const s = levelUpSections(ctx, {}).find(x => x.id.startsWith('expertise:'))!;
    const spells = levelUpSections(ctx, {}).find(x => x.id === 'spells');
    const picks = { [s.id]: ['Religion'], ...(spells ? { spells: spells.options.slice(0, spells.count).map(o => o.name) } : {}) };
    const after = { ...wiz1, ...applyLevelUp(ctx, picks) } as Character;
    const lines = checkModifiers(new StateEngine('wiz2-test'), 'w', after.stats, after, 'int', 'Religion');
    assert.deepStrictEqual(lines.filter(l => l.label === 'Proficiency' || l.label === 'Expertise').map(l => l.value), [2, 2]);
  });
});
