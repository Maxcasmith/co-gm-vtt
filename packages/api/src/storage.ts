import path from 'path';
import { LLM_STUB } from './providers/stub.ts';
import { randomUUID } from 'crypto';
import type { AppConfig, AiWorkflow, ApiKeys, CustomProvider, ModelTier, TextFeature, Campaign, WorldMeta, Character, ChatPayload, NotePayload, BattleMap, WorldState, WorldActor, EnemyStatBlock, Dungeon, SessionManifest, Quest, NemesisRecord, CharacterStoryboard, ScenarioStoryboard, HouseRules, PlotHook, ActivePlotArc, Goal, GenreTileMap, GenreCategoryMap, CampaignGenre, MaterialCategory, PartyGroups, PropCatalogue, CreatureCatalogue, TownMap, WorldMapState, Temperament, StoryEnding } from 'shared';
import { cleanTemperament, DEFAULT_HOUSE_RULES, slugifyTheme, grantComponentPouch, randomCalendarStart, seededRandom, skyAt, type CalendarStart, type Sky } from 'shared';
import { Encounter } from './domain/encounter.ts';
import { renderDungeonAscii } from './dungeon/index.ts';
import { serialized } from './dungeon/creatureCatalogue.ts';
import { logError } from './logger.ts';
import { mirrorDir, outsideMirror } from './storage/mirror.ts';
import { getTextStore, getMediaStore, STORAGE_ROOT } from './storage/index.ts';
import { localTextStore } from './storage/local.ts';

// Local-disk-only, install-level state (the license cache) that never becomes part of a campaign
// a player downloads/uploads — deliberately kept off the TextStore/MediaStore abstraction. See
// licenses/licenseFile.ts, the only other direct consumer of STORAGE_DIR.
export const STORAGE_DIR = STORAGE_ROOT;
const CONFIG_KEY = 'config.json';
// Always the local disk, never STORAGE_TEXT_BACKEND — custom providers point at the machine's own
// LAN servers and are a desktop-only feature.
const CUSTOM_PROVIDERS_KEY = 'custom-providers.json';
const PLOT_HOOKS_KEY = 'plot-hooks.json';
const GENRE_TILE_MAP_KEY = 'genre-tile-map.json';
const PROP_CATALOGUE_KEY = 'prop-catalogue.json';
const CREATURE_CATALOGUE_KEY = 'creature-catalogue.json';

// Key prefixes for the TextStore/MediaStore abstraction below — same relative shape the old
// flat on-disk layout always used, now backend-agnostic (local disk, S3, or RDS depending on
// STORAGE_TEXT_BACKEND/STORAGE_MEDIA_BACKEND).
export const CAMPAIGNS_DIR = 'campaigns';
export const PREMADE_DIR   = 'premade';
export const TILESETS_DIR  = 'tilesets';
export const CREATURES_DIR = 'creatures';
export const PROPS_DIR      = 'props';
export const ICONS_DIR      = 'icons';

const NARRATIVE_FEATURES: TextFeature[] = [
  'campaignConcepts', 'dungeonPremise', 'dungeonScenarioSynopsis', 'backstoryGeneration', 'backstoryCheck', 'worldLoreSync', 'storyboardCaptions',
  'nemesisGeneration', 'dmBrief', 'questGeneration', 'dmChatResponse', 'sessionTriage', 'sessionRecap', 'tagEffectProcessing', 'plotHookNormalize',
  'actionClassifier', 'dungeonDirector', 'dungeonEpilogue', 'dungeonAdaptation', 'dungeonStory',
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
  image:    { generateTilesets: false, generateStoryboard: false, generateBestiaryPortraits: false, generatePropImages: false },
  adminPassword: '',
  dmBatchWindowSeconds: 2,
  devSkipSessionProcessing: false,
  devTestWorlds: false,
  devSkipBackstoryIntegration: false,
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
    if ('tiers' in parsed && !('workflows' in parsed)) return migrateNarration(migrateLegacyConfig(parsed));
    // Workflows saved before the text/audio split carry no `type` — they were all text.
    const workflows = ((parsed.workflows ?? DEFAULT_CONFIG.workflows) as AiWorkflow[]).map(w => ({ ...w, type: w.type ?? 'text' }) as AiWorkflow);
    return migrateNarration({ ...DEFAULT_CONFIG, ...parsed, workflows } as AppConfig);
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

export async function writeCampaignFile(slug: string, filename: string, content: string): Promise<void> {
  await getTextStore().put(path.join(campaignDir(slug), filename), content);
}

/** worldVariables.json — play flags kept out of world.json, which some writers replace whole (a flag
 * there can be lost to a stale copy). Play: never in the saved adventure. */
export interface WorldVariables {
  /** The starting town's `seal` part was read back and says what it should (worldGen.ts confirmSealNote). */
  sealNoteConfirmed?: boolean;
}

export async function readWorldVariables(slug: string): Promise<WorldVariables> {
  const raw = await readCampaignFile(slug, 'worldVariables.json');
  return raw ? JSON.parse(raw) as WorldVariables : {};
}

/** Read-modify-write of worldVariables.json, one at a time per campaign. */
export async function updateWorldVariables(slug: string, mutate: (vars: WorldVariables) => void): Promise<void> {
  await outsideMirror(() => campaignWriteQueue(slug, 'worldVariables.json')(async () => {
    const vars = await readWorldVariables(slug);
    mutate(vars);
    await writeCampaignFile(slug, 'worldVariables.json', JSON.stringify(vars, null, 2));
  }));
}

/** Read-modify-write of a campaign file, one at a time per file — for files more than one writer
 * appends to (world.md: the background world passes and character lore sync). */
export async function updateCampaignFile(slug: string, filename: string, mutate: (current: string | null) => string): Promise<void> {
  await outsideMirror(() => campaignWriteQueue(slug, filename)(async () => {
    await writeCampaignFile(slug, filename, mutate(await readCampaignFile(slug, filename)));
  }));
  await mirrorUpdate(filename, raw => mutate(raw));
}

/** Inside a generation run, a read-modify-write is applied to the saved adventure's own copy of the
 * file — never the campaign's result, which can hold play (storage/mirror.ts). */
async function mirrorUpdate(filename: string, mutate: (current: string | null) => string | null): Promise<void> {
  const dir = mirrorDir();
  if (!dir) return;
  const key = path.join(dir, filename);
  await campaignWriteQueue(dir, filename)(() => outsideMirror(async () => {
    const next = mutate(await getTextStore().get(key));
    if (next !== null) await getTextStore().put(key, next);
  }));
}

export async function getWorldMeta(slug: string): Promise<WorldMeta | null> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'world.json'));
    if (raw === null) return null;
    const { genre, ...meta } = JSON.parse(raw) as WorldMeta;
    const migrated = migrateLegacyGenre(genre);
    return migrated ? { ...meta, genre: migrated } : meta;
  } catch (err) {
    logError('storage:getWorldMeta', err);
    return null;
  }
}

