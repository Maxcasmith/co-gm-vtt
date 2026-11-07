// Runnable check: `api/node_modules/.bin/tsx shared/src/rules/spellScrolls.selfcheck.ts` (from packages/).
const assert = {
  equal(actual: unknown, expected: unknown, msg = '') { if (actual !== expected) throw new Error(`${String(actual)} !== ${String(expected)} ${msg}`); },
  deepEqual(actual: unknown, expected: unknown) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`); },
};
import type { Item } from '../types/items.ts';
import type { Character } from '../types/character.ts';
import { learnBlocker, learnProject, study, scrollArcanaDc, scrollReadBlocker, scrollSpellName, scrollTier, spellScroll, stampScroll } from './spellScrolls.ts';

const sp = (name: string, level: number, classes: string[], castingTime = 'Action') => ({ name, level, classes, castingTime });
const SPELLS = [sp('Sleep', 1, ['Wizard', 'Bard']), sp('Fireball', 3, ['Wizard', 'Sorcerer']), sp('Bless', 1, ['Cleric']), sp('Fire Bolt', 0, ['Wizard']), sp('Healing Word', 1, ['Cleric'], 'Bonus Action')];
const lookup = (n: string) => SPELLS.find(s => s.name.toLowerCase() === n.toLowerCase());
const hero = (extra: Partial<Character>): Character => ({
  id: 'c', campaignId: 'x', name: 'Hero', species: 'Elf', background: 'Sage', class: 'Wizard', level: 5,
  stats: { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 }, skillProficiencies: [], password: '', portraitPath: '', tokenPath: '', createdAt: '', ...extra,
});

// Names
for (const n of ['Scroll of Sleep', 'Spell Scroll (Sleep)', 'Spell Scroll of Sleep', 'sleep scroll', 'Sleep Spell Scroll']) assert.equal(scrollSpellName({ name: n }, lookup), 'Sleep', n);
assert.equal(scrollSpellName({ name: 'Scroll of Ancient Secrets' }, lookup), undefined);
assert.equal(scrollSpellName({ name: 'Scrollcase' }, lookup), undefined);
assert.equal(scrollSpellName({ name: 'Old paper', scrollSpell: 'Bless' }, lookup), 'Bless');

// Stamp + make
const stamped: Item = stampScroll({ id: 'scroll-of-sleep', type: 'item', name: 'Scroll of Sleep', description: '', quantity: 2 } as Item, lookup);
assert.equal(stamped.scrollSpell, 'Sleep'); assert.equal(stamped.type, 'consumable'); assert.equal(stamped.quantity, 2); assert.equal(stamped.id, 'scroll-of-sleep');
assert.equal(stampScroll({ id: 'r', name: 'Rope', description: '', quantity: 1 } as Item, lookup).scrollSpell, undefined);
assert.equal(spellScroll(lookup('Healing Word')!).actionCost, 'bonusAction');
assert.equal(spellScroll(lookup('Fireball')!).cost, 200);
assert.deepEqual([0, 2, 3, 5, 7, 9].map(l => scrollTier(l).dc), [13, 13, 15, 17, 18, 19]);

// Reading
const fighter = hero({ class: 'Fighter' });
assert.equal(scrollReadBlocker(fighter, lookup('Sleep')!, false), "Sleep isn't on your class's spell list");
assert.equal(scrollReadBlocker(fighter, lookup('Sleep')!, true), null);
assert.equal(scrollReadBlocker(hero({ class: 'Rogue', level: 13 }), lookup('Bless')!, false), null, 'Use Magic Device');
assert.equal(scrollReadBlocker(hero({}), lookup('Bless')!, false), "Bless isn't on your class's spell list");
assert.equal(scrollArcanaDc(hero({ level: 1 }), lookup('Fireball')!), 13);
assert.equal(scrollArcanaDc(hero({}), lookup('Fireball')!), null);
assert.equal(scrollArcanaDc(fighter, lookup('Fire Bolt')!), null, 'cantrips never check');

// Learning
const kit = [{ id: 'calligraphers-supplies', name: "Calligrapher's Supplies", description: '', quantity: 1 }];
const wiz = hero({ inventory: kit, gold: 200, spellbook: [] });
const fb = lookup('Fireball')!;
assert.equal(learnBlocker(wiz, fb, false), null);
assert.equal(learnBlocker(wiz, fb, true), 'Not during a fight');
assert.equal(learnBlocker(fighter, fb, false), 'Only a Wizard can copy a scroll into a spellbook');
assert.equal(learnBlocker(wiz, lookup('Fire Bolt')!, false), "Cantrips can't be copied");
assert.equal(learnBlocker(wiz, lookup('Bless')!, false), "Bless isn't a Wizard spell");
assert.equal(learnBlocker({ ...wiz, level: 3 }, fb, false), "You can't prepare level 3 spells yet");
assert.equal(learnBlocker({ ...wiz, spellbook: ['Fireball'] }, fb, false), 'Fireball is already in your spellbook');
assert.equal(learnBlocker({ ...wiz, inventory: [] }, fb, false), "No Calligrapher's Supplies");
assert.equal(learnBlocker({ ...wiz, gold: 100 }, fb, false), 'Not enough gold — needs 150 gp');
assert.equal(learnBlocker({ ...wiz, projects: [{ id: 'p', kind: 'learn', label: '', spell: 'Fireball', hoursDone: 0, hoursNeeded: 6 }] }, fb, false), "You're already copying Fireball");

// Study: Fireball (level 3) is 6 hours — three Long Rests at 2 hours, a Short Rest gives at most 1.
let c: Pick<Character, 'projects' | 'spellbook'> = { projects: [learnProject('p', fb)], spellbook: ['Sleep'] };
assert.equal(c.projects![0]!.hoursNeeded, 6);
c = study(c, 'p', 5, 'short'); assert.equal(c.projects![0]!.hoursDone, 1);
c = study(c, 'p', 2, 'long'); c = study(c, 'p', 2, 'long');
assert.equal(c.projects![0]!.hoursDone, 5);
const done = study(c, 'p', 2, 'long');
assert.deepEqual([done.projects.length, done.spellbook, done.finished?.spell], [0, ['Sleep', 'Fireball'], 'Fireball']);
assert.equal(study(c, 'nope', 2, 'long').projects, c.projects);
console.log('spellScrolls selfcheck ok');
