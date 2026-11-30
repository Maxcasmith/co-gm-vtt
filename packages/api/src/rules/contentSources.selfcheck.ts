// Content sources (shared/rules/contentSources.ts): what each source holds and what pickers offer with it on or off.
//   npx tsx src/rules/contentSources.selfcheck.ts   (packages/api)
import assert from 'node:assert';
import type { Character } from 'shared';
import { ALL_SOURCES, enabledSourceSet, levelUpSections, playable, spellEnabled, spellSourceId, subclassesFor } from 'shared';
import { ALL_SPELLS, findSpell } from '../routes/spells.ts';

const srd = enabledSourceSet([]);
// The SRD is always on, whatever the config holds; unknown ids are dropped.
assert.deepStrictEqual([...enabledSourceSet(undefined)], ['srd']);
assert.deepStrictEqual([...enabledSourceSet(['xge', 'nonsense', 'srd'])].sort(), ['srd', 'xge']);

// SRD alone: no Artificer, no Aasimar, no Gem dragonborn, the four SRD backgrounds, SRD feats and styles only, no homebrew.
const p = playable(srd);
assert.ok(!p.classes.includes('Artificer') && p.classes.includes('Wizard'));
assert.ok(!p.species.includes('Aasimar') && p.species.includes('Elf'));
assert.ok(!(p.subspecies['Dragonborn'] ?? []).includes('Gem'));
assert.deepStrictEqual([...p.backgrounds].sort(), ['Acolyte', 'Criminal', 'Sage', 'Soldier']);
assert.ok(p.feats.every(f => f.source === 'srd') && p.fightingStyles.every(f => f.source === 'srd'));
assert.ok(!p.fightingStyles.some(f => f.name === 'Dueling'), 'Dueling is PHB beyond the SRD');
assert.deepStrictEqual([p.homebrewBackgrounds, p.homebrewOriginFeats], [[], []]);
// Each source switches on its own content.
assert.ok(playable(enabledSourceSet(['efa'])).classes.includes('Artificer'));
assert.ok(playable(enabledSourceSet(['phb24'])).species.includes('Aasimar'));
assert.ok(playable(enabledSourceSet(['phb24'])).fightingStyles.some(f => f.name === 'Dueling'));
assert.ok(playable(enabledSourceSet(['homebrew'])).homebrewBackgrounds.length > 0);
assert.ok(subclassesFor('Fighter', srd).length > 0, 'SRD subclasses stay');

// Spells: the 339 SRD first, then the book.
assert.strictEqual(ALL_SPELLS.filter(s => spellSourceId(s) === 'srd').length, 339);
assert.strictEqual(spellSourceId(findSpell('Fireball')!), 'srd');
assert.strictEqual(spellSourceId(findSpell('Toll the Dead')!), 'phb24', 'the 2024 PHB reprinted it — beyond the SRD');
assert.strictEqual(spellSourceId(findSpell('Absorb Elements')!), 'xge');
assert.strictEqual(spellSourceId(findSpell('Booming Blade')!), 'tce');
assert.ok(!spellEnabled(findSpell('Absorb Elements')!, srd) && spellEnabled(findSpell('Absorb Elements')!, enabledSourceSet(['xge'])));
const ai = ALL_SPELLS.filter(s => s.source === 'AI');
assert.strictEqual(ai.length, 6);
assert.deepStrictEqual(ALL_SPELLS.filter(s => spellSourceId(s) === 'ai'), ai);
const acquisitionsEnabled = enabledSourceSet(['ai']);
const homebrewEnabled = enabledSourceSet(['homebrew']);
assert.ok(ai.every(s => spellEnabled(s, acquisitionsEnabled) && !spellEnabled(s, homebrewEnabled)));

// Level-up spell picks follow the sources: a Wizard 1→2 isn't offered XGE spells with only the SRD on.
const wiz = {
  id: 'w', campaignId: 'x', name: 'W', species: 'Human', background: 'Sage', class: 'Wizard', level: 1, classes: [{ class: 'Wizard', level: 1 }],
  stats: { str: 8, dex: 14, con: 12, int: 16, wis: 12, cha: 10 }, skillProficiencies: ['Arcana'], spells: [], password: '', portraitPath: '', tokenPath: '', createdAt: '',
} as unknown as Character;
const offered = (enabledSources: ReadonlySet<never> | typeof srd) => levelUpSections({ character: wiz, classes: wiz.classes!, className: 'Wizard', allSpells: ALL_SPELLS, enabledSources }, {})
  .flatMap(s => s.options.map(o => o.name));
const srdOffered = offered(srd), allOffered = offered(ALL_SOURCES);
assert.ok(srdOffered.includes('Magic Missile'), 'SRD spells offered');
assert.ok(allOffered.includes('Absorb Elements') && !srdOffered.includes('Absorb Elements'), 'XGE Absorb Elements only when XGE is on');
assert.ok(srdOffered.includes('Ice Knife'), 'Ice Knife is SRD 5.2.1');
assert.ok(!srdOffered.includes('Witch Bolt') && offered(enabledSourceSet(['phb24'])).includes('Witch Bolt'), 'PHB-beyond-SRD Witch Bolt only with the PHB on');

console.log('contentSources.selfcheck: all assertions passed');