export async function writeWorldMeta(slug: string, meta: WorldMeta): Promise<void> {
  await writeCampaignFile(slug, 'world.json', JSON.stringify(meta, null, 2));
}

/** Read-modify-write world.json, one at a time per campaign (writers that don't go through here can
 * still race it — see serialized()). No-op when the campaign has no world.json. */
export async function updateWorldMeta(slug: string, mutate: (meta: WorldMeta) => void, generated = false): Promise<void> {
  const write = () => campaignWriteQueue(slug, 'world')(async () => {
    const meta = await getWorldMeta(slug);
    if (!meta) return;
    mutate(meta);
    await writeWorldMeta(slug, meta);
  });
  // world.json after creation is play (the seal, worldGenSeen, generating) — never mirrored, unless
  // it's `generated` content its saved adventure needs too (a crawl's synopsis, the genre).
  await (generated ? write() : outsideMirror(write));
}

export async function getHouseRules(slug: string): Promise<HouseRules> {
  const meta = await getWorldMeta(slug);
  // Merged, not ??: a campaign saved before a rule existed has houseRules without that field.
  return { ...DEFAULT_HOUSE_RULES, ...meta?.houseRules };
}

export async function listCampaigns(): Promise<Campaign[]> {
  const names = await getTextStore().list(CAMPAIGNS_DIR);
  const results = await Promise.all(
    names.map(async name => {
      const meta = await getWorldMeta(name);
      if (!meta) return null; // skip entries without world.json (e.g. stray upload dirs)
      const campaign: Campaign = { id: name, name: meta.name, type: meta.type };
      if (meta.concept !== undefined) campaign.concept = meta.concept;
      if (meta.tags !== undefined) campaign.tags = meta.tags;
      if (meta.scenarioSynopsis !== undefined) campaign.scenarioSynopsis = meta.scenarioSynopsis;
      if (meta.partySize !== undefined) campaign.partySize = meta.partySize;
      if (meta.testWorld) campaign.testWorld = true;
      const worldStatus = await readWorldStatus(name, meta);
      if (worldStatus) campaign.worldStatus = worldStatus;
      if (meta.type === 'dungeon-crawl' && await readCampaignFile(name, 'ending.json')) campaign.finished = true;
      return campaign;
    })
  );
  return results.filter((r): r is Campaign => r !== null);
}

/** A generated game's build (Campaign.worldStatus): red while it isn't playable yet, then for a
 * campaign yellow until worldgen.json is done, then green until a session starts. Games from
 * before background generation have no worldgen.json / crawlgen.json and count as ready. */
export async function readWorldStatus(slug: string, meta: WorldMeta): Promise<Campaign['worldStatus']> {
  if (meta.generating) return meta.generating.error ? 'failed' : 'pending';
  if (meta.worldGenSeen) return undefined;
  if (meta.type === 'dungeon-crawl') return (await readCampaignFile(slug, 'crawlgen.json')) ? 'ready' : undefined;
  if (meta.type !== 'campaign') return undefined;
  const raw = await readCampaignFile(slug, 'worldgen.json');
  // ponytail: parses the whole worldgen.json (100KB+ on a big world) per list call; keep `done` in world.json if the 15s poll shows up.
  return raw && !(JSON.parse(raw) as { done?: boolean }).done ? 'building' : 'ready';
}

/** Why a campaign can't be deleted right now, or null. Its game is still generating — and its saved
 * adventure with it (storage/mirror.ts) — so it stays until generation is done or has failed. */
export async function campaignDeleteBlocker(slug: string): Promise<string | null> {
  const meta = await getWorldMeta(slug);
  const status = meta && await readWorldStatus(slug, meta);
  return status === 'pending' || status === 'building'
    ? 'This world is still being generated — it can be deleted once it\'s finished.'
    : null;
}

export function campaignDir(slug: string): string {
  return path.join(CAMPAIGNS_DIR, slug);
}

export function partyDir(slug: string, charId: string): string {
  return path.join(CAMPAIGNS_DIR, slug, 'party', charId);
}

export async function writeCharacter(slug: string, charId: string, data: Character): Promise<void> {
  await getTextStore().put(path.join(partyDir(slug, charId), 'character.json'), JSON.stringify(data, null, 2));
}

export async function getCharacter(slug: string, charId: string): Promise<Character | null> {
  try {
    const raw = await getTextStore().get(path.join(partyDir(slug, charId), 'character.json'));
    // Read-time repair (same as migrateLegacyGenre): characters made before spell components were
    // enforced get an empty Component Pouch so their spells aren't suddenly blocked. Persists on
    // the next updateCharacter.
    return raw === null ? null : grantComponentPouch(JSON.parse(raw) as Character, []);
  } catch (err) {
    logError('storage:getCharacter', err);
    return null;
  }
}

