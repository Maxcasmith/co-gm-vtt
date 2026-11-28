// The film's images, one per asset, at its canvas's size. Drawn in waves so a reference exists before what is drawn
// from it: assets with no reference (or the hero's portrait) first, then those drawn from an earlier asset — a subject
// from its plate, the changed state of a paired shot from the first. Within a wave they're drawn side by side.
// A plate that can't be drawn fails the film; a missing subject, overlay or light layer is dropped from its shots.
import sharp from 'sharp';
import { FILM_CANVASES, type FilmAsset, type StoryboardFilm } from 'shared';
import type { ImageGenerator } from '@/providers/imageChain.ts';
import { logError } from '@/logger.ts';
import { ANATOMY, softenDeath } from './assemble.ts';
import { HOUSE_MEDIUM } from './style.ts';

/** Asset ids come from a model: kept to what is safe in a file name. */
export const assetFile = (id: string, transparent: boolean) => `storyboard-${id.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60)}.${transparent ? 'png' : 'jpg'}`;

export interface RenderTarget {
  /** Stores the image; returns the URL the player loads it from. */
  save: (file: string, data: Buffer) => Promise<string>;
  portrait: Buffer | null;
  /** Called as each asset lands, with every URL drawn so far — to keep partial progress. */
  onAsset?: (done: number, total: number, urls: Map<string, string>) => void | Promise<void>;
  /** Images already drawn (a resumed run): used as they are, not drawn again. */
  already?: Map<string, { buffer: Buffer; url: string }>;
  /** Draw only these assets (one picture at a time from the admin page); the rest stay as they are. */
  only?: Set<string>;
}

export async function renderFilm(film: StoryboardFilm, generate: ImageGenerator, { save, portrait, onAsset, already, only }: RenderTarget): Promise<StoryboardFilm> {
  const drawn = new Map<string, { buffer: Buffer; url: string }>(already);
  const failed = new Set<string>();
  let pending = film.assets.filter(a => !drawn.has(a.id) && (!only || only.has(a.id)));
  // Drawing a few: a reference that isn't drawn (and isn't being drawn) is simply left out.
  const willDraw = new Set(pending.map(a => a.id));
  const skipped = new Set(film.assets.flatMap(a => a.reference && a.reference !== 'portrait' && !drawn.has(a.reference) && !willDraw.has(a.reference) ? [a.reference] : []));
  let done = drawn.size;
  const urls = () => new Map([...drawn].map(([id, d]) => [id, d.url]));
  while (pending.length) {
    const ready = pending.filter(a => !a.reference || a.reference === 'portrait' || drawn.has(a.reference) || failed.has(a.reference) || skipped.has(a.reference));
    if (!ready.length) throw new Error(`Storyboard assets reference each other in a loop: ${pending.map(a => a.id).join(', ')}`);
    pending = pending.filter(a => !ready.includes(a));
    await Promise.all(ready.map(async asset => {
      try {
        const buffer = await draw(asset, generate, asset.reference === 'portrait' ? portrait : asset.reference ? drawn.get(asset.reference)?.buffer ?? null : null, !!portrait);
        drawn.set(asset.id, { buffer, url: await save(assetFile(asset.id, asset.transparent), buffer) });
      } catch (err) {
        logError(`storyboard/images:${asset.id}`, err);
        failed.add(asset.id);
      }
      await onAsset?.(++done, film.assets.length, urls());
    }));
  }
  const plates = film.assets.filter(a => a.role === 'plate' && failed.has(a.id));
  if (plates.length) throw new Error(`Storyboard plates could not be drawn: ${plates.map(a => a.id).join(', ')}`);
  return {
    ...film,
    assets: film.assets.filter(a => drawn.has(a.id)).map(a => ({ ...a, url: drawn.get(a.id)!.url })),
    shots: film.shots.map(s => ({ ...s, layers: s.layers.filter(l => drawn.has(l.asset)) })),
  };
}

// Said again, more firmly, when an image model's safety filter refuses a picture: storyboards show death and harm.
const GENTLER = 'Keep exactly the same composition. Anyone dead or hurt is simply lying still with eyes closed, as if asleep, and every person shown is an adult unless plainly a small child in a peaceful scene. No blood, wounds, gore or visible harm.';

/** A run directed before the anatomy line still gets it. */
const withAnatomy = (prompt: string) => prompt.includes('As they must look') && !prompt.includes(ANATOMY) ? `${prompt}\n${ANATOMY}` : prompt;

/** A run directed before the house medium still draws in it, unless a hero's portrait sets this board's style. */
const withHouseMedium = (prompt: string, portraitBoard: boolean) => portraitBoard || prompt.includes(HOUSE_MEDIUM)
  ? prompt : prompt.replace('A still for a cinematic cutscene.', `A still for a cinematic cutscene. Medium: ${HOUSE_MEDIUM} Paint it in that medium, keeping every bit of the mood, palette and light described below.`);

/** One asset, drawn once and retried once (more gently after a safety refusal), then set to exactly its canvas size. */
async function draw(asset: FilmAsset, generate: ImageGenerator, reference: Buffer | null, portraitBoard: boolean): Promise<Buffer> {
  const { width, height } = FILM_CANVASES[asset.canvas];
  const request = {
    // Also at draw time, so a run directed before these rules still draws by them.
    prompt: withHouseMedium(withAnatomy(softenDeath(asset.prompt)), portraitBoard), size: `${width}x${height}`,
    ...(asset.transparent ? { background: 'transparent' as const } : {}),
    ...(reference ? { reference } : {}),
  };
  const raw = await generate(request).catch((err: unknown) =>
    generate(/safety|policy|moderation/i.test(err instanceof Error ? err.message : '') ? { ...request, prompt: `${request.prompt}
${GENTLER}` } : request));
  const image = sharp(raw).resize(width, height, { fit: 'cover' });
  return asset.transparent ? image.png().toBuffer() : image.jpeg({ quality: 88 }).toBuffer();
}
