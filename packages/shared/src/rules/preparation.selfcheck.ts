const assert = {
  deepEqual(actual: unknown, expected: unknown) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`); },
};
import { gridSwaps, isAlwaysPrepared, normalizeLegacySpellbook, offSheetSpells, preparePool, preparedGrid, setPrepared } from './preparation.ts';

const LEVELS: Record<string, number> = { 'Fire Bolt': 0, 'Magic Missile': 1, Shield: 1, Sleep: 1, 'Burning Hands': 1, 'Mage Armor': 1, 'Chromatic Orb': 1, Bless: 1, 'Cure Wounds': 1 };
const lookup = (n: string) => (n in LEVELS ? { level: LEVELS[n]!, classes: n === 'Bless' || n === 'Cure Wounds' ? ['Cleric'] : ['Wizard'] } : undefined);

// Legacy level-1 Wizard: 6 learned, 4 prepared; cantrips and feat spells untouched.
const legacy: { class: string; level: number; spells: string[]; spellSources: Record<string, string>; spellbook?: string[] } = { class: 'Wizard', level: 1, spells: ['Fire Bolt', 'Magic Missile', 'Shield', 'Sleep', 'Bless', 'Burning Hands', 'Mage Armor', 'Chromatic Orb'],
  spellSources: { Bless: 'Magic Initiate (Cleric)' } };
const wiz = normalizeLegacySpellbook(legacy, lookup);
assert.deepEqual(wiz.spellbook, ['Magic Missile', 'Shield', 'Sleep', 'Burning Hands', 'Mage Armor', 'Chromatic Orb']);
assert.deepEqual(wiz.spells, ['Fire Bolt', 'Magic Missile', 'Shield', 'Sleep', 'Bless', 'Burning Hands']);
assert.deepEqual(normalizeLegacySpellbook(wiz, lookup) === wiz, true);
assert.deepEqual(isAlwaysPrepared(wiz, 'Bless', lookup), true);
assert.deepEqual(isAlwaysPrepared(wiz, 'Shield', lookup), false);
assert.deepEqual(isAlwaysPrepared(wiz, 'Fire Bolt', lookup), false);
assert.deepEqual(preparedGrid(wiz, 'Wizard', lookup), ['Magic Missile', 'Shield', 'Sleep', 'Burning Hands']);
assert.deepEqual(preparePool(wiz, 'Wizard', []), ['Mage Armor', 'Chromatic Orb']);

const g = ['A', 'B', 'C', null];
assert.deepEqual(gridSwaps(g, ['A', 'X', 'C', 'Y']), 2);

// setPrepared: the new spell takes the dropped one's place in `spells`, the source follows.
const swapped = setPrepared(wiz, 'Wizard', ['Magic Missile', 'Mage Armor', 'Sleep', 'Burning Hands'], lookup);
assert.deepEqual(swapped.spells, ['Fire Bolt', 'Magic Missile', 'Mage Armor', 'Sleep', 'Bless', 'Burning Hands']);
assert.deepEqual(swapped.spellSources?.['Shield'], undefined);
assert.deepEqual(swapped.spellSources?.['Mage Armor'], 'Wizard');

// Cleric prepares from the whole class list up to its top slot level.
const cleric = { class: 'Cleric', level: 1, spells: ['Bless'], spellSources: { Bless: 'Cleric' } };
assert.deepEqual(preparePool(cleric, 'Cleric', Object.keys(LEVELS).map(name => ({ name, ...lookup(name)! }))), ['Cure Wounds']);
assert.deepEqual(preparedGrid(cleric, 'Cleric', lookup), ['Bless', null, null, null]);
// Favored Enemy's Hunter's Mark is always prepared off the list: never offered to prepare.
const rangerPool = preparePool({ class: 'Ranger', level: 1, spells: ['Cure Wounds'] }, 'Ranger', [
  { name: "Hunter's Mark", level: 1, classes: ['Ranger'] }, { name: 'Entangle', level: 1, classes: ['Ranger', 'Druid'] },
]);
assert.deepEqual(rangerPool, ['Entangle']);
assert.deepEqual(offSheetSpells({ class: 'Wizard', level: 3 }), []);

console.log('preparation selfcheck OK');
