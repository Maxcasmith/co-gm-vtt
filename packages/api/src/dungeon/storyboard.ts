import path from 'path';
import sharp from 'sharp';
import type { AppConfig, Character, CharacterStoryboard, ScenarioStoryboard, StoryboardQueuePayload } from 'shared';
import { CAMPAIGNS_DIR, getConfig, writeCharacterImage, writeCampaignImage, getCharacterStoryboard, getScenarioStoryboard, getWorldMeta, listCharacters } from '../storage.ts';
import { getMediaStore } from '../storage/index.ts';
import { describeImage } from '../providers/openai.ts';
import { imageGenerator, type ImageGenerator } from '@/providers/imageChain.ts';
import { getFeatureProvider, imageFeatureOn } from '../providers/index.ts';
import { buildStoryboardPrompt, buildStoryboardBeatsPrompt, buildScenarioStoryboardPrompt, buildScenarioStoryboardBeatsPrompt, buildWorldStoryboardPrompt, buildWorldStoryboardBeatsPrompt } from '../session-processor/imagePrompts.ts';
import type { StoryboardSubject, StoryboardBeat, ScenarioStoryboardSubject, WorldStoryboardSubject } from '../session-processor/imagePrompts.ts';
import { logError } from '../logger.ts';

const COLS = 3;
const ROWS = 2;
export const SLIDE_COUNT = COLS * ROWS;

// Explicit atlas size, requested outright. Old bug (confirmed live, "stretched, bad quality"
// slides): no explicit size was requested, the prompt never told the model any pixel dimensions,
// and the crop math then force-stretched whatever came back onto an unrelated target. Now the
// requested size, the prompt's stated dimensions, and the crop math are all the same numbers.
// 3x2 grid of 16:9 cells = 8:3 overall — inside gpt-image-2's 3:1 aspect and 8.3MP limits.
const ATLAS_W = 3840, ATLAS_H = 1440;
const TILE_W = ATLAS_W / COLS, TILE_H = ATLAS_H / ROWS; // 1280 x 720 — exact 16:9 per cell too

// Scenario (dungeon-crawl cold open) storyboards use a smaller 2x2 grid, not the 3x2 character
// grid above — one scenario slideshow per campaign plays before every party member's own. Character
// storyboards are untouched by this — separate consts, not a shared COLS/ROWS made variable.
const SCENARIO_COLS = 2, SCENARIO_ROWS = 2;
export const SCENARIO_SLIDE_COUNT = SCENARIO_COLS * SCENARIO_ROWS;
const SCENARIO_ATLAS_W = 2560, SCENARIO_ATLAS_H = 1440; // exact 16:9 overall

function slideUrl(campaignId: string, charId: string, n: number): string {
  return `/api/campaigns/${campaignId}/party/${charId}/storyboard/${n}`;
}

export function scenarioSlideUrl(campaignId: string, n: number): string {
  return `/api/campaigns/${campaignId}/scenario-storyboard/${n}`;
}

export function parseStoryboardBeats(raw: string, count: number): StoryboardBeat[] {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const parsed = JSON.parse(cleaned) as unknown;
  const valid = Array.isArray(parsed) && parsed.length === count && parsed.every(
    (b): b is StoryboardBeat => !!b && typeof b === 'object' && typeof (b as StoryboardBeat).visual === 'string' && typeof (b as StoryboardBeat).narration === 'string',
  );
  if (!valid) {
    throw new Error(`expected ${count} {visual, narration} beat objects, got ${JSON.stringify(parsed).slice(0, 200)}`);
  }
  return parsed as StoryboardBeat[];
}

async function describeAppearance(subject: StoryboardSubject, portraitBuffer: Buffer | null, apiKey: string): Promise<string> {
  // The player's own words lead — the portrait fills in what they didn't describe.
  const written = subject.appearance?.trim();
  const fallback = written || [subject.species, subject.class].filter(Boolean).join(' ') || 'an adventurer';
  // The portrait is read by OpenAI vision only; with no OpenAI key (a local image server) the written words carry it.
  if (!portraitBuffer || !apiKey) return fallback;
  try {
    const described = await describeImage(portraitBuffer.toString('base64'), apiKey);
    return written ? `${written}\nFrom the portrait: ${described}` : described;
  } catch (err) {
    logError('dungeon/storyboard:describeAppearance', err);
    return fallback;
  }
}

export interface StoryboardSlideResult {
  buffer: Buffer;
  caption: string;
}

export interface StoryboardPipelineResult {
  slides: StoryboardSlideResult[];
}

