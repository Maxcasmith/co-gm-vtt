// Pure check for the combat chat classifier's answer mapping — `tsx src/session-processor/combatClassifier.selfcheck.ts`
// from packages/api. Ids outside the fight, a part the target doesn't have, "other" beside a command, a feature aimed at
// the wrong side: each is held to the fight before anything spends.
import assert from 'node:assert';
import { FAVORED_ENEMY_FEATURE } from 'shared';
import { combatClassifierSchema, fromCombatClassifier, type CombatCommand, type CombatScene } from './combatClassifier.ts';

const scene: CombatScene = {
  speaker: 'Fixture Tamsin', weapon: 'Shortsword',
  enemies: [{ id: 'wolf-1', name: 'Grey Wolf', parts: ['head', 'left foreleg'] }],
  allies: [{ id: 'rook', name: 'Fixture Rook' }],
  spells: ['Bless', 'Fire Bolt'],
  items: { poh: 'Potion of Healing' },
  features: { secondWind: 'Second Wind', layOnHands: 'Lay on Hands', [FAVORED_ENEMY_FEATURE]: "Favored Enemy (Hunter's Mark)" },
};
const map = (...commands: Record<string, string>[]) => fromCombatClassifier(scene, { commands: commands as CombatCommand[] });

assert.deepStrictEqual(map({ cmd: 'strike', target: 'wolf-1', part: 'head' }), [{ cmd: 'strike', target: 'wolf-1', part: 'head' }]);
assert.deepStrictEqual(map({ cmd: 'strike', target: 'wolf-1', part: 'tail' }), [{ cmd: 'strike', target: 'wolf-1', part: 'body' }], 'a part it lacks is the body');
assert.deepStrictEqual(map({ cmd: 'strike', target: 'goblin-9', part: 'body' }), [{ cmd: 'other' }], 'an enemy not in the fight');
assert.deepStrictEqual(map({ cmd: 'cast', spell: 'Bless', on: 'rook', part: 'body' }), [{ cmd: 'cast', spell: 'Bless', on: 'rook', part: 'body' }]);
assert.deepStrictEqual(map({ cmd: 'cast', spell: 'Fireball', on: 'area', part: 'body' }), [{ cmd: 'other' }], 'a spell they lack');
assert.deepStrictEqual(map({ cmd: 'use', item: 'poh', on: 'rook' }, { cmd: 'strike', target: 'wolf-1', part: 'body' }).map(c => c.cmd), ['use', 'strike'], 'two in order');
assert.deepStrictEqual(map({ cmd: 'use', item: 'poh', on: 'wolf-1' }), [{ cmd: 'other' }], 'an item is never given to an enemy');
assert.deepStrictEqual(map({ cmd: 'strike', target: 'wolf-1', part: 'body' }, { cmd: 'other' }), [{ cmd: 'other' }], '"other" is always alone');
assert.deepStrictEqual(map({ cmd: 'feature', key: 'secondWind', on: 'rook' }), [{ cmd: 'feature', key: 'secondWind', on: 'self' }], "a self feature is the user's own");
assert.deepStrictEqual(map({ cmd: 'feature', key: 'layOnHands', on: 'wolf-1' }), [{ cmd: 'other' }], 'an ally feature never on an enemy');
assert.deepStrictEqual(map({ cmd: 'feature', key: FAVORED_ENEMY_FEATURE, on: 'wolf-1' }), [{ cmd: 'feature', key: FAVORED_ENEMY_FEATURE, on: 'wolf-1' }]);
assert.deepStrictEqual(map(), [{ cmd: 'other' }], 'nothing is other');
// No spells, no slot for cast in the schema at all.
assert(!JSON.stringify(combatClassifierSchema({ ...scene, spells: [] })).includes('"cast"'));

console.log('combatClassifier selfcheck: OK — ids held to the fight, parts to the target, "other" alone, features to their side.');
