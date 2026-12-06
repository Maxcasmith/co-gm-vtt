import path from 'path';
import type { Campaign, WorldMeta, Character, ChatPayload, NotePayload, CharacterStoryboard, ScenarioStoryboard, HouseRules } from 'shared';
import { DEFAULT_HOUSE_RULES, grantComponentPouch, normalizeLegacySpellbook, refreshWeaponLegend, refreshWandText, refreshOrbText, stripRankFromNames, RESOLVE_MAX } from 'shared';
import { serialized } from './dungeon/creatureCatalogue.ts';
import { logError } from './logger.ts';
import { findSpell } from './routes/spells.ts';
import { mirrorDir, outsideMirror } from './storage/mirror.ts';
import { getTextStore, getMediaStore, STORAGE_ROOT } from './storage/index.ts';
import { migrateLegacyGenre } from './storageConfig.ts';
import { readEntity } from './storageEntities.ts';
import { readCampaignFile, campaignWriteQueue } from './storageWorld.ts';
import { rememberMeta } from './coGm/gateCache.ts';

// Local-disk-only, install-level state (the license cache) that never becomes part of a campaign
// a player downloads/uploads — deliberately kept off the TextStore/MediaStore abstraction. See
// licenses/licenseFile.ts, the only other direct consumer of STORAGE_DIR.
export const STORAGE_DIR = STORAGE_ROOT;
// Key prefixes for the TextStore/MediaStore abstraction below — same relative shape the old
// flat on-disk layout always used, now backend-agnostic (local disk, S3, or RDS depending on
// STORAGE_TEXT_BACKEND/STORAGE_MEDIA_BACKEND).
export const CAMPAIGNS_DIR = 'campaigns';
export const PREMADE_DIR   = 'premade';
export const TILESETS_DIR  = 'tilesets';
export const CREATURES_DIR = 'creatures';
export const PROPS_DIR      = 'props';
export const ICONS_DIR      = 'icons';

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
export async function mirrorUpdate(filename: string, mutate: (current: string | null) => string | null): Promise<void> {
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
  rememberMeta(slug, meta);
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
      if (meta.testWorld) campaign.testWorld = true;
      if (meta.mode) campaign.mode = meta.mode;
      if (meta.cover) campaign.hasCover = true;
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
  if (meta.mode === 'co-gm') return undefined; // never generated: nothing for a status dot to say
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
    if (raw === null) return null;
    // A Wizard from before spell preparation: spellbook split out, first Prepared-column many stay castable (rules/preparation.ts).
    const char = normalizeLegacySpellbook(grantComponentPouch(JSON.parse(raw) as Character, []), findSpell);
    refreshWandText(char.inventory);
    refreshOrbText(char.inventory);
    refreshWeaponLegend(char.inventory);
    stripRankFromNames(char.inventory);
    // Heroic Inspiration used to be a flag; it's a full Resolve meter now (rules/resolve.ts).
    const legacy = char as Character & { heroicInspiration?: boolean };
    if (legacy.heroicInspiration !== undefined) {
      if (legacy.heroicInspiration) char.resolve = RESOLVE_MAX;
      delete legacy.heroicInspiration;
    }
    return char;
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

export async function allCharacters(slug: string): Promise<Character[]> {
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

/** Swaps the entries posted at `timestamps` (held DM replies, dmHold.ts) for one carrying `text`, at the log's end —
 * the last one's sender, speaker and split tags kept. Returns its timestamp; undefined when none were found. */
export async function replaceChatEntries(slug: string, timestamps: number[], text: string): Promise<number | undefined> {
  const log = await readChatLog(slug);
  const held = new Set(timestamps);
  const gone = (m: ChatPayload) => held.has(m.timestamp) && m.senderName.includes('Virtual DM');
  const last = log.findLast(gone);
  if (!last) return undefined;
  const timestamp = Date.now();
  await writeCampaignFile(slug, 'chat.json', JSON.stringify([...log.filter(m => !gone(m)), { ...last, text, timestamp }], null, 2));
  return timestamp;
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

/** The creator's draft as it stood when the character was made, as { v, uncapped, draft } (no password, no portrait
 * bytes — portrait.jpg has those). Written once by POST /party and never touched again: a downloaded character file is this, raw. */
export async function writeCreationSnapshot(slug: string, charId: string, snapshot: Record<string, unknown>): Promise<void> {
  await getTextStore().put(path.join(partyDir(slug, charId), 'character_creation_snapshot.json'), JSON.stringify(snapshot, null, 2));
}

export async function getCreationSnapshot(slug: string, charId: string): Promise<Record<string, unknown> | null> {
  const raw = await getTextStore().get(path.join(partyDir(slug, charId), 'character_creation_snapshot.json'));
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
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

// Parse [[NPC:slug]], [[Location:slug]], [[Faction:slug]] links from entity file content.
export const slugify = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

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

export { migrateNarration, migrateImage, migrateCoverArt, keysFromEnv, getConfig, saveConfig, readCustomProviders, writeCustomProviders, readPlotHooks, writePlotHooks, readPuzzleTemplates, writePuzzleTemplates, migrateLegacyGenre, migrateLegacyTileMap, readGenreTileMap, writeGenreTileMap, readPropCatalogue, writePropCatalogue, readCreatureCatalogue, writeCreatureCatalogue } from './storageConfig.ts';
export { ENTITY_PARTS, listEntitySlugs, readEntity, writeEntityPart, appendEntityNotes, updateEntityPart, readNpcTemperament, writeNpcTemperament, readEntityMeta, updateEntityMeta, readEntityQuestIds, addEntityQuestId } from './storageEntities.ts';
export type { EntityPart, EntityMeta } from './storageEntities.ts';
export { listPremadeMaps, saveMap, appendMapIndex, listMaps, saveEncounter, loadEncounters, clearEncounter, readWorldState, writeWorldState, readGoals, writeGoals, readCampaignFile, readEnding, writeEnding, listSurvivors, loadPartyAllies, savePartyAllies, removePartyAlly, saveDungeon, saveDungeonAscii, loadDungeons, listVisitedDungeons, findVisitedDungeonByName, readLocationArena, saveLocationArena, loadLocationArenas, clearDungeon, readManifest, writeManifest, calendarOf, skyOf, emptyManifest, readNemeses, writeNemeses, readPartyGroups, writePartyGroups, QUEST_STATUSES, VISIBLE_QUEST_STATUSES, listQuestIds, readQuest, readQuestsById, readQuests, upsertQuests, newQuest, questlineIdFor, readQuestline, readQuestlinesById, readQuestlines, upsertQuestlines, deleteQuest, deleteQuestline, readWorldMap, partyHeat, writeWorldMap, campaignWriteQueue, updateWorldMap, readTownMap, listTownMaps, updateTownMap, placeNameKey, resolveLocationSlug } from './storageWorld.ts';