// Concurrent tag effects / requests can each read-modify-write the same character.json;
// without serializing, the slower write silently clobbers the faster one's changes.
const characterLocks = new Map<string, Promise<unknown>>();

export async function updateCharacter(
  slug: string, charId: string, updater: (char: Character) => Character,
): Promise<Character | null> {
  const key = `${slug}/${charId}`;
  const run = (characterLocks.get(key) ?? Promise.resolve()).then(async () => {
    const char = await getCharacter(slug, charId);
    if (!char) return null;
    const updated = updater(char);
    await writeCharacter(slug, charId, updated);
    return updated;
  });
  characterLocks.set(key, run.catch(err => logError('storage:updateCharacter:lock', err)));
  return run;
}

/** The living party by default — a dead character sits out fights, rests, XP and the rest of play.
 * `includeDead` adds this session's dead/permadead (still group members, still shown on the HUD).
 * Buried characters are never listed. */
export async function listCharacters(slug: string, opts?: { includeDead?: boolean }): Promise<Character[]> {
  return (await allCharacters(slug)).filter(c => isListed(c, !!opts?.includeDead));
}

/** The Memorial: everyone gone for good who carries a death record (deaths from before it existed don't). */
export async function listFallen(slug: string): Promise<Character[]> {
  return (await allCharacters(slug)).filter(c => (c.deathState === 'permadead' || c.deathState === 'buried') && c.death);
}

async function allCharacters(slug: string): Promise<Character[]> {
  const ids = await getTextStore().list(path.join(CAMPAIGNS_DIR, slug, 'party'));
  const chars = await Promise.all(ids.map(id => getCharacter(slug, id)));
  return chars.filter((c): c is Character => c !== null);
}

export function isListed(c: Character, includeDead: boolean): boolean {
  return !c.deathState || (includeDead && c.deathState !== 'buried');
}

export async function readChatLog(slug: string): Promise<ChatPayload[]> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'chat.json'));
    return raw === null ? [] : (JSON.parse(raw) as ChatPayload[]);
  } catch (err) {
    logError('storage:readChatLog', err);
    return [];
  }
}

export async function appendChatLog(slug: string, message: ChatPayload): Promise<void> {
  const log = await readChatLog(slug);
  log.push(message);
  await writeCampaignFile(slug, 'chat.json', JSON.stringify(log, null, 2));
}

export async function readNotes(slug: string): Promise<NotePayload[]> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'notes.json'));
    return raw === null ? [] : (JSON.parse(raw) as NotePayload[]);
  } catch (err) {
    logError('storage:readNotes', err);
    return [];
  }
}

// Queued per campaign — two notes added back to back would otherwise both read the old list and
// the second write would drop the first.
export async function appendNote(slug: string, note: NotePayload): Promise<void> {
  await campaignWriteQueue(slug, 'notes')(async () => {
    const notes = await readNotes(slug);
    notes.push(note);
    await writeCampaignFile(slug, 'notes.json', JSON.stringify(notes, null, 2));
  });
}

export async function writeCharacterImage(slug: string, charId: string, filename: string, data: Buffer): Promise<void> {
  await getMediaStore().put(path.join(partyDir(slug, charId), filename), data);
}

export async function getCharacterStoryboard(slug: string, charId: string): Promise<CharacterStoryboard | null> {
  const raw = await getTextStore().get(path.join(partyDir(slug, charId), 'storyboard.json'));
  return raw === null ? null : (JSON.parse(raw) as CharacterStoryboard);
}

// Campaign-root equivalent of writeCharacterImage — for images that belong to the campaign itself
// rather than any one character (currently just the scenario storyboard's atlas slides).
export async function writeCampaignImage(slug: string, filename: string, data: Buffer): Promise<void> {
  await getMediaStore().put(path.join(campaignDir(slug), filename), data);
}

export async function getScenarioStoryboard(slug: string): Promise<ScenarioStoryboard | null> {
  const raw = await getTextStore().get(path.join(campaignDir(slug), 'scenario-storyboard.json'));
  return raw === null ? null : (JSON.parse(raw) as ScenarioStoryboard);
}

// ── Entities ─────────────────────────────────────────────────────────────────
// Each entity is a folder of parts (entities/<type>/<slug>/<part>.md), one part per writer, so a
// background world pass, a DM tag and session-end triage never overwrite each other's text.
// readEntity joins the parts; a caller that only wants some of them names them.

/** Known parts, in the order readEntity joins them. Any other .md part follows alphabetically. */
/** `interactions` — an NPC's per-conversation memory (session-processor/npcDigest.ts); `relationships` —
 * an NPC's score per party member (`NPC_REL` tags). Each has one writer, and session triage only reads them.
 * `seal` — the starting town's alone: it's sealed, then that it isn't (worldGen.ts). Play, never
 * mirrored into the saved adventure. */
/** `inventory` — what an NPC is carrying, a "## Carrying" list (PICKED_UP_* / ITEM_REMOVE tags aimed at them). */
export const ENTITY_PARTS = ['profile', 'background', 'current-state', 'notes', 'interactions', 'relationships', 'inventory', 'seal', 'missive-board'] as const;
export type EntityPart = typeof ENTITY_PARTS[number];

const entityDir = (slug: string, type: string, entitySlug: string) => path.join(CAMPAIGNS_DIR, slug, 'entities', type, entitySlug);

export async function listEntitySlugs(slug: string, type: string): Promise<string[]> {
  const names = await getTextStore().list(path.join(CAMPAIGNS_DIR, slug, 'entities', type));
  return names.filter(n => !n.includes('.'));
}

