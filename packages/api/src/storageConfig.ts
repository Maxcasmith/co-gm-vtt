import path from 'path';
import { LLM_STUB } from './providers/stub.ts';
import type { AppConfig, AiWorkflow, ApiKeys, ImageFeature, ImageTier, CustomProvider, ModelTier, TextFeature, PlotHook, PuzzleTemplate, GenreTileMap, GenreCategoryMap, CampaignGenre, MaterialCategory, PropCatalogue, CreatureCatalogue } from 'shared';
import { logError } from './logger.ts';
import { getTextStore } from './storage/index.ts';
import { localTextStore } from './storage/local.ts';
import { PROPS_DIR } from './storage.ts';

const CONFIG_KEY = 'config.json';
// Always the local disk, never STORAGE_TEXT_BACKEND — custom providers point at the machine's own
// LAN servers and are a desktop-only feature.
const CUSTOM_PROVIDERS_KEY = 'custom-providers.json';
const PLOT_HOOKS_KEY = 'plot-hooks.json';
const PUZZLE_TEMPLATES_KEY = 'puzzle-templates.json';
const GENRE_TILE_MAP_KEY = 'genre-tile-map.json';
const PROP_CATALOGUE_KEY = 'prop-catalogue.json';
const CREATURE_CATALOGUE_KEY = 'creature-catalogue.json';


const NARRATIVE_FEATURES: TextFeature[] = [
  'campaignConcepts', 'dungeonPremise', 'dungeonScenarioSynopsis', 'backstoryGeneration', 'backstoryCheck', 'worldLoreSync', 'storyboardCaptions',
  'nemesisGeneration', 'dmBrief', 'questGeneration', 'dmChatResponse', 'sessionTriage', 'sessionRecap', 'tagEffectProcessing', 'plotHookNormalize', 'puzzleNormalize', 'puzzleSolver', 'puzzleClues', 'puzzleDesign',
  'actionClassifier', 'wandJudge', 'dungeonDirector', 'dungeonEpilogue', 'dungeonAdaptation', 'dungeonStory', 'dmBlend',
];
const WORLD_AND_COMBAT_FEATURES: TextFeature[] = [
  'worldGeneration', 'worldFrame', 'worldSeed', 'worldLore', 'dungeonGeneration', 'worldStateAdvance', 'genreClassification',
  'combatNarration', 'encounterGeneration', 'improvisedResolution', 'roomDescription', 'combatSides',
  'compendium',
];

const DEFAULT_CONFIG: AppConfig = {
  customProviders: [],
  workflows: [
    { id: 'default-story', name: 'Story & DM', type: 'text', enabled: true, models: [{ provider: 'claude', model: 'claude-sonnet-4-6' }], features: NARRATIVE_FEATURES },
    { id: 'default-combat', name: 'Combat & World', type: 'text', enabled: true, models: [{ provider: 'openai', model: 'gpt-4o-mini' }], features: WORLD_AND_COMBAT_FEATURES },
  ],
  apiKeys:  { openai: '', anthropic: '', deepseek: '', kimi: '', qwen: '' },
  dmBatchWindowSeconds: 2,
  enabledSources: ['homebrew'], // our own material is on by default; the SRD always is
  devSkipSessionProcessing: false,
  devTestWorlds: false,
  devSkipBackstoryIntegration: false,
  devSkipArt: false,
};

// Legacy config.json (pre-workflows) used `tiers`/`tasks` instead of `workflows`.
// Converts the old two-chain shape into the two equivalent default workflows above.
function migrateLegacyConfig(raw: Record<string, unknown>): AppConfig {
  const tiers = raw.tiers as { light: ModelTier[]; thinking: ModelTier[] };
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    workflows: [
      { id: 'default-story', name: 'Story & DM', type: 'text', enabled: true, models: tiers.thinking, features: NARRATIVE_FEATURES },
      { id: 'default-combat', name: 'Combat & World', type: 'text', enabled: true, models: tiers.light, features: WORLD_AND_COMBAT_FEATURES },
    ],
  } as AppConfig;
}

