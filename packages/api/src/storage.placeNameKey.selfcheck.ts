// Runnable check for placeNameKey — `tsx src/storage.placeNameKey.selfcheck.ts` from packages/api.
// The Vesper Hollow fork (CLAUDE-README.md "Location entities can fork"): all three names the DM
// used for one inn must resolve to one key, and different places must stay apart.
import assert from 'node:assert';
import { placeNameKey } from './storage.ts';

const swan = placeNameKey('The Sooted Swan');
for (const name of ['Sooted Swan', 'The Sooted Swan, Spindle Row', 'the-sooted-swan', 'THE SOOTED SWAN']) {
  assert.strictEqual(placeNameKey(name), swan, name);
}
assert.strictEqual(placeNameKey("Widow's Glass"), placeNameKey('the-widow-s-glass'), 'matches a slug written from an apostrophe name');
assert.strictEqual(placeNameKey('Widow\u2019s Glass'), placeNameKey("Widow's Glass"), 'curly apostrophe too');
assert.notStrictEqual(placeNameKey('Spindle Row'), swan, 'different places stay apart');
assert.notStrictEqual(placeNameKey('Theatre Royal'), placeNameKey('Atre Royal'), 'only a whole leading "the" is dropped');

console.log('placeNameKey selfcheck passed');
