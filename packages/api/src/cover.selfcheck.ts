// Cover geometry (shared/types/cover.ts), 2024 PHB: half / three-quarters / total, creatures cap at half.
//   npx tsx src/cover.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import { coverBetween, COVER_BONUS } from 'shared';

const walls = (...cells: [number, number][]) => { const s = new Set(cells.map(c => c.join(','))); return (x: number, y: number) => s.has(`${x},${y}`); };
const none = () => false;
const A = { gx: 0, gy: 5 };

assert.strictEqual(coverBetween(A, { gx: 6, gy: 5 }, none), 'none', 'open floor');
assert.strictEqual(coverBetween(A, { gx: 1, gy: 5 }, walls([3, 3])), 'none', 'adjacent targets have nothing between');
// A wall segment standing in the way: more of it = more cover.
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, walls([2, 5])), 'total', 'a wall dead centre in a corridor of one cell hides the target');
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, walls([2, 5], [2, 4], [2, 6])), 'total');
// A low wall that covers only the lower part of the target's line.
const lower = coverBetween(A, { gx: 4, gy: 6 }, walls([2, 5]));
assert.ok(['half', 'threeQuarters', 'none'].includes(lower), 'partial wall gives partial cover');
// Creatures give Half Cover at most, even straight on.
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, none, walls([2, 5])), 'half');
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, none, walls([2, 5], [3, 5])), 'half', 'two creatures in a row are still Half');
// Most protective wins: a wall beats a creature.
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, walls([2, 5]), walls([3, 5])), 'total');
// Obstacles beside the line, or behind the target, do nothing.
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, walls([2, 0], [5, 5], [3, 9])), 'none');
// Symmetric enough that who stands where doesn't flip cover wildly.
assert.strictEqual(coverBetween({ gx: 4, gy: 5 }, A, walls([2, 5])), 'total');
assert.deepStrictEqual([COVER_BONUS.none, COVER_BONUS.half, COVER_BONUS.threeQuarters], [0, 2, 5]);
// Props: a low one (a table) gives Half at most, a tall one (a statue) up to Three-Quarters, never Total.
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, none, none, none, walls([2, 5])), 'half', 'a low prop straight on is Half');
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, none, none, walls([2, 5])), 'threeQuarters', 'a tall prop straight on caps at Three-Quarters');
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, none, none, walls([2, 0])), 'none');
assert.strictEqual(coverBetween(A, { gx: 4, gy: 5 }, walls([2, 5]), none, walls([3, 5])), 'total', 'a wall still wins');
// What a prop hides, from its name when no height was authored.
import { propCoverHeight } from 'shared';
const h = (name: string, coverHeight?: 'flat' | 'low' | 'tall' | 'wall') => propCoverHeight({ name, ...(coverHeight ? { coverHeight } : {}) });
assert.strictEqual(h('Wool Rug'), 'flat');
assert.strictEqual(h('Pine Crate'), 'low');
assert.strictEqual(h('Marble Statue'), 'tall');
assert.strictEqual(h('Iron Portcullis'), 'wall');
assert.strictEqual(h('Mystery Thing'), 'low', 'unknown props default to waist-high');
assert.strictEqual(h('Wool Rug', 'tall'), 'tall', 'an authored height beats the name');
console.log('cover.selfcheck: all assertions passed');