// Narration used to be its own `narration: { model, voice }` block (model 'none' | 'browser' | a TTS
// model id). It's an audio workflow now; an old block becomes one, and is dropped on the next save.
export function migrateNarration(config: AppConfig & { narration?: { model: string; voice: string } }): AppConfig {
  const { narration, ...rest } = config;
  if (!narration || narration.model === 'none' || rest.workflows.some(w => w.type === 'audio')) return rest;
  const voice = narration.model === 'browser'
    ? { provider: 'browser' as const }
    : { provider: 'openai' as const, model: 'gpt-4o-mini-tts' as const, voice: narration.voice };
  return { ...rest, workflows: [...rest.workflows, { id: 'default-narration', name: 'Narration', type: 'audio', enabled: true, voices: [voice], features: ['dmNarration'] }] };
}

// Image generation used to be four `image: { generate* }` toggles in Settings. It's an image workflow now: an old block
// becomes one with a feature per toggle that was on, plus coverArt (its dev toggle stays the override, so it acts as it
// did), and is dropped on the next save.
// Image workflows saved before they had a chain drew with OpenAI's default model — which is what they get.
const OPENAI_IMAGE_TIER: ImageTier = { provider: 'openai', model: 'gpt-image-2' };

const IMAGE_TOGGLES: [string, ImageFeature][] = [
  ['generateTilesets', 'tilesets'], ['generateStoryboard', 'storyboardImages'], ['generateBestiaryPortraits', 'bestiaryPortraits'], ['generatePropImages', 'propImages'],
];
export function migrateImage(config: AppConfig & { image?: Record<string, unknown> }): AppConfig {
  const { image, ...rest } = config;
  if (!image || rest.workflows.some(w => w.type === 'image')) return rest;
  const features: ImageFeature[] = [...IMAGE_TOGGLES.filter(([key]) => image[key] === true).map(([, f]) => f), 'coverArt'];
  return { ...rest, workflows: [...rest.workflows, { id: 'default-images', name: 'Images', type: 'image', enabled: true, models: [OPENAI_IMAGE_TIER], features }] };
}

// Cover art used to need its own dev toggle (`devCoverArt`); it's just the coverArt image feature now, and the dev
// toggle is Skip art generation. A config that had it off keeps getting none: coverArt is unticked, once, and the old
// field is dropped on the next save.
export function migrateCoverArt(config: AppConfig & { devCoverArt?: boolean }): AppConfig {
  const { devCoverArt, ...rest } = config;
  if (devCoverArt !== false) return rest;
  return { ...rest, workflows: rest.workflows.map(w => w.type === 'image' ? { ...w, features: w.features.filter(f => f !== 'coverArt') } : w) };
}

/** SaaS reads provider keys from env only — they're never written to the config store or sent to a browser.
 * Desktop keeps them in config.json, entered through Settings. */
export const keysFromEnv = () => process.env.DEPLOY_TARGET === 'saas';

function envApiKeys(): ApiKeys {
  return {
    openai: process.env.OPENAI_API_KEY ?? '',
    anthropic: process.env.ANTHROPIC_API_KEY ?? '',
    deepseek: process.env.DEEPSEEK_API_KEY ?? '',
    kimi: process.env.KIMI_API_KEY ?? '',
    qwen: process.env.QWEN_API_KEY ?? '',
  };
}

// The admin panel used to unlock with a shared `adminPassword` kept here; it unlocks with the license owner's
// account password now (adminAuth.ts). An old config's value is dropped on read, and so off disk on the next save.
function dropAdminPassword(config: AppConfig & { adminPassword?: string }): AppConfig {
  const { adminPassword: _old, ...rest } = config;
  return rest;
}

export async function getConfig(): Promise<AppConfig> {
  const config = { ...await readConfig(), customProviders: await readCustomProviders() };
  // LLM_STUB stands in for text models only — image, TTS and describe calls read the keys straight
  // off config, so a stub run gets none: nothing paid can fire, whatever the local config holds.
  if (LLM_STUB) return { ...config, apiKeys: DEFAULT_CONFIG.apiKeys };
  return keysFromEnv() ? { ...config, apiKeys: envApiKeys() } : config;
}