/** The entity's parts joined into one document, or null when it has none. `parts` limits it to those. */
export async function readEntity(slug: string, type: string, entitySlug: string, parts?: string[]): Promise<string | null> {
  try {
    const dir = entityDir(slug, type, entitySlug);
    const onDisk = (await getTextStore().list(dir)).filter(n => n.endsWith('.md')).map(n => n.slice(0, -3));
    const known: string[] = [...ENTITY_PARTS];
    const ordered = [...known.filter(p => onDisk.includes(p)), ...onDisk.filter(p => !known.includes(p)).sort()]
      .filter(p => !parts || parts.includes(p));
    const texts = await Promise.all(ordered.map(p => getTextStore().get(path.join(dir, `${p}.md`))));
    const joined = texts.filter(t => t?.trim()).map(t => t!.trim()).join('\n\n');
    return joined || null;
  } catch (err) {
    logError('storage:readEntity', err);
    return null;
  }
}

export async function writeEntityPart(slug: string, type: string, entitySlug: string, part: EntityPart, content: string): Promise<void> {
  await getTextStore().put(path.join(entityDir(slug, type, entitySlug), `${part}.md`), content);
}

/** Adds one bullet to the entity's notes part, one write at a time per entity. `heading` starts a
 * missing notes part ("## Observed" for people, "## Scene Notes" for places). */
export async function appendEntityNotes(slug: string, type: string, entitySlug: string, line: string, heading: string): Promise<void> {
  const key = path.join(entityDir(slug, type, entitySlug), 'notes.md');
  await campaignWriteQueue(slug, key)(async () => {
    const current = await getTextStore().get(key);
    await getTextStore().put(key, `${(current ?? `${heading}\n`).trimEnd()}\n- ${line.trim()}\n`);
  });
}

/** Read-modify-write one part, one at a time per entity part. `mutate` gets the current text ('' when
 * the part doesn't exist yet) and returns the new text. */
export async function updateEntityPart(slug: string, type: string, entitySlug: string, part: EntityPart, mutate: (current: string) => string): Promise<void> {
  const key = path.join(entityDir(slug, type, entitySlug), `${part}.md`);
  await campaignWriteQueue(slug, key)(async () => {
    await getTextStore().put(key, mutate((await getTextStore().get(key)) ?? ''));
  });
}

/** An NPC's temperament (recruit.ts): its own temperament.json, never one of the .md parts readEntity joins into the
 * DM's context — the numbers are the rules', not the narrator's. Null when it has none yet. */
export async function readNpcTemperament(slug: string, npcSlug: string): Promise<Temperament | null> {
  const raw = await getTextStore().get(path.join(entityDir(slug, 'npc', npcSlug), 'temperament.json'));
  return raw ? cleanTemperament(JSON.parse(raw)) ?? null : null;
}

export async function writeNpcTemperament(slug: string, npcSlug: string, t: Temperament): Promise<void> {
  await getTextStore().put(path.join(entityDir(slug, 'npc', npcSlug), 'temperament.json'), JSON.stringify(t, null, 2));
}

/** Bookkeeping about an entity that never joins into its text (like quests.json). */
export interface EntityMeta { lastDigestAt?: number }

export async function readEntityMeta(slug: string, type: string, entitySlug: string): Promise<EntityMeta> {
  const raw = await getTextStore().get(path.join(entityDir(slug, type, entitySlug), 'meta.json'));
  return raw ? JSON.parse(raw) as EntityMeta : {};
}

export async function updateEntityMeta(slug: string, type: string, entitySlug: string, mutate: (meta: EntityMeta) => void): Promise<void> {
  const key = path.join(entityDir(slug, type, entitySlug), 'meta.json');
  await campaignWriteQueue(slug, key)(async () => {
    const meta = await readEntityMeta(slug, type, entitySlug);
    mutate(meta);
    await getTextStore().put(key, JSON.stringify(meta));
  });
}

/** Quest ids hooked on this entity (entities/<type>/<slug>/quests.json) — never joined into its text. */
export async function readEntityQuestIds(slug: string, type: string, entitySlug: string): Promise<string[]> {
  const raw = await getTextStore().get(path.join(entityDir(slug, type, entitySlug), 'quests.json'));
  return raw ? JSON.parse(raw) as string[] : [];
}

export async function addEntityQuestId(slug: string, type: string, entitySlug: string, questId: string): Promise<void> {
  const key = path.join(entityDir(slug, type, entitySlug), 'quests.json');
  await campaignWriteQueue(slug, key)(async () => {
    const ids = await readEntityQuestIds(slug, type, entitySlug);
    if (!ids.includes(questId)) await getTextStore().put(key, JSON.stringify([...ids, questId]));
  });
}

export async function listPremadeMaps(): Promise<string[]> {
  const names = await getMediaStore().list(PREMADE_DIR);
  return names.filter(f => f.endsWith('.jpg')).map(f => f.replace(/\.jpg$/, ''));
}

export async function saveMap(slug: string, mapId: string, buffer: Buffer): Promise<void> {
  await getMediaStore().put(path.join(CAMPAIGNS_DIR, slug, 'maps', `${mapId}.jpg`), buffer);
}

export async function appendMapIndex(slug: string, entry: BattleMap): Promise<void> {
  const indexKey = path.join(CAMPAIGNS_DIR, slug, 'maps', 'index.json');
  let index: BattleMap[] = [];
  try {
    const raw = await getTextStore().get(indexKey);
    if (raw !== null) index = JSON.parse(raw) as BattleMap[];
  } catch (err) { logError('storage:appendMapIndex', err); }
  index.push(entry);
  await getTextStore().put(indexKey, JSON.stringify(index, null, 2));
}

export async function listMaps(slug: string): Promise<BattleMap[]> {
  try {
    const raw = await getTextStore().get(path.join(CAMPAIGNS_DIR, slug, 'maps', 'index.json'));
    return raw === null ? [] : (JSON.parse(raw) as BattleMap[]);
  } catch (err) {
    logError('storage:listMaps', err);
    return [];
  }
}

// One file per fight (encounters/<id>.json) — a campaign can have several running at once.
export async function saveEncounter(slug: string, encounter: Encounter): Promise<void> {
  await writeCampaignFile(slug, `encounters/${encounter.id}.json`, JSON.stringify(encounter.toJSON(), null, 2));
}

