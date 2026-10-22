// Standalone check for nearbyObjects, roomKey and takePrepared — no test framework in this repo, so this is the one
// runnable check: `LLM_STUB=1 npx tsx src/dungeon/nearbyObjects.selfcheck.ts` from packages/api.
// Asserts: an object within radius is returned with its real position, one outside radius isn't,
// a followed object (Floating Disk) and an undiscovered object are both excluded even in range.
import { nearbyObjects, roomKey } from './index.ts';
import { takePrepared } from './runtime.ts';
import type { Dungeon } from 'shared';

const dungeon: Dungeon = {
  id: 'fixture', name: 'Fixture', width: 40, height: 40,
  cells: Array.from({ length: 40 }, () => new Array(40).fill(1)),
  rooms: [],
  entities: [
    { id: 'barrel-1', type: 'object', x: 10, y: 10, name: 'Barrel', discovered: true },
    { id: 'chest-1', type: 'object', x: 30, y: 30, name: 'Chest', discovered: true },
    { id: 'disk-1', type: 'object', x: 10, y: 11, name: 'Floating Disk', discovered: true, followsId: 'wizard' },
    { id: 'hidden-1', type: 'object', x: 10, y: 9, name: 'Hidden Cache', discovered: false },
  ],
};

const found = nearbyObjects(dungeon, 10, 12, 15); // radius 15ft = 3 cells

if (!found.some(o => o.id === 'barrel-1')) throw new Error('expected the in-range Barrel to be found');
if (found.some(o => o.id === 'chest-1')) throw new Error('the far-away Chest should not be in range');
if (found.some(o => o.id === 'disk-1')) throw new Error('a followed object should never be returned');
if (found.some(o => o.id === 'hidden-1')) throw new Error('an undiscovered object should never be returned');

const barrel = found.find(o => o.id === 'barrel-1')!;
if (barrel.gx !== 10 || barrel.gy !== 10) throw new Error(`expected the barrel's real position, got ${JSON.stringify(barrel)}`);

// roomKey: the room as a short explicit list — what it's made of, how open, everything discovered in it, counted.
const crypt = { id: 'crypt', name: 'The Crypt', x: 0, y: 0, width: 20, height: 20, material: 'rough_stone', dressing: ['cobwebs thick in the corners'] };
const roomed: Dungeon = { ...dungeon, rooms: [crypt], entities: [...dungeon.entities, { id: 'barrel-2', type: 'object', x: 12, y: 10, name: 'barrel', discovered: true }, { id: 'door-1', type: 'door', x: 19, y: 5, name: 'Door', discovered: true }] };
const key = roomKey(roomed, crypt);
if (key !== 'The Crypt: rough stone, enclosed; in it: barrel ×2, door; also: cobwebs thick in the corners') throw new Error(`roomKey: ${key}`);

// takePrepared: picking up a weapon the engine built (a boss's, on its body) hands that one over and empties it from the loot.
const built = { id: 'sapblade', type: 'weapon', name: "Hydra's Sapblade", description: '', quantity: 1, damage: '1d8', damageType: 'slashing', attackBonus: 1, range: 5, properties: [], isFinesse: false } as const;
const looted: Dungeon = { ...roomed, entities: [{ id: 'remains', type: 'loot', x: 5, y: 5, name: "the Hydra's remains", discovered: true, contents: ["Hydra's Sapblade (under the coils)"], prepared: [{ ...built }] }] };
const picked = [{ id: 'made-up', name: 'Hydras Sapblade', quantity: 1 }];
if (!takePrepared(looted, picked, crypt) || picked[0]!.id !== 'sapblade' || (picked[0] as { attackBonus?: number }).attackBonus !== 1) throw new Error(`takePrepared: ${JSON.stringify(picked)}`);
if (looted.entities[0]!.prepared!.length || looted.entities[0]!.contents!.length) throw new Error('takePrepared: the loot should be empty after');
if (takePrepared(looted, [{ id: 'x', name: 'Rope', quantity: 1 }], crypt)) throw new Error('takePrepared: nothing prepared matches rope');

console.log('nearbyObjects.selfcheck: all assertions passed');
