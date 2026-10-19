// Run: npx tsx src/dungeon/fightRoom.selfcheck.ts
// A room the party fought their way into is taken once, by the aftermath, and only when every fighter stands in it.
import assert from 'node:assert/strict';
import type { Dungeon } from 'shared';
import { takeFightRoom } from './runtime.ts';

const dungeon = {
  id: 'cb', name: 'Castle Black', entities: [], cells: [],
  rooms: [
    { id: 'hall', name: 'Great Hall', x: 0, y: 0, width: 5, height: 5, description: 'A long table set for a feast.', pending: ['frost on the hearth'] },
    { id: 'yard', name: 'Courtyard', x: 5, y: 0, width: 5, height: 5, description: 'A well under a dead tree.', visited: true },
  ],
  positions: { Vance: { gx: 1, gy: 1 }, Cress: { gx: 2, gy: 2 }, Ginny: { gx: 6, gy: 1 } },
} as unknown as Dungeon;

assert.equal(takeFightRoom('fr', dungeon, ['Vance', 'Ginny']), undefined, 'fighters in two rooms: each hears their own after');
const held = takeFightRoom('fr', dungeon, ['Vance', 'Cress']);
assert.equal(held?.room.id, 'hall');
assert.deepEqual(held?.items, ['frost on the hearth']);
assert.equal(held?.firstEntry, true);
assert.equal(dungeon.rooms[0]!.visited, true);
assert.equal(takeFightRoom('fr', dungeon, ['Vance', 'Cress']), undefined, 'told once — fight_over has nothing left');
console.log('fightRoom selfcheck: ok');