/** Every fight saved for the campaign, plus a legacy single encounter.json (pre-Party-Groups saves) if it still holds enemies. */
export async function loadEncounters(slug: string): Promise<Encounter[]> {
  const out: Encounter[] = [];
  try {
    const dir = path.join(campaignDir(slug), 'encounters');
    // .json only: without the filter any stray file here (a backup, an editor swap file) is parsed
    // as a record and loads as a duplicate.
    for (const name of (await getTextStore().list(dir)).filter(n => n.endsWith('.json'))) {
      const raw = await getTextStore().get(path.join(dir, name));
      if (raw !== null) out.push(Encounter.fromJSON(JSON.parse(raw)));
    }
    const legacy = await getTextStore().get(path.join(campaignDir(slug), 'encounter.json'));
    if (legacy !== null) out.push(Encounter.fromJSON(JSON.parse(legacy)));
  } catch (err) {
    logError('storage:loadEncounters', err);
  }
  return out;
}

export async function clearEncounter(slug: string, encounter: Encounter): Promise<void> {
  try {
    const key = path.join(campaignDir(slug), 'encounters', `${encounter.id}.json`);
    if (await getTextStore().exists(key)) await getTextStore().delete(key);
    const legacy = path.join(campaignDir(slug), 'encounter.json');
    if (await getTextStore().exists(legacy)) await getTextStore().delete(legacy);
  } catch (err) { logError('storage:clearEncounter', err); }
}

export async function readWorldState(slug: string): Promise<WorldState | null> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'world-state.json'));
    if (raw === null) return null;
    const state = JSON.parse(raw) as WorldState;
    await migrateLegacyWorldActors(slug, state);
    return state;
  } catch (err) { logError('storage:readWorldState', err); return null; }
}

export async function writeWorldState(slug: string, state: WorldState): Promise<void> {
  await writeCampaignFile(slug, 'world-state.json', JSON.stringify(state, null, 2));
}

// Old world-state.json shape embedded each antagonist's goal/milestones directly on WorldActor;
// goal-tracking now lives in goals.json (shared with player goals — see types/goals.ts), so an
// actor loaded with its legacy `ultimateGoal` field gets split into a Goal record + slim
// WorldActor here, once, transparently. No separate migration script needed.
async function migrateLegacyWorldActors(slug: string, state: WorldState): Promise<void> {
  type LegacyActor = WorldActor & {
    ultimateGoal?: string; totalDays?: number; daysElapsed?: number;
    milestones?: Array<{ day: number; description: string; completed: boolean; completedOnDay?: number }>;
  };
  const legacy = (state.actors as LegacyActor[]).filter(a => a.ultimateGoal !== undefined);
  if (!legacy.length) return;

  const goals = await readGoals(slug);
  const now = new Date().toISOString();
  for (const actor of legacy) {
    const goalId = randomUUID();
    goals.push({
      id: goalId,
      ownerType: actor.type,
      ownerId: actor.id,
      tier: 'long',
      description: actor.ultimateGoal!,
      status: actor.status === 'succeeded' ? 'succeeded' : 'active',
      milestones: (actor.milestones ?? []).map(m => ({
        id: randomUUID(), description: m.description, completed: m.completed, day: m.day,
        ...(m.completedOnDay !== undefined ? { completedOnDay: m.completedOnDay } : {}),
      })),
      createdAt: now,
      ...(actor.totalDays !== undefined ? { totalDays: actor.totalDays } : {}),
      ...(actor.daysElapsed !== undefined ? { daysElapsed: actor.daysElapsed } : {}),
    });
    actor.goalId = goalId;
    delete actor.ultimateGoal;
    delete actor.totalDays;
    delete actor.daysElapsed;
    delete actor.milestones;
  }
  await writeGoals(slug, goals);
  await writeCampaignFile(slug, 'world-state.json', JSON.stringify(state, null, 2));
}

export async function readGoals(slug: string): Promise<Goal[]> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'goals.json'));
    return raw === null ? [] : (JSON.parse(raw) as Goal[]);
  } catch (err) { logError('storage:readGoals', err); return []; }
}

export async function writeGoals(slug: string, goals: Goal[]): Promise<void> {
  await writeCampaignFile(slug, 'goals.json', JSON.stringify(goals, null, 2));
}

export async function readCampaignFile(slug: string, filename: string): Promise<string | null> {
  try {
    return await getTextStore().get(path.join(campaignDir(slug), filename));
  } catch (err) { logError('storage:readCampaignFile', err); return null; }
}

/** How a finished dungeon crawl ended (session.ts threads_resolved) — the Hall of Fame reads it. Null until it has. */
export async function readEnding(slug: string): Promise<StoryEnding | null> {
  const raw = await readCampaignFile(slug, 'ending.json');
  return raw ? JSON.parse(raw) as StoryEnding : null;
}

export async function writeEnding(slug: string, ending: StoryEnding): Promise<void> {
  await writeCampaignFile(slug, 'ending.json', JSON.stringify(ending, null, 2));
}

/** Everyone still alive in the party — the heroes a finished campaign's Hall of Fame lists. */
export async function listSurvivors(slug: string): Promise<Character[]> {
  return (await allCharacters(slug)).filter(c => !c.deathState);
}

export async function loadPartyAllies(slug: string): Promise<EnemyStatBlock[]> {
  try {
    const raw = await getTextStore().get(path.join(CAMPAIGNS_DIR, slug, 'party-allies.json'));
    return raw === null ? [] : (JSON.parse(raw) as EnemyStatBlock[]);
  } catch (err) { logError('storage:loadPartyAllies', err); return []; }
}

export async function savePartyAllies(slug: string, allies: EnemyStatBlock[]): Promise<void> {
  await getTextStore().put(path.join(CAMPAIGNS_DIR, slug, 'party-allies.json'), JSON.stringify(allies, null, 2));
}