function logStep(label: string, body: string): void {
  console.log(`[storyboard] ${label}:\n${body}`);
}

// The reusable core: portrait appearance → ONE beats-extraction call (backstory condensed into
// exactly SLIDE_COUNT distinct visual/narration pairs) → image atlas built from those same beats,
// with the portrait itself sent as a reference image so likeness and art style carry over →
// slice into SLIDE_COUNT cells at the fixed TILE_W x TILE_H computed above. Beats extraction must finish
// before the image call, since the image prompt is built from its output — no longer run in
// parallel with a separate caption call the way this used to work. That separate call (each
// independently condensing the same raw backstory) is exactly what caused redundant slides and
// captions that described something other than what the panel actually showed: two independent
// reads of the same source material landing on different beats. One read, split once, shared by
// both the image prompt and the captions, fixes both.
export async function runStoryboardPipeline(
  subject: StoryboardSubject,
  portraitBuffer: Buffer | null,
  config: AppConfig,
  onProgress?: (message: string) => void,
): Promise<StoryboardPipelineResult> {
  const generate = imageGenerator(config, 'storyboardImages');
  if (!generate) throw new Error('No image model available');

  const backstory = subject.backstory ?? '';
  logStep(`backstory input for "${subject.name}" (${backstory.length} chars)`, backstory.slice(0, 2400));

  onProgress?.('Describing portrait appearance…');
  const appearanceDescription = await describeAppearance(subject, portraitBuffer, config.apiKeys.openai);
  logStep('appearance description', appearanceDescription);

  onProgress?.('Extracting key story beats…');
  const beatsRaw = await getFeatureProvider(config, 'storyboardCaptions').complete(buildStoryboardBeatsPrompt(subject, SLIDE_COUNT));
  const beats = parseStoryboardBeats(beatsRaw, SLIDE_COUNT);
  logStep('beats extracted', beats.map((b, i) => `  ${i + 1}. visual: ${b.visual}\n     narration: ${b.narration}`).join('\n'));

  const imagePrompt = buildStoryboardPrompt(subject, appearanceDescription, beats.map(b => b.visual), !!portraitBuffer, COLS, ROWS, ATLAS_W, ATLAS_H, TILE_W, TILE_H);
  logStep('image prompt sent', imagePrompt);

  onProgress?.('Requesting storyboard atlas…');
  logStep('portrait reference', portraitBuffer ? `attached (${portraitBuffer.length} bytes) — /images/edits` : 'NONE — text-only /images/generations fallback');
  const size = `${ATLAS_W}x${ATLAS_H}`;
  const rawAtlas = await generate({ prompt: imagePrompt, size, reference: portraitBuffer ?? undefined });
  const rawMeta = await sharp(rawAtlas).metadata();
  logStep('atlas received', `${rawMeta.width}x${rawMeta.height} (${rawMeta.format})`);

  onProgress?.('Cropping atlas into slides…');
  // Force-resized to the exact requested size before cropping — same "whatever size the model
  // actually returned, resize to a deterministic target" step every atlas pipeline uses, since the
  // API doesn't reliably return the exact requested pixel count. Not tilesets.ts's computeGridRects
  // — it hard-assumes square tiles, which would crop these 16:9 panels. Once resized to the atlas
  // size requested above, cols/rows divide evenly — no clamping or mismatch is possible here.
  const atlas = await sharp(rawAtlas).resize(ATLAS_W, ATLAS_H, { fit: 'fill' }).toBuffer();

  const slides = await Promise.all(beats.map(async (beat, i) => {
    const col = i % COLS, row = Math.floor(i / COLS);
    const buffer = await sharp(atlas)
      .extract({ left: col * TILE_W, top: row * TILE_H, width: TILE_W, height: TILE_H })
      .jpeg()
      .toBuffer();
    return { buffer, caption: beat.narration };
  }));

  logStep('final captions', slides.map((s, i) => `  ${i + 1}. ${s.caption}`).join('\n'));

  return { slides };
}