async function readConfig(): Promise<AppConfig> {
  try {
    const raw = await getTextStore().get(CONFIG_KEY);
    if (raw === null) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if ('tiers' in parsed && !('workflows' in parsed)) return dropAdminPassword(migrateCoverArt(migrateImage(migrateNarration(migrateLegacyConfig(parsed)))));
    // Workflows saved before the text/audio split carry no `type` — they were all text.
    // Image workflows saved before image chains had no `models` — they drew with OpenAI's default model.
    const workflows = ((parsed.workflows ?? DEFAULT_CONFIG.workflows) as AiWorkflow[]).map(w => ({ ...w, type: w.type ?? 'text', ...(w.type === 'image' && !Array.isArray(w.models) ? { models: [OPENAI_IMAGE_TIER] } : {}) }) as AiWorkflow);
    return dropAdminPassword(migrateCoverArt(migrateImage(migrateNarration({ ...DEFAULT_CONFIG, ...parsed, workflows } as AppConfig))));
  } catch (err) {
    logError('storage:getConfig', err);
    return DEFAULT_CONFIG;
  }
}

export async function saveConfig(config: AppConfig): Promise<void> {
  const { customProviders: _local, ...rest } = config;
  const stored = keysFromEnv() ? { ...rest, apiKeys: DEFAULT_CONFIG.apiKeys } : rest;
  await getTextStore().put(CONFIG_KEY, JSON.stringify(stored, null, 2));
}

export async function readCustomProviders(): Promise<CustomProvider[]> {
  if (keysFromEnv()) return [];
  try {
    const raw = await localTextStore.get(CUSTOM_PROVIDERS_KEY);
    return raw === null ? [] : (JSON.parse(raw) as CustomProvider[]);
  } catch (err) {
    logError('storage:readCustomProviders', err);
    return [];
  }
}

export async function writeCustomProviders(providers: CustomProvider[]): Promise<void> {
  await localTextStore.put(CUSTOM_PROVIDERS_KEY, JSON.stringify(providers, null, 2));
}

// Global pool, not per-campaign — same single-document shape as config.json above.
export async function readPlotHooks(): Promise<PlotHook[]> {
  try {
    const raw = await getTextStore().get(PLOT_HOOKS_KEY);
    return raw === null ? [] : (JSON.parse(raw) as PlotHook[]);
  } catch (err) {
    logError('storage:readPlotHooks', err);
    return [];
  }
}

export async function writePlotHooks(hooks: PlotHook[]): Promise<void> {
  await getTextStore().put(PLOT_HOOKS_KEY, JSON.stringify(hooks, null, 2));
}

// The puzzle pool — global like the plot hooks (dungeon/puzzlePool.ts).
export async function readPuzzleTemplates(): Promise<PuzzleTemplate[]> {
  try {
    const raw = await getTextStore().get(PUZZLE_TEMPLATES_KEY);
    return raw === null ? [] : (JSON.parse(raw) as PuzzleTemplate[]);
  } catch (err) {
    logError('storage:readPuzzleTemplates', err);
    return [];
  }
}

export async function writePuzzleTemplates(templates: PuzzleTemplate[]): Promise<void> {
  await getTextStore().put(PUZZLE_TEMPLATES_KEY, JSON.stringify(templates, null, 2));
}

// Pre-setting/tone genres were a flat string. Old 'horror' campaigns were overwhelmingly modern-era
// (gaslit towns, survival horror), so that's where they land.
const LEGACY_GENRES: Record<string, CampaignGenre> = {
  fantasy: { setting: 'fantasy', tone: 'standard' },
  horror: { setting: 'modern', tone: 'horror' },
  'sci-fi': { setting: 'scifi', tone: 'standard' },
};

export function migrateLegacyGenre(genre: unknown): CampaignGenre | undefined {
  if (typeof genre === 'string') return LEGACY_GENRES[genre];
  return genre && typeof genre === 'object' ? (genre as CampaignGenre) : undefined;
}

// Legacy materials filed under a generic category before tile/carpet/linoleum/asphalt existed.
function legacyCategory(key: string, category: MaterialCategory): MaterialCategory {
  if (/tile|mosaic/.test(key)) return 'tile';
  if (/carpet/.test(key)) return 'carpet';
  if (/linoleum/.test(key)) return 'linoleum';
  if (/asphalt/.test(key)) return 'asphalt';
  return category;
}