/** Drops one ally from the saved party roster — a summon that is gone for good. */
export async function removePartyAlly(slug: string, allyId: string): Promise<void> {
  const allies = await loadPartyAllies(slug);
  if (allies.some(a => a.id === allyId)) await savePartyAllies(slug, allies.filter(a => a.id !== allyId));
}

// One file per dungeon (dungeons/<id>.json) — a campaign can have several loaded at once.
export async function saveDungeon(slug: string, dungeon: Dungeon): Promise<void> {
  await writeCampaignFile(slug, `dungeons/${dungeon.id}.json`, JSON.stringify(dungeon, null, 2));
}

// Written once per generation (not on every entity-discover save) — a snapshot of the freshly
// generated layout to compare across regenerations while debugging the generator.
export async function saveDungeonAscii(slug: string, dungeon: Dungeon): Promise<void> {
  await writeCampaignFile(slug, 'dungeon.ascii.txt', renderDungeonAscii(dungeon));
}

/** Every dungeon saved for the campaign, plus a legacy single dungeon.json (pre-step-15 saves). */
export async function loadDungeons(slug: string): Promise<Dungeon[]> {
  const out: Dungeon[] = [];
  try {
    const dir = path.join(campaignDir(slug), 'dungeons');
    // .json only: without the filter any stray file here (a backup, an editor swap file) is parsed
    // as a record and loads as a duplicate.
    for (const name of (await getTextStore().list(dir)).filter(n => n.endsWith('.json'))) {
      const raw = await getTextStore().get(path.join(dir, name));
      if (raw !== null) out.push(JSON.parse(raw) as Dungeon);
    }
    const legacy = await getTextStore().get(path.join(campaignDir(slug), 'dungeon.json'));
    if (legacy !== null) {
      const d = JSON.parse(legacy) as Dungeon;
      if (!out.some(o => o.id === d.id)) out.push(d);
    }
  } catch (err) { logError('storage:loadDungeons', err); }
  return out;
}

/**
 * Real (non-arena) dungeons the campaign has stored, newest-visited last. These survive the party
 * leaving (see effects.ts's dungeon_exit) so a return visit re-opens the same place — this is what
 * the DM prompt lists as "already visited" and what a reopen tag resolves against.
 */
export async function listVisitedDungeons(slug: string): Promise<Dungeon[]> {
  return (await loadDungeons(slug)).filter(d => !d.arena);
}

/**
 * The stored dungeon a reopen tag is naming, or null. Matched on slugified name because the only
 * handle the model has is the location name it wrote — it will not reproduce casing or punctuation
 * reliably. A miss is safe: the caller generates a new dungeon, which is what happened every time
 * before any of this existed.
 */
export async function findVisitedDungeonByName(slug: string, name: string): Promise<Dungeon | null> {
  const wanted = slugifyTheme(name);
  if (!wanted) return null;
  const matches = (await listVisitedDungeons(slug)).filter(d => slugifyTheme(d.name) === wanted);
  return matches[matches.length - 1] ?? null;
}

/**
 * The furnished arena last fought on at a scene location (`arenas/<location>.json`) — props, floor
 * art and layout, no creatures or positions. A fresh open-world fight at the same location opens
 * a copy of it instead of generating a new one (dungeon/runtime.ts openArena).
 */
export async function readLocationArena(slug: string, location: string): Promise<Dungeon | null> {
  const raw = await readCampaignFile(slug, `arenas/${location}.json`);
  return raw === null ? null : JSON.parse(raw) as Dungeon;
}

export async function saveLocationArena(slug: string, location: string, arena: Dungeon): Promise<void> {
  const layout: Dungeon = { ...arena, entities: arena.entities.filter(e => e.type !== 'creature'), positions: {} };
  delete layout.occupants;
  await writeCampaignFile(slug, `arenas/${location}.json`, JSON.stringify(layout, null, 2));
}

/** Every saved location arena — resource GC counts their tilesets and prop art as in use. */
export async function loadLocationArenas(slug: string): Promise<Dungeon[]> {
  const dir = path.join(campaignDir(slug), 'arenas');
  const out: Dungeon[] = [];
  try {
    for (const name of (await getTextStore().list(dir)).filter(n => n.endsWith('.json'))) {
      const raw = await getTextStore().get(path.join(dir, name));
      if (raw !== null) out.push(JSON.parse(raw) as Dungeon);
    }
  } catch (err) { logError('storage:loadLocationArenas', err); }
  return out;
}

/** Deletes one dungeon — and a legacy dungeon.json, which only ever held the campaign's one dungeon. */
export async function clearDungeon(slug: string, dungeonId: string): Promise<void> {
  const key = path.join(campaignDir(slug), 'dungeons', `${dungeonId}.json`);
  if (await getTextStore().exists(key)) await getTextStore().delete(key);
  const legacy = path.join(campaignDir(slug), 'dungeon.json');
  if (await getTextStore().exists(legacy)) await getTextStore().delete(legacy);
}

export async function readManifest(slug: string): Promise<SessionManifest | null> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'manifest.json'));
    return raw === null ? null : (JSON.parse(raw) as SessionManifest);
  } catch (err) { logError('storage:readManifest', err); return null; }
}

export async function writeManifest(slug: string, manifest: SessionManifest): Promise<void> {
  await writeCampaignFile(slug, 'manifest.json', JSON.stringify(manifest, null, 2));
}

/** A campaign's calendar. One from before the calendar gets a date seeded off its id — the same one every time, nothing written. */
export function calendarOf(cid: string, manifest: SessionManifest | null): CalendarStart {
  return manifest?.calendar ?? randomCalendarStart(seededRandom(cid));
}

