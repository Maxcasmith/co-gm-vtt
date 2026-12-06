import { Router, type NextFunction, type Request, type Response } from 'express';
import { isMusicCategory, type MusicCategory } from 'shared';
import { requireAdmin } from '@/routes/admin.ts';
import { campaignDir, getCharacter, getWorldMeta, partyDir, updateCharacter, updateWorldMeta } from '@/storage.ts';
import { gamePasswordMatches, tokenMatches } from '@/characterAuth.ts';
import { logError } from '@/logger.ts';
import { requireGamePassword } from '@/routes/requireGamePassword.ts';
import { gmSeat } from '@/coGm/owner.ts';
import {
  MAX_SONG_BYTES, MUSIC_EXTS, SONG_FILE, addGameSong, addGlobalSong, readGamePlaylist, readGameSong, readGlobalPlaylist,
  readGlobalSong, removeGameSong, removeGlobalSong, resetGameCategory,
  STORYBOARD_MUSIC_FILE, deleteStoryboardMusic, readStoryboardMusic, writeStoryboardMusic,
} from '@/jukebox.ts';

// The soundtrack (jukebox.ts). /api/music is the admin's global playlist; /api/campaigns/:id/jukebox a game's own copy.
// A game's edits need its game password (requireGamePassword); listening to it doesn't.
export const musicRouter = Router();
export const jukeboxRouter = Router();

function category(req: Request, res: Response): MusicCategory | null {
  const cat = String(req.params.cat);
  if (isMusicCategory(cat)) return cat;
  res.status(400).json({ error: 'Unknown music category' });
  return null;
}

/** The upload's name, extension and bytes — or a 400 sent and null. */
function upload(req: Request, res: Response): { name: string; ext: string; data: Buffer } | null {
  const { name, ext, base64 } = req.body as { name?: unknown; ext?: unknown; base64?: unknown };
  const lowerExt = typeof ext === 'string' ? ext.toLowerCase() : '';
  if (typeof name !== 'string' || !name.trim() || typeof base64 !== 'string' || !base64) { res.status(400).json({ error: 'name and base64 required' }); return null; }
  if (!(MUSIC_EXTS as readonly string[]).includes(lowerExt)) { res.status(400).json({ error: `Audio must be one of: ${MUSIC_EXTS.join(', ')}` }); return null; }
  const data = Buffer.from(base64, 'base64');
  if (data.length > MAX_SONG_BYTES) { res.status(413).json({ error: 'Songs are capped at 10 MB' }); return null; }
  return { name: name.trim().slice(0, 120), ext: lowerExt, data };
}

function sendSong(res: Response, file: string, data: Buffer | null) {
  if (!data) { res.status(404).json({ error: 'Song not found' }); return; }
  res.type(file.slice(file.lastIndexOf('.'))).send(data);
}

musicRouter.get('/', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json(await readGlobalPlaylist());
});

// Public: an <audio> element can't send the admin header.
musicRouter.get('/file/:file', async (req, res) => {
  const file = String(req.params.file ?? '');
  if (!SONG_FILE.test(file)) { res.status(400).json({ error: 'Invalid song' }); return; }
  sendSong(res, file, await readGlobalSong(file));
});

musicRouter.post('/:cat', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const cat = category(req, res);
  const song = cat && upload(req, res);
  if (!cat || !song) return;
  try {
    await addGlobalSong(cat, song.name, song.ext, song.data);
    res.json(await readGlobalPlaylist());
  } catch (err) {
    logError('routes/jukebox:global-add', err);
    res.status(500).json({ error: 'Could not save the song' });
  }
});

musicRouter.delete('/:cat/:songId', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const cat = category(req, res);
  if (!cat) return;
  await removeGlobalSong(cat, String(req.params.songId ?? ''));
  res.json(await readGlobalPlaylist());
});

/** The game's slug, or a 404 sent and null. */
async function game(req: Request, res: Response): Promise<string | null> {
  const slug = String(req.params.id ?? '');
  if (await getWorldMeta(slug)) return slug;
  res.status(404).json({ error: 'Campaign not found' });
  return null;
}

jukeboxRouter.get('/:id/jukebox', async (req, res) => {
  const slug = await game(req, res);
  if (slug) res.json(await readGamePlaylist(slug));
});

jukeboxRouter.get('/:id/music/:file', async (req, res) => {
  const file = String(req.params.file ?? '');
  if (!SONG_FILE.test(file)) { res.status(400).json({ error: 'Invalid song' }); return; }
  const slug = await game(req, res);
  if (slug) sendSong(res, file, await readGameSong(slug, file));
});

jukeboxRouter.post('/:id/jukebox/:cat', requireGamePassword, async (req, res) => {
  const slug = await game(req, res);
  const cat = slug && category(req, res);
  const song = cat && upload(req, res);
  if (!slug || !cat || !song) return;
  try {
    await addGameSong(slug, cat, song.name, song.ext, song.data);
    res.json(await readGamePlaylist(slug));
  } catch (err) {
    logError('routes/jukebox:game-add', err);
    res.status(500).json({ error: 'Could not save the song' });
  }
});

jukeboxRouter.delete('/:id/jukebox/:cat/:songId', requireGamePassword, async (req, res) => {
  const slug = await game(req, res);
  const cat = slug && category(req, res);
  if (!slug || !cat) return;
  await removeGameSong(slug, cat, String(req.params.songId ?? ''));
  res.json(await readGamePlaylist(slug));
});

