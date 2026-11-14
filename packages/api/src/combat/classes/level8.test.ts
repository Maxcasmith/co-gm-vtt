// Level 8, every class (2024 PHB / SRD 5.2.1): the Ability Score Improvement for all twelve, and the Druid's Beast
// Shapes step — two more forms, CR 1 and flyers (a flying form gives the Flying condition).
//   LLM_STUB=1 npx vitest run src/combat/classes/level8.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, Picks, PickSection } from 'shared';
import { ALL_SOURCES, WILD_SHAPE_FORMS, applyLevelUp, learnableWildShapeForms, levelUpHitPoints, levelUpSections, resourceMax, spellSlotTable } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { applyWildShape } from '@/combat/runtime/wildShape.ts';
import { SLUG, bootFixture, check, fight, idOf, shutdownFixture, sleep } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const stats = { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 };
const CLASSES = ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'];
/** A level-7 character of `cls` about to take level 8. */
const at7 = (cls: string, extra: Partial<Character> = {}): Character => ({
  id: 'c', name: 'Tess', species: 'Elf', background: 'Wayfarer', class: cls, level: 7, classes: [{ class: cls, level: 7 }], stats, proficiencyBonus: 3,
  skillProficiencies: ['Arcana', 'History'], spells: [], spellSources: {}, spellbook: [], featureChoices: {}, inventory: [], equipment: {}, ...extra,
}) as unknown as Character;
const ctxOf = (c: Character) => ({ character: c, classes: c.classes!, className: c.class, allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES });
const sectionsOf = (c: Character, picks: Picks = {}) => levelUpSections(ctxOf(c), picks);
const byId = (secs: PickSection[], id: string) => secs.find(s => s.id === id);
const names = (s: PickSection | undefined) => (s?.options ?? []).map(o => o.name);
const at = (c: Character, level: number): Character => ({ ...c, level, classes: c.classes!.map(x => ({ ...x, level })) });

describe('Level 8', () => {
  beforeAll(async () => { await bootFixture('level8'); });
  afterAll(shutdownFixture);

  check('ASI: every class at 8 offers the ASI feat; +2 Con raises HP for all eight levels', async () => {
    for (const cls of CLASSES) assert.ok(names(byId(sectionsOf(at7(cls)), 'feat')).includes('Ability Score Improvement'), cls);
    const c = at7('Fighter', { stats: { ...stats, con: 14 } });
    const out = applyLevelUp(ctxOf(c), { feat: ['Ability Score Improvement'], abilities: ['con', 'con'] });
    assert.strictEqual(out.stats?.con, 16);
    const after = { ...at(c, 8), stats: out.stats! };
    // d10 average 6 + the new Con 3, and +1 for each of the seven levels already had.
    assert.strictEqual(levelUpHitPoints('average', 10, c, undefined, after).gain, 6 + 3 + 7);
  });

  check('Druid 8: two more forms (eight), CR 1 and flyers in reach; none of either at 7', async () => {
    const known = ['Cat', 'Wolf', 'Boar', 'Riding Horse', 'Ape', 'Black Bear'];
    const c = at7('Druid', { featureChoices: { 'Wild Shape': known } });
    const forms = byId(sectionsOf(c), 'option:Wild Shape')!;
    assert.strictEqual(forms.count, 2);
    assert.ok(names(forms).includes('Dire Wolf') && names(forms).includes('Giant Eagle'), names(forms).join(', '));
    assert.ok(!names(forms).some(n => known.includes(n)), 'not ones known');
    assert.ok(!learnableWildShapeForms(c).some(f => f.cr === 1 || f.fly), 'Druid 7: CR 1/2 at most, no flyers');
    const after = { ...at(c, 8), ...applyLevelUp(ctxOf(c), { feat: ['Ability Score Improvement'], abilities: ['wis', 'wis'], 'option:Wild Shape': ['Dire Wolf', 'Giant Eagle'] }) } as Character;
    assert.strictEqual(after.featureChoices?.['Wild Shape']?.length, 8);
    assert.strictEqual(resourceMax(at(c, 6), 'wildShape'), 3, 'three uses from 6');
    for (const f of Object.values(WILD_SHAPE_FORMS)) assert.ok(f.cr <= 1, `${f.name}: CR ${f.cr}`);
  });

  check('A flying form: Giant Eagle gives the Flying condition; back to her own shape, or a land form, it goes', async () => {
    await updateCharacter(SLUG, ARIA, c => ({ ...c, class: 'Druid', level: 8, classes: [{ class: 'Druid', level: 8 }], conditions: [], wildShape: undefined, featureChoices: { 'Wild Shape': ['Giant Eagle', 'Dire Wolf'] } }) as Character);
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const flying = async () => !!(await getCharacter(SLUG, ARIA))!.conditions?.some(c => c.name === 'Flying');
    assert.strictEqual(await applyWildShape(SLUG, ARIA, 'Giant Eagle'), undefined);
    await sleep(100);
    assert.ok(await flying(), 'Giant Eagle flies');
    await applyWildShape(SLUG, ARIA, 'Dire Wolf');
    await sleep(100);
    assert.ok(!(await flying()), 'a land form');
    await applyWildShape(SLUG, ARIA, 'Giant Eagle');
    await applyWildShape(SLUG, ARIA, null);
    await sleep(100);
    assert.ok(!(await flying()), 'her own shape');
    f.teardown();
  });

  check('Level 8 tables: Wizard slots 4/3/3/2, Paladin 4/3, Warlock two 4th-level Pact slots', async () => {
    const slots = (cls: string) => spellSlotTable({ class: cls, level: 8, classes: [{ class: cls, level: 8 }] } as Character);
    assert.deepStrictEqual(slots('Wizard').slots.slice(0, 5), [4, 3, 3, 2, 0]);
    assert.deepStrictEqual(slots('Paladin').slots.slice(0, 3), [4, 3, 0]);
    assert.deepStrictEqual(slots('Warlock').pact, { count: 2, level: 4 });
  });
});