// Fire-and-forget, called right after character creation — same contract as syncCharacterToWorldLore:
// runs after the response is already sent, gated on the settings toggle, never throws out to the caller.
export async function generateCharacterStoryboard(campaignId: string, character: Character): Promise<void> {
  try {
    const config = await getConfig();
    if (!imageFeatureOn(config, 'storyboardImages')) return;
    if (!imageGenerator(config, 'storyboardImages') || !character.backstory?.trim()) return;

    // portraitPath is campaign-relative (party/<id>/portrait.jpg) — the campaign id segment is
    // required. It used to be missing, so every portrait read came back null and every storyboard
    // silently fell back to the text-only, hardcoded-style path.
    const portraitBuffer = await getMediaStore().get(path.join(CAMPAIGNS_DIR, campaignId, character.portraitPath));
    const { slides: results } = await runStoryboardPipeline(character, portraitBuffer, config);

    const slides = await Promise.all(results.map(async ({ buffer, caption }, i) => {
      const n = i + 1;
      await writeCharacterImage(campaignId, character.id, `storyboard_slide_${n}.jpg`, buffer);
      return { url: slideUrl(campaignId, character.id, n), caption };
    }));

    const manifest: CharacterStoryboard = { characterId: character.id, slides, generatedAt: new Date().toISOString() };
    await writeCharacterImage(campaignId, character.id, 'storyboard.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  } catch (err) {
    logError('dungeon/storyboard:generateCharacterStoryboard', err);
  }
}

// Ordered oldest-created-first, so the opening-session slideshow plays characters in the order
// their players joined the campaign. Only characters with a fully generated storyboard are
// included — one still generating (or never generated) is silently skipped, not blocked on.
// The campaign entry (a crawl's scenario or a world campaign's world), when present, always plays
// first — the cold open for the situation itself, before any one character's own backstory — and
// the cover art, when there is one, plays last. Both are nameless entries: the client shows its
// "meet our heroes" card where a nameless entry hands over to a named one.
export async function getStoryboardQueue(campaignId: string): Promise<StoryboardQueuePayload> {
  const characters = await listCharacters(campaignId);
  characters.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const [scenario, meta, characterEntries] = await Promise.all([
    getScenarioStoryboard(campaignId),
    getWorldMeta(campaignId),
    Promise.all(characters.map(async character => {
      const storyboard = await getCharacterStoryboard(campaignId, character.id);
      if (!storyboard || storyboard.slides.length !== SLIDE_COUNT) return null;
      return { characterId: character.id, characterName: character.name, slides: storyboard.slides, ...(character.voice ? { voice: character.voice } : {}) };
    })),
  ]);

  const entries = characterEntries.filter((e): e is NonNullable<typeof e> => e !== null);
  // A crawl's scenario boards or a world campaign's world boards — the slide count says which.
  if (scenario && (scenario.slides.length === SCENARIO_SLIDE_COUNT || scenario.slides.length === SLIDE_COUNT)) {
    entries.unshift({ characterId: 'scenario', characterName: '', slides: scenario.slides });
  }
  // The campaign's cover art closes the sequence — only after something else played.
  if (entries.length && meta?.cover) {
    entries.push({ characterId: 'cover', characterName: '', slides: [{ url: `/api/campaigns/${campaignId}/cover`, caption: '' }] });
  }

  return { entries };
}

// The campaign-level boards (a crawl's scenario, a world campaign's tour of its world): the same
// beats-then-image two-pass pipeline and crop math as runStoryboardPipeline, but no portrait or
// appearance step — the party doesn't exist yet. Both prompt pairs keep the party off screen, which
// is what makes this safe to run before any character has been created.
interface BoardGrid { cols: number; rows: number; atlasW: number; atlasH: number }
const SCENARIO_GRID: BoardGrid = { cols: SCENARIO_COLS, rows: SCENARIO_ROWS, atlasW: SCENARIO_ATLAS_W, atlasH: SCENARIO_ATLAS_H };
const WORLD_GRID: BoardGrid = { cols: COLS, rows: ROWS, atlasW: ATLAS_W, atlasH: ATLAS_H };

async function runCampaignBoardPipeline(
  label: string,
  beatsPrompt: string,
  imagePrompt: (visuals: string[], cols: number, rows: number, atlasW: number, atlasH: number, tileW: number, tileH: number) => string,
  { cols, rows, atlasW, atlasH }: BoardGrid,
  config: AppConfig,
  onProgress?: (message: string) => void,
): Promise<StoryboardPipelineResult> {
  const generate = imageGenerator(config, 'storyboardImages');
  if (!generate) throw new Error('No image model available');
  const count = cols * rows, tileW = atlasW / cols, tileH = atlasH / rows;

  onProgress?.(`Extracting key ${label} beats…`);
  const beatsRaw = await getFeatureProvider(config, 'storyboardCaptions').complete(beatsPrompt);
  const beats = parseStoryboardBeats(beatsRaw, count);
  logStep('beats extracted', beats.map((b, i) => `  ${i + 1}. visual: ${b.visual}\n     narration: ${b.narration}`).join('\n'));

  const prompt = imagePrompt(beats.map(b => b.visual), cols, rows, atlasW, atlasH, tileW, tileH);
  logStep('image prompt sent', prompt);

  onProgress?.(`Requesting ${label} storyboard atlas…`);
  const rawAtlas = await generate({ prompt, size: `${atlasW}x${atlasH}` });
  const rawMeta = await sharp(rawAtlas).metadata();
  logStep('atlas received', `${rawMeta.width}x${rawMeta.height} (${rawMeta.format})`);

  onProgress?.('Cropping atlas into slides…');
  const atlas = await sharp(rawAtlas).resize(atlasW, atlasH, { fit: 'fill' }).toBuffer();

  const slides = await Promise.all(beats.map(async (beat, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const buffer = await sharp(atlas)
      .extract({ left: col * tileW, top: row * tileH, width: tileW, height: tileH })
      .jpeg()
      .toBuffer();
    return { buffer, caption: beat.narration };
  }));

  logStep('final captions', slides.map((s, i) => `  ${i + 1}. ${s.caption}`).join('\n'));

  return { slides };
}

export function runScenarioStoryboardPipeline(subject: ScenarioStoryboardSubject, config: AppConfig, onProgress?: (message: string) => void): Promise<StoryboardPipelineResult> {
  logStep(`synopsis input for "${subject.title}" (${subject.synopsis.length} chars)`, subject.synopsis.slice(0, 2400));
  return runCampaignBoardPipeline('scenario', buildScenarioStoryboardBeatsPrompt(subject, SCENARIO_SLIDE_COUNT),
    (...grid) => buildScenarioStoryboardPrompt(subject, ...grid), SCENARIO_GRID, config, onProgress);
}

export function runWorldStoryboardPipeline(subject: WorldStoryboardSubject, config: AppConfig, onProgress?: (message: string) => void): Promise<StoryboardPipelineResult> {
  logStep(`world input for "${subject.title}" (${subject.synopsis.length} chars)`, subject.synopsis.slice(0, 3000));
  return runCampaignBoardPipeline('world', buildWorldStoryboardBeatsPrompt(subject, SLIDE_COUNT),
    (...grid) => buildWorldStoryboardPrompt(subject, ...grid), WORLD_GRID, config, onProgress);
}

/** Writes a campaign-level storyboard's slides and manifest (scenario-storyboard.json — a crawl's
 * scenario or a world campaign's world; a campaign is only ever one of the two). */
async function saveCampaignBoards(campaignId: string, { slides: results }: StoryboardPipelineResult): Promise<void> {
  const slides = await Promise.all(results.map(async ({ buffer, caption }, i) => {
    const n = i + 1;
    await writeCampaignImage(campaignId, `scenario-storyboard_slide_${n}.jpg`, buffer);
    return { url: scenarioSlideUrl(campaignId, n), caption };
  }));
  const manifest: ScenarioStoryboard = { slides, generatedAt: new Date().toISOString() };
  await writeCampaignImage(campaignId, 'scenario-storyboard.json', Buffer.from(JSON.stringify(manifest, null, 2)));
}

// Kicked off in parallel with the dungeon manifest at campaign-creation time (see routes/campaigns.ts's
// dungeon-crawl branch) — never throws out to the caller, so the route can `await` this directly as
// its "is the checklist item done" signal without needing its own try/catch around it.
export async function generateScenarioStoryboard(campaignId: string, title: string, synopsis: string, config: AppConfig): Promise<void> {
  try {
    if (!imageFeatureOn(config, 'storyboardImages') || !imageGenerator(config, 'storyboardImages')) return;
    await saveCampaignBoards(campaignId, await runScenarioStoryboardPipeline({ title, synopsis }, config));
  } catch (err) {
    logError('dungeon/storyboard:generateScenarioStoryboard', err);
  }
}

/** World campaigns: the world-intro boards, fired alongside the cover art once pass 1 has the world.
 * Never throws, and skips a campaign that already has them (generation resumes call it again).
 * shortcut: not a resumable gen step, so an API restart mid-call leaves the campaign without them — make it a step if that bites. */
export async function generateWorldStoryboard(campaignId: string, subject: WorldStoryboardSubject, config: AppConfig): Promise<void> {
  try {
    if (!imageFeatureOn(config, 'storyboardImages') || !imageGenerator(config, 'storyboardImages')) return;
    if (await getScenarioStoryboard(campaignId)) return;
    await saveCampaignBoards(campaignId, await runWorldStoryboardPipeline(subject, config));
  } catch (err) {
    logError('dungeon/storyboard:generateWorldStoryboard', err);
  }
}
