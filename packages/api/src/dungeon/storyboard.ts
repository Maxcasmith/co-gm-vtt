// Storyboards: the cinematic openings played the first time a game's session starts — the campaign's (a world's or a
// crawl's) first, then each hero's. Each is directed in text passes (storyboard/pipeline.ts) into a film of layered
// shots, then its images are drawn one asset at a time (storyboard/images.ts). Boards made before films existed are
// slide lists and still play.
import path from 'path';
import type { AppConfig, Character, CharacterStoryboard, ScenarioStoryboard, StoryboardFilm, StoryboardQueuePayload } from 'shared';
import { CAMPAIGNS_DIR, getConfig, writeCharacterImage, writeCampaignImage, getCharacterStoryboard, getScenarioStoryboard, getWorldMeta, listCharacters } from '../storage.ts';
import { getMediaStore } from '../storage/index.ts';
import { imageGenerator } from '@/providers/imageChain.ts';
import { getFeatureProvider, imageFeatureOn } from '../providers/index.ts';
import { characterPack, dungeonPack, worldPack, type DungeonSource, type SourcePack, type WorldSource } from '@/storyboard/sourcePack.ts';
import { directStoryboard } from '@/storyboard/pipeline.ts';
import { renderFilm } from '@/storyboard/images.ts';
import { setStoryboardProgress } from '@/storyboard/progress.ts';
import { archiveStoryboard } from '@/storyboard/archive.ts';
import { logError } from '../logger.ts';

/** Slides in an old character board and an old crawl board — only their routes still need these. */
export const SLIDE_COUNT = 6;
export const SCENARIO_SLIDE_COUNT = 4;

export function scenarioSlideUrl(campaignId: string, n: number): string {
  return `/api/campaigns/${campaignId}/scenario-storyboard/${n}`;
}
export const characterAssetUrl = (campaignId: string, charId: string, file: string) => `/api/campaigns/${campaignId}/party/${charId}/storyboard-asset/${file}`;
export const campaignAssetUrl = (campaignId: string, file: string) => `/api/campaigns/${campaignId}/scenario-storyboard-asset/${file}`;

/** Directs and draws one board. `progress` runs 0..1: the text passes are the first 40%, the images the rest. */
async function makeFilm(pack: SourcePack, config: AppConfig, portrait: Buffer | null, save: (file: string, data: Buffer) => Promise<string>, owner: { campaignId: string; characterId?: string }, progress?: (f: number) => void): Promise<StoryboardFilm> {
  const generate = imageGenerator(config, 'storyboardImages');
  if (!generate) throw new Error('No image model available');
  const direction = await directStoryboard(getFeatureProvider(config, 'storyboardCaptions'), pack, { onProgress: f => progress?.(f * 0.4) });
  const unresolved = Object.entries(direction.problems).flatMap(([pass, list]) => list.map(p => `${pass}: ${p}`));
  console.log(`[storyboard] ${pack.kind} "${pack.title}": ${direction.film.shots.length} shots, ${direction.film.assets.length} images${direction.revised.length ? `, revised ${direction.revised.join(' and ')}` : ''}${unresolved.length ? `\n  unresolved checks:\n  ${unresolved.join('\n  ')}` : ''}`);
  const film = await renderFilm(direction.film, generate, { save, portrait, onAsset: (done, total) => progress?.(0.4 + 0.6 * done / total) });
  await archiveStoryboard({ ...direction, film }, { source: 'generation', ...owner });
  return film;
}

