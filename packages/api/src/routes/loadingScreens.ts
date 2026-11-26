import { Router } from 'express';
import { LOADING_TIP_KINDS, type LoadingTipKind } from 'shared';
import { requireAdmin } from '@/routes/admin.ts';
import { logError } from '@/logger.ts';
import {
  IMAGE_EXTS, IMAGE_FILE, MAX_IMAGE_BYTES, addImage, cleanTips, readImage, readLoadingScreens, removeImage, setTips,
} from '@/loadingScreens.ts';

// The loading screens' tips and art (loadingScreens.ts). Reading is public — every player's loading screen asks —
// and editing is the admin's.
export const loadingScreensRouter = Router();

loadingScreensRouter.get('/', async (_req, res) => {
  try {
    res.json(await readLoadingScreens());
  } catch (err) {
    logError('routes/loadingScreens:read', err);
    res.status(500).json({ error: 'Could not read the loading screens' });
  }
});

loadingScreensRouter.put('/tips/:kind', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const kind = String(req.params.kind) as LoadingTipKind;
  if (!LOADING_TIP_KINDS.includes(kind)) { res.status(400).json({ error: 'Unknown tip list' }); return; }
  const tips = cleanTips((req.body as { tips?: unknown }).tips);
  if (!tips) { res.status(400).json({ error: 'Tips must be text of 300 characters or fewer' }); return; }
  try {
    res.json(await setTips(kind, tips));
  } catch (err) {
    logError('routes/loadingScreens:tips', err);
    res.status(500).json({ error: 'Could not save the tips' });
  }
});

// Public: an <img> element can't send the admin header. A file name is never reused, so it caches forever.
loadingScreensRouter.get('/images/:file', async (req, res) => {
  const file = String(req.params.file ?? '');
  if (!IMAGE_FILE.test(file)) { res.status(400).json({ error: 'Invalid image' }); return; }
  const bytes = await readImage(file);
  if (!bytes) { res.status(404).json({ error: 'Image not found' }); return; }
  res.set('Cache-Control', 'public, max-age=31536000, immutable').type(file.slice(file.lastIndexOf('.'))).send(bytes);
});

loadingScreensRouter.post('/images', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { ext, base64 } = req.body as { ext?: unknown; base64?: unknown };
  const lowerExt = typeof ext === 'string' ? ext.toLowerCase() : '';
  if (typeof base64 !== 'string' || !base64) { res.status(400).json({ error: 'base64 required' }); return; }
  if (!(IMAGE_EXTS as readonly string[]).includes(lowerExt)) { res.status(400).json({ error: `Image must be one of: ${IMAGE_EXTS.join(', ')}` }); return; }
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) { res.status(413).json({ error: 'Images are capped at 10 MB' }); return; }
  try {
    res.json(await addImage(lowerExt, bytes));
  } catch (err) {
    logError('routes/loadingScreens:add-image', err);
    res.status(500).json({ error: 'Could not save the image' });
  }
});

loadingScreensRouter.delete('/images/:file', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const file = String(req.params.file ?? '');
  if (!IMAGE_FILE.test(file)) { res.status(400).json({ error: 'Invalid image' }); return; }
  try {
    res.json(await removeImage(file));
  } catch (err) {
    logError('routes/loadingScreens:remove-image', err);
    res.status(500).json({ error: 'Could not remove the image' });
  }
});
