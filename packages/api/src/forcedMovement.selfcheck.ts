// resolveForcedMovement (shared/types/dungeon.ts): Thunderwave push, Lightning Lure pull, Shove.
//   npx tsx src/forcedMovement.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import { resolveForcedMovement } from 'shared';

const open = Array.from({ length: 10 }, () => new Array(10).fill(1));
const move = (from: [number, number], origin: [number, number], ft: number, mode: 'push' | 'pull', occupied: string[] = [], cells = open) =>
  resolveForcedMovement(cells, new Set(occupied), from[0], from[1], origin[0], origin[1], ft, mode);

// Push straight away.
assert.deepStrictEqual(move([4, 2], [2, 2], 10, 'push'), { gx: 6, gy: 2 });
// Pull straight in, stopping next to the caster (their cell is occupied).
assert.deepStrictEqual(move([5, 2], [2, 2], 10, 'pull', ['2,2']), { gx: 3, gy: 2 });
// Lightning Lure: 10ft pull from 15ft away lands 5ft off — damage gate (within 5ft) is met.
assert.deepStrictEqual(move([5, 2], [2, 2], 10, 'pull', ['2,2']), { gx: 3, gy: 2 });
// Off-axis pull must not slide past the caster's row (3 across, 1 down).
assert.deepStrictEqual(move([5, 3], [2, 2], 10, 'pull', ['2,2']), { gx: 3, gy: 2 });
// A pull stops short of a wall or another creature.
assert.deepStrictEqual(move([5, 2], [2, 2], 10, 'pull', ['2,2', '4,2']), { gx: 5, gy: 2 });
// Pulling something already on top of the origin does nothing.
assert.deepStrictEqual(move([2, 2], [2, 2], 10, 'pull'), { gx: 2, gy: 2 });
// A Large creature (2x2 at 4-5 x 2-3) shoved from below its middle goes straight up, not off sideways from its corner.
assert.deepStrictEqual(resolveForcedMovement(open, new Set(), 4, 2, 5, 5, 5, 'push', undefined, 2), { gx: 4, gy: 1 });
// Its whole square has to fit: a wall in the second column it would move into stops it where the first alone would not.
const ledge = open.map((row, y) => row.map((c, x) => (x === 7 && y === 3 ? 0 : c)));
assert.deepStrictEqual(resolveForcedMovement(ledge, new Set(), 4, 2, 2, 2, 10, 'push', undefined, 2), { gx: 5, gy: 2 }, 'it moves one cell, then its lower half meets the wall');
console.log('forcedMovement.selfcheck: all assertions passed');