jukeboxRouter.delete('/:id/jukebox/:cat', requireGamePassword, async (req, res) => {
  const slug = await game(req, res);
  const cat = slug && category(req, res);
  if (!slug || !cat) return;
  await resetGameCategory(slug, cat);
  res.json(await readGamePlaylist(slug));
});

// ── storyboard music: one optional track per campaign/dungeon board and per character ──────────────────────────────
// The url carries ?v= so a replaced track isn't served from the browser's cache.
const musicUrl = (base: string, file: string) => `${base}/${file}?v=${Date.now()}`;

/** The game password — or a co-GM game's GM, whose storyboard builder sets the game's track (docs/CO-GM.md, chunk 5b). */
async function gmOrGamePassword(req: Request<{ id: string }>, res: Response, next: NextFunction): Promise<void> {
  if ((await gmSeat(String(req.params.id ?? ''), req)) === 'ok') { next(); return; }
  await requireGamePassword(req, res, next);
}

jukeboxRouter.get('/:id/storyboard-music', async (req, res) => {
  const meta = await getWorldMeta(String(req.params.id ?? ''));
  if (!meta) { res.status(404).json({ error: 'Campaign not found' }); return; }
  res.json({ music: meta.storyboardMusic ?? null });
});

jukeboxRouter.get('/:id/storyboard-music/:file', async (req, res) => {
  const file = String(req.params.file ?? '');
  if (!STORYBOARD_MUSIC_FILE.test(file)) { res.status(400).json({ error: 'Invalid song' }); return; }
  const slug = await game(req, res);
  if (slug) sendSong(res, file, await readStoryboardMusic(campaignDir(slug), file));
});

jukeboxRouter.post('/:id/storyboard-music', gmOrGamePassword, async (req, res) => {
  const slug = await game(req, res);
  const song = slug && upload(req, res);
  if (!slug || !song) return;
  try {
    const file = await writeStoryboardMusic(campaignDir(slug), song.ext, song.data);
    const music = { url: musicUrl(`/api/campaigns/${encodeURIComponent(slug)}/storyboard-music`, file), name: song.name };
    await updateWorldMeta(slug, meta => { meta.storyboardMusic = music; });
    res.json({ music });
  } catch (err) {
    logError('routes/jukebox:storyboard-add', err);
    res.status(500).json({ error: 'Could not save the song' });
  }
});

jukeboxRouter.delete('/:id/storyboard-music', gmOrGamePassword, async (req, res) => {
  const slug = await game(req, res);
  if (!slug) return;
  await deleteStoryboardMusic(campaignDir(slug));
  await updateWorldMeta(slug, meta => { delete meta.storyboardMusic; });
  res.json({ music: null });
});

/** Like the portrait: a character's own track needs its login token (or the co-GM's seat); one being created (no character with that id
 * yet) needs the game password. The game's slug and character id once allowed — or a 401/404 sent and null. */
async function characterMusicTarget(req: Request, res: Response): Promise<{ slug: string; charId: string; exists: boolean } | null> {
  const slug = await game(req, res);
  if (!slug) return null;
  const charId = String(req.params.charId ?? '');
  if (!/^[\w-]+$/.test(charId)) { res.status(400).json({ error: 'Invalid character id' }); return null; }
  const owner = await getCharacter(slug, charId);
  // A co-GM game's GM sets any hero's track there too (the storyboard builder, docs/CO-GM.md chunk 5b).
  const allowed = owner
    ? tokenMatches(owner, req.headers['x-character-token']) || (await gmSeat(slug, req)) === 'ok'
    : gamePasswordMatches(await getWorldMeta(slug), req.headers['x-game-password'] ?? (req.body as { gamePassword?: unknown } | undefined)?.gamePassword);
  if (!allowed) { res.status(401).json({ error: "Not allowed to change this character's music" }); return null; }
  return { slug, charId, exists: !!owner };
}

/** Where a character's track is served — POST /party only accepts a storyboardMusic url under it. */
export const characterMusicBase = (slug: string, charId: string) =>
  `/api/campaigns/${encodeURIComponent(slug)}/party/${encodeURIComponent(charId)}/storyboard-music`;

jukeboxRouter.get('/:id/party/:charId/storyboard-music/:file', async (req, res) => {
  const file = String(req.params.file ?? '');
  const charId = String(req.params.charId ?? '');
  if (!STORYBOARD_MUSIC_FILE.test(file) || !/^[\w-]+$/.test(charId)) { res.status(400).json({ error: 'Invalid song' }); return; }
  const slug = await game(req, res);
  if (slug) sendSong(res, file, await readStoryboardMusic(partyDir(slug, charId), file));
});

jukeboxRouter.post('/:id/party/:charId/storyboard-music', async (req, res) => {
  const target = await characterMusicTarget(req, res);
  const song = target && upload(req, res);
  if (!target || !song) return;
  try {
    const file = await writeStoryboardMusic(partyDir(target.slug, target.charId), song.ext, song.data);
    const music = { url: musicUrl(characterMusicBase(target.slug, target.charId), file), name: song.name };
    if (target.exists) await updateCharacter(target.slug, target.charId, c => ({ ...c, storyboardMusic: music }));
    res.json({ music });
  } catch (err) {
    logError('routes/jukebox:character-storyboard-add', err);
    res.status(500).json({ error: 'Could not save the song' });
  }
});

jukeboxRouter.delete('/:id/party/:charId/storyboard-music', async (req, res) => {
  const target = await characterMusicTarget(req, res);
  if (!target) return;
  await deleteStoryboardMusic(partyDir(target.slug, target.charId));
  if (target.exists) await updateCharacter(target.slug, target.charId, ({ storyboardMusic: _m, ...c }) => c);
  res.json({ music: null });
});
