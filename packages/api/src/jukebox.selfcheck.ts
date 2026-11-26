// Run with `tsx src/jukebox.selfcheck.ts` from packages/api. A game's playlist over the global defaults.
import assert from 'node:assert/strict';
import { mergePlaylists } from './jukebox.ts';

const a = { id: 'a', name: 'A', file: 'a.mp3' };
const b = { id: 'b', name: 'B', file: 'b.mp3' };
const own = { id: 'g', name: 'G', file: 'g.mp3', game: true as const };

// No copy: the global category shows through.
assert.deepEqual(mergePlaylists({ battle: [a, b] }, {}).battle, [a, b]);
// A copied category replaces the global one, even emptied.
assert.deepEqual(mergePlaylists({ battle: [a, b] }, { battle: [] }).battle, []);
assert.deepEqual(mergePlaylists({ battle: [a, b] }, { battle: [b, own] }).battle, [b, own]);
// A global song the admin deleted drops out of every copy; the game's own upload stays.
assert.deepEqual(mergePlaylists({ town: [a] }, { battle: [b, own] }).battle, [own]);
// Untouched categories stay global.
assert.deepEqual(mergePlaylists({ town: [a] }, { battle: [own] }).town, [a]);

console.log('jukebox.selfcheck: ok');