// Fire-and-forget, called right after character creation: runs after the response is sent, never throws.
export async function generateCharacterStoryboard(campaignId: string, character: Character): Promise<void> {
  const report = (f: number) => void setStoryboardProgress(campaignId, character.id, f).catch(err => logError('dungeon/storyboard:progress', err));
  try {
    const config = await getConfig();
    if (!imageFeatureOn(config, 'storyboardImages')) return;
    if (!imageGenerator(config, 'storyboardImages') || !character.backstory?.trim()) return;
    report(0.02);
    // portraitPath is campaign-relative (party/<id>/portrait.jpg).
    const portrait = await getMediaStore().get(path.join(CAMPAIGNS_DIR, campaignId, character.portraitPath));
    const genre = (await getWorldMeta(campaignId))?.genre;
    const film = await makeFilm(characterPack(character, !!portrait, genre), config, portrait, async (file, data) => {
      await writeCharacterImage(campaignId, character.id, file, data);
      return characterAssetUrl(campaignId, character.id, file);
    }, { campaignId, characterId: character.id }, f => report(Math.min(f, 0.99)));
    const manifest: CharacterStoryboard = { characterId: character.id, slides: [], film, generatedAt: new Date().toISOString() };
    await writeCharacterImage(campaignId, character.id, 'storyboard.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    report(1);
  } catch (err) {
    logError('dungeon/storyboard:generateCharacterStoryboard', err);
  }
}

const playable = (b: { slides: unknown[]; film?: StoryboardFilm } | null, slideCounts: number[]) => !!b && (!!b.film?.shots.length || slideCounts.includes(b.slides.length));

// Ordered oldest-created-first, so heroes play in the order their players joined. Only finished boards are queued —
// one still generating is skipped, not waited on. The campaign's board plays first and the cover art last; both are
// nameless entries, and the client shows its "meet our heroes" card where a nameless entry hands over to a named one.
export async function getStoryboardQueue(campaignId: string): Promise<StoryboardQueuePayload> {
  const characters = await listCharacters(campaignId);
  characters.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const [scenario, meta, characterEntries] = await Promise.all([
    getScenarioStoryboard(campaignId),
    getWorldMeta(campaignId),
    Promise.all(characters.map(async character => {
      const storyboard = await getCharacterStoryboard(campaignId, character.id);
      if (!storyboard || !playable(storyboard, [SLIDE_COUNT])) return null;
      return {
        characterId: character.id, characterName: character.name, slides: storyboard.slides,
        ...(storyboard.film ? { film: storyboard.film } : {}),
        ...(character.voice ? { voice: character.voice } : {}),
        ...(character.storyboardMusic ? { music: character.storyboardMusic.url } : {}),
      };
    })),
  ]);

  const entries = characterEntries.filter((e): e is NonNullable<typeof e> => e !== null);
  if (scenario && playable(scenario, [SCENARIO_SLIDE_COUNT, SLIDE_COUNT])) {
    entries.unshift({
      characterId: 'scenario', characterName: '', slides: scenario.slides,
      ...(scenario.film ? { film: scenario.film } : {}),
      ...(meta?.storyboardMusic ? { music: meta.storyboardMusic.url } : {}),
    });
  }
  if (entries.length && meta?.cover) {
    entries.push({ characterId: 'cover', characterName: '', slides: [{ url: `/api/campaigns/${campaignId}/cover`, caption: '' }] });
  }
  return { entries };
}

/** The campaign's own board (a crawl's or a world's — a campaign has one or the other), as scenario-storyboard.json. */
async function saveCampaignFilm(campaignId: string, pack: SourcePack, config: AppConfig): Promise<void> {
  const film = await makeFilm(pack, config, null, async (file, data) => {
    await writeCampaignImage(campaignId, file, data);
    return campaignAssetUrl(campaignId, file);
  }, { campaignId });
  const manifest: ScenarioStoryboard = { slides: [], film, generatedAt: new Date().toISOString() };
  await writeCampaignImage(campaignId, 'scenario-storyboard.json', Buffer.from(JSON.stringify(manifest, null, 2)));
}

/** A dungeon crawl's opening, once its goal exists. Never throws. */
export async function generateScenarioStoryboard(campaignId: string, source: DungeonSource, config: AppConfig): Promise<void> {
  try {
    if (!imageFeatureOn(config, 'storyboardImages') || !imageGenerator(config, 'storyboardImages')) return;
    await saveCampaignFilm(campaignId, dungeonPack(source), config);
  } catch (err) {
    logError('dungeon/storyboard:generateScenarioStoryboard', err);
  }
}

/** A world campaign's opening, once pass 1 has stocked the starting town. Never throws, and skips a campaign that has
 * one already (generation resumes call it again).
 * shortcut: not a resumable gen step, so an API restart mid-call leaves the campaign without one — make it a step if that bites. */
export async function generateWorldStoryboard(campaignId: string, source: WorldSource, config: AppConfig): Promise<void> {
  try {
    if (!imageFeatureOn(config, 'storyboardImages') || !imageGenerator(config, 'storyboardImages')) return;
    if (await getScenarioStoryboard(campaignId)) return;
    await saveCampaignFilm(campaignId, worldPack(source), config);
  } catch (err) {
    logError('dungeon/storyboard:generateWorldStoryboard', err);
  }
}
