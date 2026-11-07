const assert = {
  equal(actual: unknown, expected: unknown) { if (actual !== expected) throw new Error(`${String(actual)} !== ${String(expected)}`); },
  deepEqual(actual: unknown, expected: unknown) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`); },
};
import type { Character } from '../types/character.ts';
import { applyRestChoices, restChoiceFeatures, restChoicesError } from './restChoices.ts';

const sp = (name: string, level: number, classes: string[], isRitual = false, castingTime = 'Action') => ({ name, level, classes, isRitual, castingTime });
const SPELLS = [
  sp('Fire Bolt', 0, ['Wizard']), sp('Light', 0, ['Wizard', 'Cleric']), sp('Mage Hand', 0, ['Wizard']), sp('Guidance', 0, ['Cleric']),
  sp('Magic Missile', 1, ['Wizard']), sp('Shield', 1, ['Wizard'], false, 'Reaction'), sp('Sleep', 1, ['Wizard']), sp('Mage Armor', 1, ['Wizard']),
  sp('Detect Magic', 1, ['Wizard', 'Cleric'], true), sp('Bless', 1, ['Cleric', 'Paladin']), sp('Cure Wounds', 1, ['Cleric', 'Paladin', 'Ranger']),
  sp('Hunter\'s Mark', 1, ['Ranger']), sp('Ensnaring Strike', 1, ['Ranger']), sp('Goodberry', 1, ['Ranger', 'Druid']),
];
const base = (extra: Partial<Character>): Character => ({
  id: 'c', campaignId: 'x', name: 'Hero', species: 'Elf', background: 'Sage', class: 'Wizard', level: 1,
  stats: { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 }, skillProficiencies: [], password: '', portraitPath: '', tokenPath: '', createdAt: '', ...extra,
});
const keys = (c: Character, r: 'short' | 'long') => restChoiceFeatures(c, r, SPELLS).map(f => f.key);

// Wizard 5: Long Rest = full re-prepare + one cantrip; Short Rest = Memorize Spell + Arcane Recovery (slots spent).
const wiz = base({
  level: 5, spells: ['Fire Bolt', 'Light', 'Magic Missile', 'Shield'], spellSources: { 'Fire Bolt': 'Wizard', Light: 'Wizard', 'Magic Missile': 'Wizard', Shield: 'Wizard' },
  spellbook: ['Magic Missile', 'Shield', 'Sleep', 'Mage Armor', 'Detect Magic'], spellSlotsUsed: [2, 1, 1],
});
assert.deepEqual(keys(wiz, 'long'), ['prepare:Wizard', 'cantrip:Wizard']);
assert.deepEqual(keys(wiz, 'short'), ['memorize', 'arcaneRecovery']);
const long = restChoiceFeatures(wiz, 'long', SPELLS);
assert.deepEqual(long[0]!.current.length, 9); // Wizard 5 prepares 9
assert.deepEqual(long[0]!.options, ['Sleep', 'Mage Armor', 'Detect Magic']);
assert.equal(restChoicesError(long, { 'prepare:Wizard': ['Sleep', 'Mage Armor', 'Detect Magic'] }), null); // unlimited
assert.equal(restChoicesError(long, { 'cantrip:Wizard': ['Fire Bolt', 'Mage Hand'] }), null);
assert.equal(restChoicesError(long, { 'cantrip:Wizard': ['Mage Hand'] }) !== null, true); // count must match
assert.equal(restChoicesError(long, { 'prepare:Wizard': ['Bless'] }) !== null, true); // not in the book
const patched = applyRestChoices(wiz, long, { 'cantrip:Wizard': ['Mage Hand', 'Light'], 'prepare:Wizard': ['Sleep', 'Shield'] }, SPELLS);
assert.deepEqual(patched.spells, ['Mage Hand', 'Light', 'Sleep', 'Shield']);
assert.equal(patched.spellSources?.['Magic Missile'], undefined);

const short = restChoiceFeatures(wiz, 'short', SPELLS);
assert.equal(restChoicesError(short, { memorize: ['Sleep', 'Mage Armor'] }) !== null, true); // one swap only
assert.equal(restChoicesError(short, { memorize: ['Sleep', 'Shield'] }), null);
assert.equal(restChoicesError(short, { arcaneRecovery: [0, 0, 1] }), null); // budget ceil(5/2)=3
assert.equal(restChoicesError(short, { arcaneRecovery: [2, 1] }) !== null, true); // 4 levels
const recovered = applyRestChoices(wiz, short, { arcaneRecovery: [1, 1] }, SPELLS);
assert.deepEqual(recovered.spellSlotsUsed, [1, 0, 1]);
assert.equal(restChoiceFeatures({ ...wiz, ...recovered }, 'short', SPELLS).some(f => f.key === 'arcaneRecovery'), false); // once per Long Rest
assert.deepEqual(applyRestChoices(wiz, short, {}, SPELLS).spells, wiz.spells); // Cancel keeps everything

// Hunter Ranger 3: one prepared-spell swap and Weapon Mastery (all kinds) on a Long Rest; Hunter's Prey on either.
const ranger = base({
  class: 'Ranger', level: 3, classes: [{ class: 'Ranger', level: 3, subclass: 'Hunter' }], spells: ['Hunter\'s Mark', 'Cure Wounds', 'Goodberry'],
  spellSources: { 'Hunter\'s Mark': 'Ranger', 'Cure Wounds': 'Ranger', Goodberry: 'Ranger' },
  featureChoices: { 'Hunter\'s Prey': ['Colossus Slayer'], 'Weapon Mastery': ['Longbow', 'Shortsword'] },
});
assert.deepEqual(keys(ranger, 'long'), ['prepare:Ranger', 'Weapon Mastery', 'Hunter\'s Prey']);
assert.deepEqual(keys(ranger, 'short'), ['Hunter\'s Prey']);
const rLong = restChoiceFeatures(ranger, 'long', SPELLS);
assert.equal(restChoicesError(rLong, { 'prepare:Ranger': ['Ensnaring Strike', 'Cure Wounds', 'Goodberry', null] }), null);
assert.equal(restChoicesError(rLong, { 'Hunter\'s Prey': ['Horde Breaker'], 'Weapon Mastery': ['Longsword', 'Dagger'] }), null);
assert.equal(restChoicesError(rLong, { 'Hunter\'s Prey': ['Cleave'] }) !== null, true);
assert.deepEqual(applyRestChoices(ranger, rLong, { 'Hunter\'s Prey': ['Horde Breaker'] }, SPELLS).featureChoices?.['Hunter\'s Prey'], ['Horde Breaker']);

// Fighter: one Weapon Mastery swap.
const fighter = base({ class: 'Fighter', level: 1, featureChoices: { 'Weapon Mastery': ['Longsword', 'Dagger', 'Shortbow'] } });
const fLong = restChoiceFeatures(fighter, 'long', SPELLS);
assert.equal(restChoicesError(fLong, { 'Weapon Mastery': ['Greatsword', 'Dagger', 'Shortbow'] }), null);
assert.equal(restChoicesError(fLong, { 'Weapon Mastery': ['Greatsword', 'Rapier', 'Shortbow'] }) !== null, true);

// Bard: nothing to change on a rest.
assert.deepEqual(keys(base({ class: 'Bard', spells: [] }), 'long'), []);

// Circle of the Land: the land's spells follow the pick.
const land = base({
  class: 'Druid', level: 3, classes: [{ class: 'Druid', level: 3, subclass: 'Circle of the Land' }], featureChoices: { Land: ['Arid'] },
  spells: ['Blur', 'Burning Hands', 'Fire Bolt'], spellSources: { Blur: 'Circle of the Land', 'Burning Hands': 'Circle of the Land', 'Fire Bolt': 'Circle of the Land' },
});
const lLong = restChoiceFeatures(land, 'long', SPELLS);
const landPatch = applyRestChoices(land, lLong, { Land: ['Polar'] }, SPELLS);
assert.deepEqual(landPatch.spells, ['Fog Cloud', 'Hold Person', 'Ray of Frost']);
assert.deepEqual(landPatch.featureChoices?.['Land'], ['Polar']);
console.log('restChoices selfcheck OK');