/** The campaign's sky now (shared climate.ts) — what the client draws and shows, worked out the same way. */
export function skyOf(cid: string, manifest: SessionManifest | null): Sky {
  return skyAt(cid, calendarOf(cid, manifest), manifest?.worldTimeSecs ?? 43200);
}

export function emptyManifest(): SessionManifest {
  return { currentLocation: null, npcs: [], factions: [], connectedZones: [], updatedAt: new Date().toISOString(), act: 1, worldTimeSecs: 43200, calendar: randomCalendarStart(Math.random), sessionsPlayed: 0 };
}

export async function readNemeses(slug: string): Promise<NemesisRecord[]> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'nemeses.json'));
    return raw === null ? [] : (JSON.parse(raw) as NemesisRecord[]);
  } catch (err) { logError('storage:readNemeses', err); return []; }
}

export async function writeNemeses(slug: string, records: NemesisRecord[]): Promise<void> {
  await writeCampaignFile(slug, 'nemeses.json', JSON.stringify(records, null, 2));
}

export async function readPartyGroups(slug: string): Promise<PartyGroups | null> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'groups.json'));
    return raw === null ? null : (JSON.parse(raw) as PartyGroups);
  } catch (err) { logError('storage:readPartyGroups', err); return null; }
}

export async function writePartyGroups(slug: string, groups: PartyGroups): Promise<void> {
  await writeCampaignFile(slug, 'groups.json', JSON.stringify(groups, null, 2));
}

// ── Quests ───────────────────────────────────────────────────────────────────
// One file per quest, filed under its status: quests/<status>/<id>.json. A world holds thousands of
// undiscovered hooks, so nothing reads them wholesale — the DM gets the ones hooked on the scene's
// location and NPCs (entity quests.json), and players only ever see open and resolved ones.

export const QUEST_STATUSES: readonly Quest['status'][] = ['undiscovered', 'open', 'resolved'];
/** What players can see — the quest log, toasts and map panels. */
export const VISIBLE_QUEST_STATUSES: readonly Quest['status'][] = ['open', 'resolved'];

const questKey = (slug: string, status: Quest['status'], id: string) => path.join(campaignDir(slug), 'quests', status, `${id}.json`);

/** Quest ids filed under `status` — names only, no file reads. */
export async function listQuestIds(slug: string, status: Quest['status']): Promise<string[]> {
  const names = await getTextStore().list(path.join(campaignDir(slug), 'quests', status));
  return names.filter(n => n.endsWith('.json')).map(n => n.slice(0, -5));
}

export async function readQuest(slug: string, id: string): Promise<Quest | null> {
  for (const status of QUEST_STATUSES) {
    const raw = await getTextStore().get(questKey(slug, status, id));
    if (raw !== null) return JSON.parse(raw) as Quest;
  }
  return null;
}

export async function readQuestsById(slug: string, ids: string[]): Promise<Quest[]> {
  return (await Promise.all([...new Set(ids)].map(id => readQuest(slug, id)))).filter(q => q !== null);
}

/** Every quest filed under the given statuses. Never pass 'undiscovered' on a per-turn path. */
export async function readQuests(slug: string, statuses: readonly Quest['status'][]): Promise<Quest[]> {
  try {
    const perStatus = await Promise.all(statuses.map(async status => {
      const ids = await listQuestIds(slug, status);
      const raws = await Promise.all(ids.map(id => getTextStore().get(questKey(slug, status, id))));
      return raws.filter(r => r !== null).map(r => JSON.parse(r) as Quest);
    }));
    return perStatus.flat().sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  } catch (err) { logError('storage:readQuests', err); return []; }
}

/** Writes each quest to its status folder, moving it out of any other (a status change is a move),
 * and hooks a new one onto its related NPC and location so the DM can find it from the scene.
 * Upsert only — a quest not passed is left alone. */
export async function upsertQuests(slug: string, quests: Quest[]): Promise<void> {
  await Promise.all(quests.map(q => campaignWriteQueue(slug, `quest:${q.id}`)(async () => {
    await getTextStore().put(questKey(slug, q.status, q.id), JSON.stringify(q, null, 2));
    await Promise.all(QUEST_STATUSES.filter(s => s !== q.status).map(s => getTextStore().delete(questKey(slug, s, q.id))));
    if (q.relatedNpc) await addEntityQuestId(slug, 'npc', q.relatedNpc, q.id);
    if (q.relatedLocation) await addEntityQuestId(slug, 'location', q.relatedLocation, q.id);
  })));
}

// ── World map (map.json) ─────────────────────────────────────────────────────
// Kept out of the location .md files on purpose: session-end resolveEntity rewrites those whole
// (session-processor/index.ts), so any placement stored there would be dropped. Null for campaigns
// created before the hex map existed — see the Laterbase ("only new campaigns get one").

export async function readWorldMap(slug: string): Promise<WorldMapState | null> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'map.json'));
    return raw === null ? null : (JSON.parse(raw) as WorldMapState);
  } catch (err) { logError('storage:readWorldMap', err); return null; }
}

export async function writeWorldMap(slug: string, map: WorldMapState): Promise<void> {
  await writeCampaignFile(slug, 'map.json', JSON.stringify(map, null, 2));
}

const writeQueues = new Map<string, ReturnType<typeof serialized>>();
/** One read-modify-write at a time per campaign file. See serialized() for the in-process ceiling. */
function campaignWriteQueue(slug: string, file: string): ReturnType<typeof serialized> {
  const key = `${slug}:${file}`;
  let queue = writeQueues.get(key);
  if (!queue) writeQueues.set(key, queue = serialized());
  return queue;
}

/** Read-modify-write of map.json, one at a time per campaign — travel and DM tags both write it.
 * No-op (returns null) for a campaign without a map. */
