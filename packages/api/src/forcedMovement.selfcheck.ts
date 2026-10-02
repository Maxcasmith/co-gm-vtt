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
console.log('forcedMovement.selfcheck: all assertions passed');
