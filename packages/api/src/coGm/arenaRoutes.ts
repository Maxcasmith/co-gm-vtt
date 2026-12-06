import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import sharp from 'sharp';
import { propSizeXY, type CampaignGenre, type GmPaletteProp, type PropCatalogueEntry, type PropCategory } from 'shared';
import { gmOnly } from './owner.ts';
import { readPropCatalogue } from '../storageConfig.ts';
import { listLibraryArenas, listUploads, readLibraryArena, readUpload, writeUpload } from '../storageArenas.ts';
import { logError } from '../logger.ts';
import { propSpriteUrl } from '../dungeon/propCatalogue.ts';

// The arena editor's HTTP side (docs/CO-GM.md, chunk 2b). Tiles come from the public /api/tilesets/manifest.

/** Largest image the GM can upload. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const UPLOAD_FORMATS = new Set(['png', 'jpeg', 'webp']);
export const uploadUrl = (cid: string, file: string) => `/api/campaigns/${cid}/gm/uploads/${file}`;

/** A catalogued prop as the editor's palette shows it. */
export function paletteEntry(genre: CampaignGenre, category: PropCategory, noun: string, entry: PropCatalogueEntry): GmPaletteProp {
  return {
    setting: genre.setting, tone: genre.tone, category, noun, url: propSpriteUrl(genre, noun),
    sizeXY: propSizeXY(entry) ?? [1, 1],
    ...(entry.cover ? { cover: entry.cover } : {}),
    ...(entry.emission ? { emission: entry.emission } : {}),
  };
}

export function registerArenaRoutes(router: Router): void {
  /** Every stored prop, flat: the client groups it by setting, tone and category. */
  router.get('/:id/gm/palette', async (req, res) => {
    if (!(await gmOnly(req.params.id ?? '', req, res, "Only this game's GM can build arenas"))) return;
    const props = Object.entries(await readPropCatalogue()).flatMap(([setting, tones]) =>
      Object.entries(tones ?? {}).flatMap(([tone, categories]) =>
        Object.entries(categories ?? {}).flatMap(([category, nouns]) =>
          Object.entries(nouns ?? {}).map(([noun, entry]) => paletteEntry({ setting, tone } as CampaignGenre, category as PropCategory, noun, entry)))));
    res.json({ props });
  });

  router.get('/:id/gm/arenas', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, "Only this game's GM can see its arenas"))) return;
    res.json(await listLibraryArenas(cid));
  });

  router.get('/:id/gm/arenas/:arenaId', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, "Only this game's GM can see its arenas"))) return;
    const arena = await readLibraryArena(cid, req.params.arenaId ?? '');
    if (!arena) { res.status(404).json({ error: 'No such arena' }); return; }
    res.json(arena);
  });

  router.get('/:id/gm/uploads', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, "Only this game's GM can see its uploads"))) return;
    res.json((await listUploads(cid)).map(file => ({ file, url: uploadUrl(cid, file) })));
  });

  /** A PNG, JPEG or WebP up to 10 MB, kept as WebP. */
  router.post('/:id/gm/uploads', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, "Only this game's GM can upload images"))) return;
    const { base64image } = (req.body ?? {}) as { base64image?: unknown };
    if (typeof base64image !== 'string' || !base64image) { res.status(400).json({ error: 'base64image required' }); return; }
    const input = Buffer.from(base64image, 'base64');
    if (input.length > MAX_UPLOAD_BYTES) { res.status(413).json({ error: 'Images can be up to 10 MB' }); return; }
    let format: string | undefined;
    try { format = (await sharp(input).metadata()).format; } catch { /* not an image: refused below */ }
    if (!format || !UPLOAD_FORMATS.has(format)) { res.status(400).json({ error: 'Upload a PNG, JPEG or WebP image' }); return; }
    try {
      const { data, info } = await sharp(input).rotate().webp({ quality: 90 }).toBuffer({ resolveWithObject: true });
      const file = `${randomUUID()}.webp`;
      await writeUpload(cid, file, data);
      res.json({ file, url: uploadUrl(cid, file), width: info.width, height: info.height });
    } catch (err) {
      logError('coGm/arenaRoutes:upload', err);
      res.status(500).json({ error: 'Could not keep that image' });
    }
  });

  /** Anyone at the table draws the GM's images on their map: no seat check. */
  router.get('/:id/gm/uploads/:file', async (req, res) => {
    const data = await readUpload(req.params.id ?? '', req.params.file ?? '');
    if (!data) { res.status(404).json({ error: 'No such image' }); return; }
    res.type('image/webp').send(data);
  });
}
