// Held creatures end to end: `tsx src/dungeon/spawns.selfcheck.ts` from packages/api. Covers
// manifest.ts's resolveHolds (the fact a creature waits for) and placer.ts's
// collectPendingSpawns/spawnPending (holding it off the map, then bringing it on).
import type { Dungeon, EnemyStatBlock, PendingSpawn } from 'shared';
import { namesIn, resolveHolds, type DungeonManifest, type ManifestRoom, type ManifestThread } from './manifest.ts';
import { collectPendingSpawns, placeEntities, spawnPending } from './placer.ts';

const stat = (name: string, extra: Partial<EnemyStatBlock> = {}): EnemyStatBlock => ({
  id: name, name, cr: 1, hp: 10, ac: 12, speed: 30, stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, attacks: [], size: 'Medium', ...extra,
});

const threads: ManifestThread[] = [
  { id: 'count', name: 'The Gatekeeper', premise: '', stakes: '', revealed: false, goals: [{ id: 'ended', description: 'The Gatekeeper is ended', task: 'End the Gatekeeper' }] },
];

const manifestRooms: ManifestRoom[] = [
  { name: 'Street', size: 'medium', role: 'entrance' },
  {
    name: 'Steps', size: 'medium', loot: [{ name: 'Altar', contents: ['an onyx pendant'] } as never], creatures: [
      // The boss rises when his anchor breaks (stage G's fact); the resident has no fact — only the Director brings him.
      { ...stat('Gatekeeper', { isBoss: true }), appears: 'when his anchor breaks' },
      { ...stat('Resident'), appears: 'when the radio is answered' },
      { ...stat('Walker'), appears: 'when something that isn\'t here happens' },
      { ...stat('Sleeper') },
    ],
  },
];
const names = namesIn(manifestRooms, ['ended']);
const arrivals = { Gatekeeper: { fact: 'item_gone', item: 'onyx pendant' }, Resident: null, Walker: { fact: 'creature_dead', name: 'Nobody' } };

const resolved = resolveHolds(manifestRooms, arrivals, names);
const held = (name: string) => resolved[1]!.creatures!.find(c => c.name === name);
if (JSON.stringify(held('Gatekeeper')?.when) !== JSON.stringify({ fact: 'item_gone', item: 'onyx pendant' })) throw new Error('a creature the story brings in waits on its fact');
if (!held('Resident')?.appears || held('Resident')?.when) throw new Error('with no fact, it still waits — for the Director');
if (!held('Walker')?.appears || held('Walker')?.when) throw new Error('a fact naming nothing placed is dropped; the creature still waits');
if (held('Sleeper')?.appears) throw new Error('no hold, no hold');

const rooms = [
  { id: 'street', name: 'Street', x: 0, y: 0, width: 4, height: 4, role: 'entrance' as const },
  { id: 'steps', name: 'Steps', x: 5, y: 0, width: 4, height: 4 },
];
const cells = Array.from({ length: 4 }, () => new Array(10).fill(1));
const manifest: DungeonManifest = { rooms: resolved, structureType: 'building', theme: 'modern', threads, illumination: 1, materials: [] };

const placed = placeEntities(rooms, manifest, cells);
const placedNames = placed.filter(e => e.type === 'creature').map(e => e.name).sort();
if (placedNames.join() !== 'Sleeper') throw new Error(`only creatures with no hold are placed, got ${placedNames}`);

// What each waits on, by the ids it resolves to (dungeon/index.ts does this once everything is placed).
const pendingSpawns: PendingSpawn[] = collectPendingSpawns(rooms, manifest).map(({ whenFact, ...p }) => ({ ...p, ...(whenFact?.item ? { when: { fact: 'item_gone' as const, item: whenFact.item } } : {}) }));
if (pendingSpawns.length !== 3 || pendingSpawns.some(p => p.roomId !== 'steps')) throw new Error('held creatures must be pending in their own room');

const dungeon: Dungeon = { id: 'd', name: 'D', width: 10, height: 4, cells, rooms, entities: placed, pendingSpawns };
if (spawnPending(dungeon, () => false).length !== 0) throw new Error('nothing come, nothing spawns');
const arrived = spawnPending(dungeon, () => true);
if (arrived.length !== 1 || arrived[0]!.name !== 'Gatekeeper') throw new Error('the boss must arrive when his fact comes — and only those with a fact');
const boss = arrived[0]!;
if (boss.x < 5 || boss.x >= 9) throw new Error('a spawn must land inside its room');
if (placed.some(e => e !== boss && e.x === boss.x && e.y === boss.y)) throw new Error('a spawn must not share a cell with another entity');
if (dungeon.pendingSpawns?.length !== 2) throw new Error('spawned creatures leave pendingSpawns; the rest stay');

console.log('spawns selfcheck passed');
