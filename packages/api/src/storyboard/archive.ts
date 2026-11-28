// Every storyboard the director makes is kept, so it can be read and replayed later (Admin → Storyboards): the admin
// page's runs, the 20b probe's, and real generation's (with its image URLs once drawn). One JSON file per run under
// storyboard-archive/, newest first by its time-stamped id.
// shortcut: an archived real board points at its campaign's image files, which a regenerated board overwrites — copy the
// images into the archive if old runs need their old pictures.
import path from 'path';
import type { StoryboardArchiveEntry, StoryboardArchiveSummary, StoryboardDirectionView } from 'shared';
import { getMediaStore, getTextStore } from '@/storage/index.ts';
import type { ImageGenerator } from '@/providers/imageChain.ts';
import { assetFile, renderFilm } from './images.ts';
import { logError } from '@/logger.ts';

const DIR = 'storyboard-archive';
const ID = /^[\w-]+$/;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'board';

/** Keeps one run. Never throws: losing an archive copy must not fail generation. */
export async function archiveStoryboard(direction: StoryboardDirectionView, meta: Omit<StoryboardArchiveEntry, 'id' | 'at' | 'direction' | 'kind' | 'title'>): Promise<string | null> {
  try {
    const at = new Date().toISOString();
    const id = `${at.replace(/[:.]/g, '-')}-${direction.pack.kind}-${slug(direction.pack.title)}`;
    const entry: StoryboardArchiveEntry = { id, at, kind: direction.pack.kind, title: direction.pack.title, ...meta, direction };
    await getTextStore().put(path.join(DIR, `${id}.json`), JSON.stringify(entry));
    return id;
  } catch (err) {
    logError('storyboard/archive', err);
    return null;
  }
}

export async function listStoryboardArchive(): Promise<StoryboardArchiveSummary[]> {
  const names = (await getTextStore().list(DIR)).filter(n => n.endsWith('.json')).sort().reverse();
  const entries = await Promise.all(names.map(n => getArchivedStoryboard(n.slice(0, -5))));
  return entries.flatMap(e => e ? [{ id: e.id, at: e.at, kind: e.kind, title: e.title, source: e.source, ...(e.model ? { model: e.model } : {}), drawn: e.direction.film.assets.some(a => !!a.url) }] : []);
}

const drawing = new Set<string>();
// Versioned, so a redrawn image (same file name) isn't served from the browser's cache.
const assetUrl = (id: string, file: string) => `/api/admin/storyboards/archive/${id}/asset/${file}?v=${Date.now()}`;
const write = (entry: StoryboardArchiveEntry) => getTextStore().put(path.join(DIR, `${entry.id}.json`), JSON.stringify(entry));

/** Draws an archived run's images in the background (Admin → Storyboards' button — a paid image call per asset). Each
 * image is kept beside the run as it lands and the run is rewritten with it, so the page can show progress and a
 * stopped run (an API restart) picks up where it left off: images already on disk aren't drawn again.
 * Returns false when that run is already drawing or doesn't exist. */
export async function startDrawingArchived(id: string, generate: ImageGenerator, portrait: Buffer | null, only?: Set<string>): Promise<boolean> {
  const entry = await getArchivedStoryboard(id);
  if (!entry || drawing.has(id)) return false;
  drawing.add(id);
  const film = entry.direction.film;
  const already = new Map<string, { buffer: Buffer; url: string }>();
  for (const a of film.assets) {
    const file = assetFile(a.id, a.transparent);
    const buffer = await getMediaStore().get(path.join(DIR, id, file));
    // An image already drawn keeps its URL (and version), so the browser doesn't fetch it again.
    if (buffer) already.set(a.id, { buffer, url: a.url ?? assetUrl(id, file) });
  }
  const startedAt = new Date().toISOString();
  const withUrls = (urls: Map<string, string>) => ({ ...film, assets: film.assets.map(a => urls.has(a.id) ? { ...a, url: urls.get(a.id)! } : a) });
  await write({ ...entry, drawing: { done: already.size, total: film.assets.length, startedAt } });
  void (async () => {
    try {
      let latestUrls = new Map([...already].map(([k, v]) => [k, v.url]));
      await renderFilm(film, generate, {
        portrait, already, ...(only ? { only } : {}),
        save: async (file, data) => { await getMediaStore().put(path.join(DIR, id, file), data); return assetUrl(id, file); },
        onAsset: (_tried, total, urls) => (latestUrls = urls, write({ ...entry, direction: { ...entry.direction, film: withUrls(urls) }, drawing: { done: urls.size, total, startedAt } })),
      });
      // Every asset kept, drawn or not, so the rest can still be drawn later.
      await write({ ...entry, direction: { ...entry.direction, film: withUrls(latestUrls) } });
    } catch (err) {
      logError('storyboard/archive:draw', err);
      const latest = await getArchivedStoryboard(id);
      if (latest) {
        const { running: _r, ...was } = latest.drawing ?? { done: 0, total: film.assets.length, startedAt };
        await write({ ...latest, drawing: { ...was, error: `${err instanceof Error ? err.message : String(err)}. Draw again to retry — images already drawn are kept.` } });
      }
    } finally {
      drawing.delete(id);
    }
  })();
  return true;
}

/** Throws away one drawn image so the next draw makes it again (the admin's "Redraw" on a bad picture). */
export async function forgetArchivedAsset(id: string, assetId: string): Promise<boolean> {
  const entry = await getArchivedStoryboard(id);
  const asset = entry?.direction.film.assets.find(a => a.id === assetId);
  if (!entry || !asset || drawing.has(id)) return false;
  await getMediaStore().delete(path.join(DIR, id, assetFile(asset.id, asset.transparent)));
  const film = entry.direction.film;
  const { drawing: _d, ...rest } = entry;
  const assets = film.assets.map(({ url, ...a }) => a.id === assetId || !url ? a : { ...a, url });
  await write({ ...rest, direction: { ...entry.direction, film: { ...film, assets } } });
  return true;
}

export async function archivedAsset(id: string, file: string): Promise<Buffer | null> {
  if (!ID.test(id) || !/^storyboard-[a-z0-9-]+\.(png|jpg)$/.test(file)) return null;
  return getMediaStore().get(path.join(DIR, id, file));
}

export async function getArchivedStoryboard(id: string): Promise<StoryboardArchiveEntry | null> {
  if (!ID.test(id)) return null;
  const raw = await getTextStore().get(path.join(DIR, `${id}.json`));
  if (!raw) return null;
  const entry = JSON.parse(raw) as StoryboardArchiveEntry;
  // A drawing this process isn't running was cut off (the API restarted): say so, and Draw resumes it.
  // The count is the images the run holds, not a number stored when the draw began; a run with every image needs none.
  const drawn = entry.direction.film.assets.filter(a => a.url).length;
  if (entry.drawing && !drawing.has(id) && drawn === entry.direction.film.assets.length) delete entry.drawing;
  else if (entry.drawing) entry.drawing = drawing.has(id) ? { ...entry.drawing, done: Math.max(entry.drawing.done, drawn), running: true } : { ...entry.drawing, done: drawn, running: false, error: entry.drawing.error ?? 'Stopped part way (the API restarted). Draw again to finish — images already drawn are kept.' };
  return entry;
}
