import { randomUUID } from 'crypto';
import type { Dungeon, DungeonEntity } from 'shared';
import { generateEncounterDungeon } from '../dungeon/index.ts';
import { getTextStore } from '../storage/index.ts';

const ARENA_KEY = 'test-arena.json';
// Existing art only — the gothic-horror stone floor and the modern/horror prop sprites already on disk.
const TILESET = 'gothic-horror-d42fd63791';
const PROP_DIR = '/api/props/modern/horror';

// [prop, dx, dy] as fractions of the room, so the layout follows whatever size the room came out.
// Piers flank the middle as cover; crates/sandbags/benches scatter the two halves. The party spawns
// right of centre and enemies left of it (placer.ts), so the centre column stays clear.
const LAYOUT: [string, number, number][] = [
  ['brick-pier', 0.35, 0.25], ['brick-pier', 0.35, 0.75], ['brick-pier', 0.65, 0.25], ['brick-pier', 0.65, 0.75],
  ['wooden-crate', 0.2, 0.5], ['wooden-crate', 0.8, 0.5], ['sandbag-line', 0.5, 0.15], ['sandbag-line', 0.5, 0.85],
  ['wooden-bench', 0.15, 0.2], ['wooden-bench', 0.85, 0.8], ['stone-plinth', 0.5, 0.5],
];

function prop(name: string, x: number, y: number): DungeonEntity {
  return { id: randomUUID(), type: 'object', x, y, name, discovered: true, spriteSrc: `${PROP_DIR}/${name}/sprite_01.png`, width: 1, height: 1 };
}

function buildArena(): Dungeon {
  const arena = generateEncounterDungeon();
  const room = arena.rooms[0]!;
  room.material = 'stone';
  arena.name = 'Test Arena';
  arena.arena = true;
  arena.tilesetSlug = TILESET;
  arena.entities = LAYOUT.map(([name, fx, fy]) =>
    prop(name, room.x + Math.round((room.width - 1) * fx), room.y + Math.round((room.height - 1) * fy)));
  return arena;
}

/** The standard test arena, built once and saved (storage/test-arena.json), then reused as-is. */
export async function readTestArena(): Promise<Dungeon> {
  const raw = await getTextStore().get(ARENA_KEY);
  if (raw) return JSON.parse(raw) as Dungeon;
  const arena = buildArena();
  await getTextStore().put(ARENA_KEY, JSON.stringify(arena, null, 2));
  return arena;
}
