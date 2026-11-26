import { Router, type Request, type Response } from 'express';
import { isMusicCategory, type MusicCategory } from 'shared';
import { requireAdmin } from '@/routes/admin.ts';
import { getWorldMeta } from '@/storage.ts';
import { logError } from '@/logger.ts';
import { requireGamePassword } from '@/routes/requireGamePassword.ts';
import {
  MAX_SONG_BYTES, MUSIC_EXTS, SONG_FILE, addGameSong, addGlobalSong, readGamePlaylist, readGameSong, readGlobalPlaylist,
  readGlobalSong, removeGameSong, removeGlobalSong, resetGameCategory,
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
