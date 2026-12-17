// Where a person dragged about is now found (docs/CO-GM.md, "NPC tokens"): their file's Found at, and both places'
// People here, follow them. On a scene that's the place of the room they stand in (DungeonRoom.place), else of the
// scene's first room; in a settlement's street, the settlement (townEdit.ts); in a building, its place (townResidents.ts).
import { findRoomAt, type Dungeon } from 'shared';
import { dungeonById, gmRoom, io } from '../state.ts';
import { readWorldMap, saveDungeon } from '../storage.ts';
import { campaignWriteQueue } from '../storageWorld.ts';
import { readLibraryArena, saveLibraryArena } from '../storageArenas.ts';
import { readWorld, saveWorld } from './worldEntities.ts';

/** A person's Found at as an edit changed it, for that edit's undo. */
export interface HomeMove { npc: string; was: string; now: string }

const exists = async (cid: string, place: string) => !!(await readWorld(cid, 'location', place));

/** Makes `place` ('' for none) the person's Found at. Null when it already was, or either is gone. */
export async function setHome(cid: string, npc: string, place: string): Promise<HomeMove | null> {
  const person = await readWorld(cid, 'npc', npc);
  if (!person || person.form.foundAt === place || (place && !(await exists(cid, place)))) return null;
  await saveWorld(cid, 'npc', { slug: npc, form: { ...person.form, foundAt: place } }, { placing: true });
  io.to(gmRoom(cid)).emit('gm:npcs:changed', {});
  return { npc, was: person.form.foundAt, now: place };
}

/** Undoes these moves; anyone found somewhere else since stays there. */
export async function undoHomes(cid: string, moves: HomeMove[]): Promise<void> {
  for (const { npc, was, now } of moves) {
    if ((await readWorld(cid, 'npc', npc))?.form.foundAt === now) await setHome(cid, npc, was);
  }
}

/** One change to a scene at a time in a game: each reads the map, then writes it whole. */
export const sceneTurn = (cid: string, job: () => Promise<void>): Promise<void> => campaignWriteQueue(cid, 'arena-edits')(job);

const saveScene = (cid: string, map: Dungeon) => (dungeonById(cid, map.id) === map ? saveDungeon(cid, map) : saveLibraryArena(cid, map));

/** The place of the scene's cell: its room's, else the first room's, else the one it's linked to on the world map. A
 * scene with none gets one of its own, by its name, on no map until the GM pins it. */
async function placeAt(cid: string, map: Dungeon, x: number, y: number): Promise<string> {
  const main = map.rooms[0];
  for (const p of [findRoomAt(map.rooms, x, y)?.place, main?.place]) if (p && await exists(cid, p)) return p;
  const linked = Object.entries((await readWorldMap(cid))?.locations ?? {}).find(([, l]) => l.scene === map.id)?.[0];
  if (linked && await exists(cid, linked)) return linked;
  const made = await saveWorld(cid, 'location', { form: { name: map.name, description: '', kind: '', in: '', people: [], dmNotes: '' } });
  if (main) { main.place = made; await saveScene(cid, map); }
  return made;
}

/** These people were put down or moved on the scene: each is found where they stand now. */
export async function homeOnScene(cid: string, map: Dungeon, people: ReadonlySet<string>): Promise<HomeMove[]> {
  const moves: HomeMove[] = [];
  for (const e of map.entities.filter(x => x.type === 'npc' && people.has(x.npc ?? ''))) {
    const move = await setHome(cid, e.npc!, await placeAt(cid, map, e.x, e.y));
    if (move) moves.push(move);
  }
  return moves;
}

/** The GM linked the scene to a place: that's its first room's from now on. */
export const linkRoom = (cid: string, sceneId: string, place: string): Promise<void> => sceneTurn(cid, async () => {
  const map = dungeonById(cid, sceneId) ?? await readLibraryArena(cid, sceneId);
  if (!map?.rooms[0]) return;
  map.rooms[0].place = place;
  await saveScene(cid, map);
});

/** A renamed scene renames the place made for it: one still under the scene's old name and on no map. */
export async function renamePlace(cid: string, map: Dungeon, from: string): Promise<void> {
  const slug = map.rooms[0]?.place;
  const place = slug && map.name !== from ? await readWorld(cid, 'location', slug) : null;
  if (!place || place.form.name !== from || (await readWorldMap(cid))?.locations[place.slug]) return;
  await saveWorld(cid, 'location', { slug: place.slug, form: { ...place.form, name: map.name } });
  io.to(gmRoom(cid)).emit('gm:npcs:changed', {});
}
