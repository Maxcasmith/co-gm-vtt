import { Router } from 'express';
import path from 'path';
import { slugifyTheme } from 'shared';
import type { CreatureSize, CreatureType, EnemyStatBlock } from 'shared';
import { CREATURES_DIR, readCreatureCatalogue } from '../storage.ts';
import { getMediaStore } from '../storage/index.ts';
import { templatePortraitUrl, templateKey, creatureStorageKey } from '../dungeon/creatureCatalogue.ts';

export const creaturesRouter = Router();

// Path segments are only ever used to build a storage key — reject anything that isn't already in
// the exact slugified form before it reaches path.join, so a crafted "../../" 404s instead of
// traversing. Same pattern as routes/props.ts and routes/tilesets.ts.
function isSafeSlug(s: string): boolean {
  return s.length > 0 && slugifyTheme(s) === s;
}

interface CreatureManifestEntry extends Omit<EnemyStatBlock, 'id'> {
  /** Storage key — "<setting>/<tone>/<type>/<size>/<slug>"; what the admin delete route takes. */
  slug: string;
  setting: string;
  tone: string;
  portraitSrc?: string;
}

// One entry per catalogue template across every genre bucket (see dungeon/creatureCatalogue.ts).
// Nemesis portraits aren't here — they live in their campaign (routes/campaigns.ts).
creaturesRouter.get('/manifest', async (_req, res) => {
  const catalogue = await readCreatureCatalogue();
  const mediaStore = getMediaStore();
  const creatures: CreatureManifestEntry[] = [];
  const checks: Promise<void>[] = [];
  for (const [setting, tones] of Object.entries(catalogue)) {
    for (const [tone, types] of Object.entries(tones ?? {})) {
      for (const [type, sizes] of Object.entries(types ?? {})) {
        for (const [size, slot] of Object.entries(sizes ?? {})) {
          for (const [slug, template] of Object.entries(slot ?? {})) {
            const genre = { setting, tone } as Parameters<typeof templatePortraitUrl>[0];
            const url = templatePortraitUrl(genre, templateKey(type as CreatureType, size as CreatureSize, slug));
            const { id: _id, ...stats } = template.statBlock;
            const entry: CreatureManifestEntry = { ...stats, slug: creatureStorageKey(url), setting, tone };
            creatures.push(entry);
            checks.push(mediaStore.exists(path.join(template.path, 'portrait_01.jpg')).then(ok => { if (ok) entry.portraitSrc = url; }));
          }
        }
      }
    }
  }
  await Promise.all(checks);
  creatures.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
  res.json(creatures);
});

// /<setting>/<tone>/<type>/<size>/<slug>/<file>. Express 5 hands the wildcard back as an array of
// decoded segments (see routes/props.ts).
creaturesRouter.get('/*splat', async (req, res) => {
  const raw = (req.params as { splat?: string[] | string }).splat;
  const segments = (Array.isArray(raw) ? raw : String(raw ?? '').split('/')).filter(Boolean);
  const file = segments.pop() ?? '';
  const valid = segments.length === 5 && segments.every(isSafeSlug) && path.basename(file) === file;
  if (!valid) {
    res.status(404).json({ error: 'Portrait not found' });
    return;
  }
  const data = await getMediaStore().get(path.join(CREATURES_DIR, ...segments, file));
  if (!data) { res.status(404).json({ error: 'Portrait not found' }); return; }
  res.type(path.extname(file)).send(data);
});