export async function updateWorldMap<T>(slug: string, mutate: (map: WorldMapState) => T): Promise<T | null> {
  const result = await outsideMirror(() => campaignWriteQueue(slug, 'map')(async () => {
    const map = await readWorldMap(slug);
    if (!map) return null;
    const result = mutate(map);
    await writeWorldMap(slug, map);
    return { result };
  }));
  // The saved adventure's map gets the same change on its own copy — never the party's moves.
  await mirrorUpdate('map.json', raw => {
    if (raw === null) return null;
    const map = JSON.parse(raw) as WorldMapState;
    mutate(map);
    return JSON.stringify(map, null, 2);
  });
  return result ? result.result : null;
}

// ── Town maps (town-maps/<settlement>.json) ──────────────────────────────────
// Saved whole once laid out (townMap.ts), so a town never changes under the players even if the
// layout code does.

const townMapFile = (town: string) => `town-maps/${town}.json`;

/** Read-modify-write of one settlement's town map, one at a time per town. Writes only when the
 * result differs (it's read on every map broadcast). `mutate` gets null before the first layout. */
export async function updateTownMap(slug: string, town: string, mutate: (current: TownMap | null) => Promise<TownMap | null>): Promise<TownMap | null> {
  return campaignWriteQueue(slug, townMapFile(town))(async () => {
    const raw = await readCampaignFile(slug, townMapFile(town));
    const next = await mutate(raw === null ? null : (JSON.parse(raw) as TownMap));
    if (next && JSON.stringify(next) !== raw) await writeCampaignFile(slug, townMapFile(town), JSON.stringify(next));
    return next;
  });
}

/** Loose match key for a place name: case, punctuation, a leading "the", and anything after the
 * first comma ("The Sooted Swan, Spindle Row" → "sooted-swan") are ignored. Apostrophes slugify
 * the same way existing entity slugs did ("Widow's" → "widow-s"), so old files still match. */
export function placeNameKey(name: string): string {
  return slugify(name.split(',')[0]!).replace(/^the-/, '');
}

/**
 * The slug a location name should be written to: an existing location whose name, slug, or a
 * recorded alias matches loosely (placeNameKey), else the name's own slug. Every location write
 * goes through this so a place the DM calls by a slightly different name doesn't fork into a
 * second file (CLAUDE-README.md: "Location entities can fork instead of getting renamed").
 * ponytail: two genuinely different places that differ only after a comma ("Mill Bottom, East" /
 * "Mill Bottom, West") merge — add a stricter match if a campaign ever needs that.
 */
export async function resolveLocationSlug(slug: string, name: string): Promise<string> {
  const exact = slugify(name);
  const [existing, map] = await Promise.all([listEntitySlugs(slug, 'location'), readWorldMap(slug)]);
  if (existing.includes(exact)) return exact;
  const key = placeNameKey(name);
  const bySlug = existing.find(s => placeNameKey(s) === key);
  if (bySlug) return bySlug;
  const byMap = Object.entries(map?.locations ?? {})
    .find(([, l]) => [l.name, ...l.aliases].some(n => placeNameKey(n) === key));
  return byMap?.[0] ?? exact;
}

// A campaign's in-progress plot hooks — only the current beat of each is ever exposed as a real
// quest (see plotArcs.ts's advancePlotArc); the rest live only here until their turn comes.
export async function readPlotArcs(slug: string): Promise<ActivePlotArc[]> {
  try {
    const raw = await getTextStore().get(path.join(campaignDir(slug), 'plot-arcs.json'));
    return raw === null ? [] : (JSON.parse(raw) as ActivePlotArc[]);
  } catch (err) { logError('storage:readPlotArcs', err); return []; }
}

export async function writePlotArcs(slug: string, arcs: ActivePlotArc[]): Promise<void> {
  await writeCampaignFile(slug, 'plot-arcs.json', JSON.stringify(arcs, null, 2));
}

// Records that a pool hook has been committed to a campaign — checked at selection time so the
// same hook is never picked for a campaign twice while (or after) it's already running there.
export async function markPlotHookUsed(hookId: string, campaignId: string): Promise<void> {
  const hooks = await readPlotHooks();
  const hook = hooks.find(h => h.id === hookId);
  if (!hook) return;
  hook.usedIn.push({ campaignId, usedAt: new Date().toISOString() });
  await writePlotHooks(hooks);
}

// Parse [[NPC:slug]], [[Location:slug]], [[Faction:slug]] links from entity file content.
const slugify = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function parseEntityLinks(content: string): { npcs: string[]; locations: string[]; factions: string[] } {
  const npcs      = [...content.matchAll(/\[\[NPC:([^\]]+)\]\]/g)].map(m => slugify(m[1]!));
  const locations = [...content.matchAll(/\[\[Location:([^\]]+)\]\]/g)].map(m => slugify(m[1]!));
  const factions  = [...content.matchAll(/\[\[Faction:([^\]]+)\]\]/g)].map(m => slugify(m[1]!));
  return { npcs, locations, factions };
}

export async function archiveChatLog(slug: string): Promise<void> {
  const chatKey = path.join(campaignDir(slug), 'chat.json');
  const sessionsDir = path.join(campaignDir(slug), 'sessions');
  try {
    const raw = await getTextStore().get(chatKey);
    if (raw !== null) {
      const date = new Date().toISOString().slice(0, 10);
      const existing = await getTextStore().list(sessionsDir);
      const count = existing.filter(f => f.startsWith(date)).length;
      const archiveName = `${date}-${String(count + 1).padStart(3, '0')}.json`;
      await getTextStore().put(path.join(sessionsDir, archiveName), raw);
    }
  } catch (err) { logError('storage:archiveChatLog', err); }
  await getTextStore().put(chatKey, '[]');
}

// Deletes every text and media object under a campaign's key prefix — the abstraction-layer
// equivalent of `rm -r` on its old on-disk directory, works the same regardless of backend.
export async function deleteCampaign(slug: string): Promise<void> {
  const dir = campaignDir(slug);
  await Promise.all([getTextStore().deletePrefix(dir), getMediaStore().deletePrefix(dir)]);
}
