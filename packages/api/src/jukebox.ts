import path from 'path';
import { randomUUID } from 'crypto';
import { MUSIC_CATEGORIES, type GamePlaylist, type MusicCategory, type Playlist, type Song } from 'shared';
import { getMediaStore, getTextStore } from '@/storage/index.ts';
import { campaignDir } from '@/storage.ts';

// The soundtrack's storage. Global: music.json lists each category's songs, their files under music/. A game copies a
// whole category the first time it edits it (campaigns/<slug>/jukebox.json) — from then on admin changes to that
// category don't reach it; songs it uploads itself live under campaigns/<slug>/music/.

/** As stored: `game` marks a file the game uploaded itself (its own to delete); otherwise it's a global file. */
interface StoredSong { id: string; name: string; file: string; game?: true }
type StoredPlaylist = Partial<Record<MusicCategory, StoredSong[]>>;

const GLOBAL_KEY = 'music.json';
const GLOBAL_DIR = 'music';
const gameKey = (slug: string) => path.join(campaignDir(slug), 'jukebox.json');
const gameDir = (slug: string) => path.join(campaignDir(slug), 'music');

export const MUSIC_EXTS = ['mp3', 'ogg', 'wav', 'm4a', 'webm'] as const;
/** The JSON body limit is 15mb (state.ts) and base64 adds a third — this keeps an upload under it. */
export const MAX_SONG_BYTES = 10 * 1024 * 1024;
/** A stored file name — the only shape the file routes serve, so a request can't walk out of the music folder. */
export const SONG_FILE = new RegExp(`^[\\w-]+\\.(${MUSIC_EXTS.join('|')})$`);

async function readJson(key: string): Promise<StoredPlaylist> {
  const raw = await getTextStore().get(key);
  return raw === null ? {} : (JSON.parse(raw) as StoredPlaylist);
}

// Two uploads at once would both read the list, then the second write drops the first's song — one queue for all writes.
// shortcut: in-process lock, fine for one API process; needs a real lock if the API ever scales out.
let queue: Promise<unknown> = Promise.resolve();
function update<T>(key: string, fn: (list: StoredPlaylist) => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const list = await readJson(key);
    const out = await fn(list);
    await getTextStore().put(key, JSON.stringify(list, null, 2));
    return out;
  });
  queue = run.catch(() => undefined);
  return run;
}

const toSong = (s: StoredSong, slug?: string): Song => ({
  id: s.id, name: s.name,
  url: s.game ? `/api/campaigns/${encodeURIComponent(slug ?? '')}/music/${s.file}` : `/api/music/file/${s.file}`,
});

const toPlaylist = (list: StoredPlaylist, slug?: string): Playlist =>
  Object.fromEntries(MUSIC_CATEGORIES.map(c => [c, (list[c] ?? []).map(s => toSong(s, slug))]));

/** A game's categories over the globals — dropping any global song the admin has since deleted. */
export function mergePlaylists(global: StoredPlaylist, game: StoredPlaylist): StoredPlaylist {
  const globalIds = new Set(Object.values(global).flat().map(s => s.id));
  return Object.fromEntries(MUSIC_CATEGORIES.map(c => [c, game[c] ? game[c].filter(s => s.game || globalIds.has(s.id)) : (global[c] ?? [])]));
}

export async function readGlobalPlaylist(): Promise<Playlist> {
  return toPlaylist(await readJson(GLOBAL_KEY));
}

export async function readGamePlaylist(slug: string): Promise<GamePlaylist> {
  const game = await readJson(gameKey(slug));
  return {
    playlist: toPlaylist(mergePlaylists(await readJson(GLOBAL_KEY), game), slug),
    overridden: MUSIC_CATEGORIES.filter(c => game[c]),
  };
}

export const readGlobalSong = (file: string) => getMediaStore().get(path.join(GLOBAL_DIR, file));
export const readGameSong = (slug: string, file: string) => getMediaStore().get(path.join(gameDir(slug), file));

async function writeFile(dir: string, ext: string, data: Buffer): Promise<{ id: string; file: string }> {
  const id = randomUUID();
  const file = `${id}.${ext}`;
  await getMediaStore().put(path.join(dir, file), data);
  return { id, file };
}

export async function addGlobalSong(cat: MusicCategory, name: string, ext: string, data: Buffer): Promise<void> {
  const { id, file } = await writeFile(GLOBAL_DIR, ext, data);
  await update(GLOBAL_KEY, async list => { (list[cat] ??= []).push({ id, name, file }); });
}

/** Deletes the file too — any game that copied the category loses the song with it (mergePlaylists). */
export async function removeGlobalSong(cat: MusicCategory, songId: string): Promise<void> {
  const gone = await update(GLOBAL_KEY, async list => {
    const song = list[cat]?.find(s => s.id === songId);
    list[cat] = (list[cat] ?? []).filter(s => s.id !== songId);
    return song;
  });
  if (gone) await getMediaStore().delete(path.join(GLOBAL_DIR, gone.file));
}

/** The game's own copy of a category — made from the globals the first time it's edited. */
async function gameCategory(slug: string, list: StoredPlaylist, cat: MusicCategory): Promise<StoredSong[]> {
  return (list[cat] ??= mergePlaylists(await readJson(GLOBAL_KEY), {})[cat] ?? []);
}

export async function addGameSong(slug: string, cat: MusicCategory, name: string, ext: string, data: Buffer): Promise<void> {
  const { id, file } = await writeFile(gameDir(slug), ext, data);
  await update(gameKey(slug), async list => { (await gameCategory(slug, list, cat)).push({ id, name, file, game: true }); });
}

export async function removeGameSong(slug: string, cat: MusicCategory, songId: string): Promise<void> {
  const gone = await update(gameKey(slug), async list => {
    const songs = await gameCategory(slug, list, cat);
    const song = songs.find(s => s.id === songId);
    list[cat] = songs.filter(s => s.id !== songId);
    return song;
  });
  if (gone?.game) await getMediaStore().delete(path.join(gameDir(slug), gone.file));
}

/** Back to the global defaults: the game's copy of the category goes, with any files it uploaded into it. */
export async function resetGameCategory(slug: string, cat: MusicCategory): Promise<void> {
  const own = await update(gameKey(slug), async list => {
    const songs = list[cat] ?? [];
    delete list[cat];
    return songs.filter(s => s.game);
  });
  await Promise.all(own.map(s => getMediaStore().delete(path.join(gameDir(slug), s.file))));
}

// A storyboard's one optional track: storyboard-music.<ext> in a campaign's folder (its campaign/dungeon board) or a
// character's party folder (theirs). Not a playlist category — WorldMeta/Character.storyboardMusic records it.
export const STORYBOARD_MUSIC_FILE = new RegExp(`^storyboard-music\\.(${MUSIC_EXTS.join('|')})$`);

/** Replaces the track — any other extension's copy goes, so a re-upload never leaves the old file behind. */
export async function writeStoryboardMusic(dir: string, ext: string, data: Buffer): Promise<string> {
  await deleteStoryboardMusic(dir);
  const file = `storyboard-music.${ext}`;
  await getMediaStore().put(path.join(dir, file), data);
  return file;
}

export async function deleteStoryboardMusic(dir: string): Promise<void> {
  await Promise.all(MUSIC_EXTS.map(ext => getMediaStore().delete(path.join(dir, `storyboard-music.${ext}`))));
}

export const readStoryboardMusic = (dir: string, file: string) => getMediaStore().get(path.join(dir, file));
