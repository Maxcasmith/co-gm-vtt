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
// What a prop gives, from its name when no tier was authored; an old height word converts; an authored tier wins.
import { propCover, propBlocksMovement, propBlocksSight } from 'shared';
const h = (name: string, cover?: 'none' | 'half' | 'threeQuarters' | 'total', coverHeight?: 'flat' | 'low' | 'tall' | 'wall') =>
  propCover({ name, ...(cover ? { cover } : {}), ...(coverHeight ? { coverHeight } : {}) });
assert.strictEqual(h('Wool Rug'), 'none');
assert.strictEqual(h('Pine Crate'), 'half');
assert.strictEqual(h('Lamp Post'), 'half', 'a lamp post: walk round it, see round it');
assert.strictEqual(h('Marble Statue'), 'threeQuarters');
assert.strictEqual(h('Iron Portcullis'), 'threeQuarters');
assert.strictEqual(h('Shipping Container'), 'total');
assert.strictEqual(h('Mystery Thing'), 'half', 'unknown props default to waist-high');
assert.strictEqual(h('Wool Rug', 'total'), 'total', 'an authored tier beats the name');
assert.deepStrictEqual(['flat', 'low', 'tall', 'wall'].map(w => h('Mystery Thing', undefined, w as 'flat')), ['none', 'half', 'threeQuarters', 'threeQuarters'], 'pre-tier height words convert');
// Walk and sight follow the tier: half is walkable and see-through, three-quarters blocks movement only, total blocks both.
const tiers = (['none', 'half', 'threeQuarters', 'total'] as const).map(cover => [propBlocksMovement({ name: 'x', cover }), propBlocksSight({ name: 'x', cover })]);
assert.deepStrictEqual(tiers, [[false, false], [false, false], [true, false], [true, true]]);
// On a live map: a container straight between two creatures is Total, a table Half, a statue Three-Quarters.
import { coverOnMap } from 'shared';
const arena = (name: string) => coverOnMap({ cells: Array.from({ length: 11 }, () => Array(11).fill(1)), entities: [{ id: 'p', type: 'object', name, x: 2, y: 5, width: 1, height: 1, discovered: true } as never] }, A, { gx: 4, gy: 5 }, []);
assert.deepStrictEqual(['Shipping Container', 'Oak Table', 'Marble Statue'].map(arena), ['total', 'half', 'threeQuarters']);
// Sight and movement: a container blocks both, a statue blocks movement only, a table neither (closedDoorCells + findPath).
import { closedDoorCells, hasLineOfSight, findPath } from 'shared';
const floor = Array.from({ length: 7 }, () => Array(7).fill(1));
const probe = (name: string) => {
  const d = { cells: floor, entities: [{ id: 'p', type: 'object', name, x: 3, y: 3, width: 1, height: 1, discovered: true }] } as never;
  const sight = closedDoorCells(d), move = closedDoorCells(d, { forMovement: true });
  return [hasLineOfSight(floor, 0, 3, 6, 3, sight), !!findPath(floor, 0, 3, 3, 3, undefined, move)];
};
assert.deepStrictEqual(['Shipping Container', 'Marble Statue', 'Oak Table'].map(probe), [[false, false], [true, false], [true, true]], 'container: no sight, no walk; statue: sight, no walk; table: both');
