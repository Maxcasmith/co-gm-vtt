// Standalone check for exitRoute.ts — `tsx src/dungeon/exitRoute.selfcheck.ts` from packages/api.
// One floor: Gate (entrance) | Hall | Cell in a row, a door between Hall and Cell. A second floor off on its own,
// reached only by stairs from the Hall.
import assert from 'node:assert/strict';
import type { Dungeon, DungeonEntity } from 'shared';
import { exitBlocker } from './exitRoute.ts';

function fixture(extra: DungeonEntity[] = []): Dungeon {
  const cells = Array.from({ length: 10 }, () => new Array(20).fill(0));
  for (let x = 0; x < 9; x++) for (let y = 0; y < 3; y++) cells[y]![x] = 1;   // Gate 0-2, Hall 3-5, Cell 6-8 (door at x 6)
  for (let x = 12; x < 15; x++) for (let y = 6; y < 9; y++) cells[y]![x] = 1; // Upper floor, cut off
  return {
    id: 'd', name: 'Keep', width: 20, height: 10, cells,
    rooms: [
      { id: 'gate', name: 'Gate', x: 0, y: 0, width: 3, height: 3, role: 'entrance' },
      { id: 'hall', name: 'Hall', x: 3, y: 0, width: 3, height: 3 },
      { id: 'cell', name: 'Cell', x: 7, y: 0, width: 2, height: 3 },
      { id: 'upper', name: 'Upper', x: 12, y: 6, width: 3, height: 3, floor: 1 },
    ],
    entities: [
      { id: 'door', type: 'door', name: 'Cell door', x: 6, y: 0, width: 1, height: 3, discovered: true, doorState: 'closed' },
      { id: 's1', type: 'stairs', name: 'Stairs', x: 4, y: 2, discovered: true, linkTo: 's2' },
      { id: 's2', type: 'stairs', name: 'Stairs', x: 13, y: 7, discovered: true, linkTo: 's1' },
      ...extra,
    ],
  } as Dungeon;
}
const hound = (over: Partial<DungeonEntity> = {}): DungeonEntity => ({ id: 'hound', type: 'creature', name: 'Grave Hound', x: 4, y: 1, discovered: true, statBlock: { name: 'Grave Hound' }, ...over } as DungeonEntity);

// Clear, through a shut but unlocked door.
assert.equal(exitBlocker(fixture(), { gx: 8, gy: 1 }), null);
// Clear from upstairs, by the stairs.
assert.equal(exitBlocker(fixture(), { gx: 14, gy: 8 }), null);

// Sealed and locked doors block.
const sealed = fixture(); sealed.entities[0]!.doorState = 'sealed';
assert.equal(exitBlocker(sealed, { gx: 8, gy: 1 }), 'the Cell door is sealed shut');
const locked = fixture(); locked.entities[0]!.doorState = 'locked';
assert.equal(exitBlocker(locked, { gx: 8, gy: 1 }), 'the Cell door is locked');

// A hostile in a room on the route blocks — from upstairs too; standing in its room does.
assert.equal(exitBlocker(fixture([hound()]), { gx: 8, gy: 1 }), 'Grave Hound holds the Hall');
assert.equal(exitBlocker(fixture([hound()]), { gx: 14, gy: 8 }), 'Grave Hound holds the Hall');
assert.equal(exitBlocker(fixture([hound()]), { gx: 3, gy: 1 }), 'Grave Hound holds the Hall');
// Both on the way: both named.
assert.equal(exitBlocker(Object.assign(sealed, { entities: [...sealed.entities, hound()] }), { gx: 8, gy: 1 }), 'the Cell door is sealed shut; Grave Hound holds the Hall');

// Not blocking: undiscovered, dead, on the party's side, surrendered, still talking (below 20), or off the route.
assert.equal(exitBlocker(fixture([hound({ discovered: false })]), { gx: 8, gy: 1 }), null);
assert.equal(exitBlocker(Object.assign(fixture([hound()]), { facts: [{ kind: 'creature_dead', entityId: 'hound', at: 0 }] }), { gx: 8, gy: 1 }), null);
assert.equal(exitBlocker(fixture([hound({ surrendered: true })]), { gx: 8, gy: 1 }), null);
assert.equal(exitBlocker(fixture([hound({ hostility: 10 })]), { gx: 8, gy: 1 }), null);
assert.equal(exitBlocker(fixture([hound({ x: 13, y: 7 })]), { gx: 8, gy: 1 }), null, 'upstairs is off the route');

// No entrance on record: never blocks.
const noEntrance = fixture([hound()]); delete noEntrance.rooms[0]!.role;
assert.equal(exitBlocker(noEntrance, { gx: 8, gy: 1 }), null);

// A way out opened in play (EXIT): the entrance sealed off behind a hound, the cell's own way out is clear.
const opened = fixture([hound()]); opened.rooms[2]!.wayOut = true;
assert.equal(exitBlocker(opened, { gx: 8, gy: 1 }), null, 'out through the opened way');
assert.match(exitBlocker(fixture([hound()]), { gx: 8, gy: 1 }) ?? '', /Grave Hound/, 'without it the hound still holds the way');

console.log('exitRoute selfcheck ok');
