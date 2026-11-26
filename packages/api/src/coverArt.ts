import type { AppConfig, CampaignGenre } from 'shared';
import { getWorldMeta, readCampaignFile, updateWorldMeta, writeCampaignImage } from '@/storage.ts';
import { imageGenerator } from '@/providers/imageChain.ts';
import { logError } from '@/logger.ts';
import { imageFeatureOn } from '@/providers/index.ts';

/** gpt-image-2's smallest allowed size: 655,360 px total, both sides divisible by 16. The 16:9 game card crops it. */
const COVER_SIZE = '1024x640';
export const COVER_FILE = 'cover.png';

interface CoverSubject {
  title: string;
  synopsis: string;
  genre?: CampaignGenre;
  tags: string[];
}

function buildCoverPrompt({ title, synopsis, genre, tags }: CoverSubject): string {
  return [
    'Key art for a tabletop roleplaying game — a wide cinematic banner that sells the whole adventure at a glance.',
    `The game's title, "${title}", is painted into the image as bold, legible display lettering, spelled exactly as given, kept clear of the edges.`,
    'Show the world itself: one striking scene, a clear focal point, dramatic light and depth. Painterly, high detail, no other text, no borders, no logos.',
    genre ? `Setting: ${genre.setting}; tone: ${genre.tone}.` : '',
    tags.length ? `Themes: ${tags.join(', ')}.` : '',
    `What the game is about: ${synopsis}`,
  ].filter(Boolean).join('\n');
}

/** Development only (the coverArt image feature): one cover image for a new campaign or dungeon crawl, from
 * its title (a saved adventure's copy keeps the adventure's own — WorldMeta.originalName), genre, tags and the synopsis just written. Fire-and-forget from generation — never throws,
 * and skips a game that already has one (generation resumes call it again). True once cover.png is written.
 * The lobby's dev-only Generate Cover button calls it too (POST /api/campaigns/:id/cover).
 * ponytail: not a resumable gen step, so an API restart mid-call leaves the game without a cover. */
export async function generateCoverArt(slug: string, synopsis: string, config: AppConfig): Promise<boolean> {
  if (coverArtBlocker(config)) return false;
  try {
    const [meta, raw] = await Promise.all([getWorldMeta(slug), readCampaignFile(slug, 'meta.json')]);
    if (!meta || meta.cover) return false;
    const { tags = [] } = (raw ? JSON.parse(raw) : {}) as { tags?: string[] };
    const prompt = buildCoverPrompt({ title: meta.originalName ?? meta.name, synopsis, ...(meta.genre ? { genre: meta.genre } : {}), tags });
    const generate = imageGenerator(config, 'coverArt');
    if (!generate) return false;
    const image = await generate({ prompt, size: COVER_SIZE });
    await writeCampaignImage(slug, COVER_FILE, image);
    await updateWorldMeta(slug, m => { m.cover = true; }, true);
    return true;
  } catch (err) {
    logError('coverArt:generateCoverArt', err);
    return false;
  }
}

/** Why cover art can't be generated right now, or null when it can. */
export function coverArtBlocker(config: AppConfig): string | null {
  if (process.env.NODE_ENV !== 'development') return 'Cover art is development only.';
  if (config.devSkipArt) return 'Art generation is skipped (Settings › Development).';
  if (!imageFeatureOn(config, 'coverArt')) return 'Tick "Cover art" in an enabled image workflow (AI Workflows) first.';
  if (!imageGenerator(config, 'coverArt')) return 'No image model available — add an OpenAI key or a custom image provider.';
  return null;
}
