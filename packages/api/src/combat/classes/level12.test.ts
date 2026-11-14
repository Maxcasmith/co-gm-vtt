// Level 12, every class (2024 PHB / SRD 5.2.1): only the Ability Score Improvement — and the scaling columns that step at
// 12 (Rage uses 5, Eldritch Invocations 8, Sorcery Points and Focus 12).
//   LLM_STUB=1 npx vitest run src/combat/classes/level12.test.ts   (from packages/api)
import { describe } from 'vitest';
import assert from 'node:assert';
import type { Character, PickSection } from 'shared';
import { ALL_SOURCES, applyLevelUp, levelGains, levelUpHitPoints, levelUpSections, resourceMax } from 'shared';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { check } from '@/spells/fixture.ts';

const stats = { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 };
const CLASSES = ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'];
const at = (cls: string, level: number, extra: Partial<Character> = {}): Character => ({
  id: 'c', name: 'Tess', species: 'Elf', background: 'Wayfarer', class: cls, level, classes: [{ class: cls, level }], stats, proficiencyBonus: 4,
  skillProficiencies: ['Arcana', 'History'], spells: [], spellSources: {}, spellbook: [], featureChoices: {}, invocations: [], inventory: [], equipment: {}, ...extra,
}) as unknown as Character;
const sectionsOf = (c: Character) => levelUpSections({ character: c, classes: c.classes!, className: c.class, allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES }, {});
const byId = (secs: PickSection[], id: string) => secs.find(s => s.id === id);

describe('Level 12', () => {
  check('ASI: every class at 12 offers the ASI feat and nothing else new; +2 Con raises HP for all eleven levels had', async () => {
    for (const cls of CLASSES) {
      assert.ok(byId(sectionsOf(at(cls, 11)), 'feat')?.options.some(o => o.name === 'Ability Score Improvement'), cls);
      assert.deepStrictEqual(levelGains(cls, 12).features.map(f => f.name), ['Ability Score Improvement'], cls);
    }
    const c = at('Fighter', 11);
    const out = applyLevelUp({ character: c, classes: c.classes!, className: 'Fighter', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES }, { feat: ['Ability Score Improvement'], abilities: ['con', 'con'] });
    assert.strictEqual(levelUpHitPoints('average', 10, c, undefined, { ...at('Fighter', 12), stats: out.stats! }).gain, 6 + 3 + 11);
  });

  check('Columns at 12: Rage 5 uses, an eighth Eldritch Invocation, 12 Sorcery Points and Focus Points', async () => {
    assert.strictEqual(resourceMax(at('Barbarian', 12), 'rage'), 5);
    assert.strictEqual(resourceMax(at('Barbarian', 11), 'rage'), 4);
    assert.strictEqual(byId(sectionsOf(at('Warlock', 11, { invocations: ['Agonizing Blast', 'Armor of Shadows', 'Devil\'s Sight', 'Eldritch Mind', 'Mask of Many Faces', 'Misty Visions', 'Repelling Blast'] })), 'invocations')?.count, 1, 'seven → eight');
    assert.strictEqual(resourceMax(at('Sorcerer', 12), 'sorceryPoints'), 12);
    assert.strictEqual(resourceMax(at('Monk', 12), 'focusPoints'), 12);
  });
});
