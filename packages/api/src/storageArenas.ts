// The GM's arena library (gm-arenas/<id>.json) and upload folder (uploads/<file>), in the game's own data
// (docs/CO-GM.md, chunk 2b). Not arenas/: that folder is the full-AI location arenas, keyed by place.
import path from 'path';
import type { Dungeon } from 'shared';
import { campaignDir, writeCampaignFile } from './storage.ts';
import { readCampaignFile } from './storageWorld.ts';
import { getMediaStore, getTextStore } from './storage/index.ts';

/** Where the table loads a GM upload (served by coGm/arenaRoutes.ts). */
export const uploadUrl = (cid: string, file: string) => `/api/campaigns/${cid}/gm/uploads/${file}`;

const LIBRARY = 'gm-arenas';
const UPLOADS = 'uploads';

/** Ids and file names are one path segment of letters, digits, dot, dash and underscore — nothing that leaves the folder. */
const SAFE = /^[\w-]+(\.[\w-]+)*$/;
export const safe = (name: string): boolean => SAFE.test(name) && name.length <= 100;
function assertSafe(name: string): void {
  if (!safe(name)) throw new Error(`Not a safe file name: ${name}`);
}

export interface LibraryArenaSummary { id: string; name: string; width: number; height: number }

/** Saves the arena's layout: what a fight left on it (creatures, where everyone stood) stays out. */
export async function saveLibraryArena(slug: string, arena: Dungeon): Promise<void> {
  assertSafe(arena.id);
  const layout: Dungeon = { ...arena, entities: arena.entities.filter(e => e.type !== 'creature'), positions: {} };
  delete layout.occupants;
  await writeCampaignFile(slug, `${LIBRARY}/${arena.id}.json`, JSON.stringify(layout, null, 2));
}

export async function readLibraryArena(slug: string, id: string): Promise<Dungeon | null> {
  if (!safe(id)) return null;
  const raw = await readCampaignFile(slug, `${LIBRARY}/${id}.json`);
  return raw === null ? null : JSON.parse(raw) as Dungeon;
}

/** Every saved arena, by name. */
export async function listLibraryArenas(slug: string): Promise<LibraryArenaSummary[]> {
  const names = (await getTextStore().list(path.join(campaignDir(slug), LIBRARY)).catch(() => [] as string[])).filter(n => n.endsWith('.json'));
  const arenas = await Promise.all(names.map(n => readLibraryArena(slug, n.slice(0, -'.json'.length))));
  return arenas.filter((a): a is Dungeon => !!a)
    .map(a => ({ id: a.id, name: a.name, width: a.width, height: a.height }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function deleteLibraryArena(slug: string, id: string): Promise<void> {
  assertSafe(id);
  await getTextStore().delete(path.join(campaignDir(slug), LIBRARY, `${id}.json`));
}

export async function writeUpload(slug: string, file: string, data: Buffer): Promise<void> {
  assertSafe(file);
  await getMediaStore().put(path.join(campaignDir(slug), UPLOADS, file), data);
}

export async function readUpload(slug: string, file: string): Promise<Buffer | null> {
  if (!safe(file)) return null;
  return getMediaStore().get(path.join(campaignDir(slug), UPLOADS, file));
}

export async function listUploads(slug: string): Promise<string[]> {
  return (await getMediaStore().list(path.join(campaignDir(slug), UPLOADS)).catch(() => [] as string[])).sort();
}