// Legacy shape was genre -> category -> key -> path string. Detected by leaf type, since
// 'fantasy' is a valid top-level key in both shapes. Read-time only (S3 copies may still be
// legacy); the next record writes the new shape back.
export function migrateLegacyTileMap(raw: Record<string, unknown>): GenreTileMap {
  const isLegacy = Object.values(raw).some(categories =>
    Object.values((categories ?? {}) as Record<string, unknown>).some(keys =>
      Object.values((keys ?? {}) as Record<string, unknown>).some(v => typeof v === 'string')));
  if (!isLegacy) return raw as GenreTileMap;

  const map: GenreTileMap = {};
  for (const [legacyGenre, categories] of Object.entries(raw as Record<string, Record<string, Record<string, string>>>)) {
    const genre = LEGACY_GENRES[legacyGenre];
    if (!genre) continue;
    const bucket: GenreCategoryMap = map[genre.setting]?.[genre.tone] ?? {};
    for (const [category, keys] of Object.entries(categories ?? {})) {
      for (const [key, tilePath] of Object.entries(keys ?? {})) {
        const cat = legacyCategory(key, category as MaterialCategory);
        bucket[cat] = { ...(bucket[cat] ?? {}), [key]: { path: tilePath } };
      }
    }
    map[genre.setting] = { ...(map[genre.setting] ?? {}), [genre.tone]: bucket };
  }
  return map;
}

// App-wide (not per-campaign), same single-document shape as plot hooks above — setting -> tone ->
// material category -> key -> tile folder + description. See dungeon/tilesets.ts (write side, on
// every successful generation) and dungeon/genreTiles.ts (read side, narrows what's offered to
// the room-material LLM call to what's already available for this campaign's genre).
export async function readGenreTileMap(): Promise<GenreTileMap> {
  try {
    const raw = await getTextStore().get(GENRE_TILE_MAP_KEY);
    return raw === null ? {} : migrateLegacyTileMap(JSON.parse(raw) as Record<string, unknown>);
  } catch (err) {
    logError('storage:readGenreTileMap', err);
    return {};
  }
}

export async function writeGenreTileMap(map: GenreTileMap): Promise<void> {
  await getTextStore().put(GENRE_TILE_MAP_KEY, JSON.stringify(map, null, 2));
}

// Props' equivalent of the tile map above — setting -> tone -> prop category -> noun -> sprite
// folder. Deliberately a separate document rather than another branch of the tile map: the two
// have different axes (material category vs prop category) and different write cadences, and
// merging them would mean every prop sprite rewriting the tile document.
//
// No legacy migration: the flat pre-catalogue sprites under PROPS_DIR/<slug>/ are NOT readable
// through this, on purpose. They were drawn at a three-quarter angle the new pipeline has moved
// off, so silently reusing them would mix two art styles inside one room. They stay on disk,
// untouched and unreferenced, until deliberately cleared.
export async function readPropCatalogue(): Promise<PropCatalogue> {
  try {
    const raw = await getTextStore().get(PROP_CATALOGUE_KEY);
    return raw === null ? {} : (JSON.parse(raw) as PropCatalogue);
  } catch (err) {
    logError('storage:readPropCatalogue', err);
    return {};
  }
}

export async function writePropCatalogue(catalogue: PropCatalogue): Promise<void> {
  await getTextStore().put(PROP_CATALOGUE_KEY, JSON.stringify(catalogue, null, 2));
}

// Same document lifecycle as the prop catalogue above — see api/dungeon/creatureCatalogue.ts, the
// only writer (it serializes its read-modify-write so concurrent encounters can't drop each other's
// new templates).
export async function readCreatureCatalogue(): Promise<CreatureCatalogue> {
  try {
    const raw = await getTextStore().get(CREATURE_CATALOGUE_KEY);
    return raw === null ? {} : (JSON.parse(raw) as CreatureCatalogue);
  } catch (err) {
    logError('storage:readCreatureCatalogue', err);
    return {};
  }
}

export async function writeCreatureCatalogue(catalogue: CreatureCatalogue): Promise<void> {
  await getTextStore().put(CREATURE_CATALOGUE_KEY, JSON.stringify(catalogue, null, 2));
}
