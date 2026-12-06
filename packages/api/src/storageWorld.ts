import path from 'path';
import { randomUUID } from 'crypto';
import type { Character, BattleMap, WorldState, WorldActor, EnemyStatBlock, Dungeon, SessionManifest, Quest, NewQuest, Questline, QuestlineStatus, NemesisRecord, Goal, PartyGroups, TownMap, WorldMapState, StoryEnding } from 'shared';
import { heatAt, slugifyTheme, randomCalendarStart, seededRandom, skyAt, type CalendarStart, type Sky } from 'shared';
import { Encounter } from './domain/encounter.ts';
import { renderDungeonAscii } from './dungeon/index.ts';
import { serialized } from './dungeon/creatureCatalogue.ts';
import { logError } from './logger.ts';
import { cachedMeta } from './coGm/gateCache.ts';
import { safe, saveLibraryArena } from './storageArenas.ts';
import { io, campaignRoom } from './state.ts';
import { outsideMirror } from './storage/mirror.ts';
import { getTextStore, getMediaStore } from './storage/index.ts';
import { listEntitySlugs, addEntityQuestId } from './storageEntities.ts';
import { CAMPAIGNS_DIR, PREMADE_DIR, writeCampaignFile, mirrorUpdate, campaignDir, allCharacters, slugify } from './storage.ts';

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

/** How a finished dungeon crawl ended (session.ts questlines_closed) — the Hall of Fame reads it. Null until it has. */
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

/** The one writer of the party's allies — every join and leave comes through here, so the party is told here
 * (party:allies:changed; clients re-read /allies). */
export async function savePartyAllies(slug: string, allies: EnemyStatBlock[]): Promise<void> {
  await getTextStore().put(path.join(CAMPAIGNS_DIR, slug, 'party-allies.json'), JSON.stringify(allies, null, 2));
  io.to(campaignRoom(slug)).emit('party:allies:changed');
}

/** Drops one ally from the saved party roster — a summon that is gone for good. */
export async function removePartyAlly(slug: string, allyId: string): Promise<void> {
  const allies = await loadPartyAllies(slug);
  if (allies.some(a => a.id === allyId)) await savePartyAllies(slug, allies.filter(a => a.id !== allyId));
}

// One file per dungeon (dungeons/<id>.json) — a campaign can have several loaded at once.
export async function saveDungeon(slug: string, dungeon: Dungeon): Promise<void> {
  await writeCampaignFile(slug, `dungeons/${dungeon.id}.json`, JSON.stringify(dungeon, null, 2));
  // A co-GM scene played on the table is the saved scene itself (coGm/scenes.ts): what happened there goes back to it.
  if (cachedMeta(slug)?.mode === 'co-gm' && safe(dungeon.id) && (await readCampaignFile(slug, `gm-arenas/${dungeon.id}.json`)) !== null) {
    await saveLibraryArena(slug, dungeon);
  }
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

/** The campaign's sky now (shared climate.ts) — what the client draws and shows, worked out the same way.
 * `heat`: the landmass's warmth where the party is (shared heatAt). */
export function skyOf(cid: string, manifest: SessionManifest | null, heat?: number): Sky {
  return skyAt(cid, calendarOf(cid, manifest), manifest?.worldTimeSecs ?? 43200, heat);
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

export const QUEST_STATUSES: readonly Quest['status'][] = ['undiscovered', 'open', 'resolved', 'failed'];
/** What players can see — the quest log, toasts and map panels. */
export const VISIBLE_QUEST_STATUSES: readonly Quest['status'][] = ['open', 'resolved', 'failed'];

const questKey = (slug: string, status: Quest['status'], id: string) => path.join(campaignDir(slug), 'quests', status, `${id}.json`);

/** Quest ids filed under `status` — names only, no file reads. */
export async function listQuestIds(slug: string, status: Quest['status']): Promise<string[]> {
  const names = await getTextStore().list(path.join(campaignDir(slug), 'quests', status));
  return names.filter(n => n.endsWith('.json')).map(n => n.slice(0, -5));
}

/** A quest as built: with its questline (its own, unless it is a dungeon beat) and goals, if it came without. Every
 * place that makes a quest builds it through this; upsertQuests then writes the questline it names. */
export const newQuest = (q: NewQuest): Quest => ({ ...q, questlineId: q.questlineId ?? questlineIdFor(q), goals: q.goals ?? [] });
/** A quest file as read — one written before questlines (2026-11-09) gets the questline it would have had. */
const asQuest = (raw: string): Quest => newQuest(JSON.parse(raw) as NewQuest);

export async function readQuest(slug: string, id: string): Promise<Quest | null> {
  for (const status of QUEST_STATUSES) {
    const raw = await getTextStore().get(questKey(slug, status, id));
    if (raw !== null) return asQuest(raw);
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
      return raws.filter(r => r !== null).map(asQuest);
    }));
    return perStatus.flat().sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  } catch (err) { logError('storage:readQuests', err); return []; }
}

/** The questline a quest without one belongs to: a one-quest questline of its own. (A dungeon strand's quests always
 * come with theirs, `<dungeonId>:<strand>` — dungeonQuestlineId.) */
export function questlineIdFor(q: Pick<NewQuest, 'id'>): string {
  return `ql-${q.id}`;
}

/** Writes each quest to its status folder, moving it out of any other (a status change is a move),
 * and hooks a new one onto its related NPC and location so the DM can find it from the scene.
 * The one door every quest comes through: one without a questline gets one here — its own, dormant, unless it is a
 * dungeon beat (whose questline lives in its dungeon) — and a questline learns of each quest it holds.
 * Upsert only — a quest not passed is left alone. */
export async function upsertQuests(slug: string, input: Array<Quest | NewQuest>): Promise<void> {
  const quests = input.map(newQuest);
  await Promise.all(quests.filter(q => !q.questlineId.includes(':')).map(q => campaignWriteQueue(slug, `questline:${q.questlineId}`)(async () => {
    const line = await readQuestline(slug, q.questlineId);
    if (line?.questIds.includes(q.id)) return;
    await writeQuestline(slug, line ? { ...line, questIds: [...line.questIds, q.id] } : {
      id: q.questlineId, name: q.name, status: 'dormant', goals: [], questIds: [q.id], source: 'generated',
      ...(q.relatedNpc ? { resolver: { kind: 'npc' as const, id: q.relatedNpc } } : {}),
    });
  })));
  await Promise.all(quests.map(q => campaignWriteQueue(slug, `quest:${q.id}`)(async () => {
    await getTextStore().put(questKey(slug, q.status, q.id), JSON.stringify(q, null, 2));
    await Promise.all(QUEST_STATUSES.filter(s => s !== q.status).map(s => getTextStore().delete(questKey(slug, s, q.id))));
    if (q.relatedNpc) await addEntityQuestId(slug, 'npc', q.relatedNpc, q.id);
    if (q.relatedLocation) await addEntityQuestId(slug, 'location', q.relatedLocation, q.id);
  })));
}

/** Removes a quest whatever its status (the GM's quest editor deletes one players never saw). */
export async function deleteQuest(slug: string, id: string): Promise<void> {
  await campaignWriteQueue(slug, `quest:${id}`)(() => Promise.all(QUEST_STATUSES.map(s => getTextStore().delete(questKey(slug, s, id)))));
}

// ── Questlines ─────────────────────────────────────────────────────────────────
// One file per questline: questlines/<id>.json (docs/QUESTLINES.md). A dungeon's questlines live in its dungeon file.

const questlineKey = (slug: string, id: string) => path.join(campaignDir(slug), 'questlines', `${id}.json`);
const writeQuestline = (slug: string, line: Questline) => getTextStore().put(questlineKey(slug, line.id), JSON.stringify(line, null, 2));

export async function readQuestline(slug: string, id: string): Promise<Questline | null> {
  const raw = await getTextStore().get(questlineKey(slug, id));
  return raw === null ? null : JSON.parse(raw) as Questline;
}

/** The questlines with these ids that exist — a quest from before questlines names one nobody wrote. */
export async function readQuestlinesById(slug: string, ids: string[]): Promise<Questline[]> {
  return (await Promise.all([...new Set(ids)].map(id => readQuestline(slug, id)))).filter(l => l !== null);
}

/** Every questline, or those in the given states. */
export async function readQuestlines(slug: string, statuses?: readonly QuestlineStatus[]): Promise<Questline[]> {
  const names = await getTextStore().list(path.join(campaignDir(slug), 'questlines'));
  const lines = await readQuestlinesById(slug, names.filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)));
  return statuses ? lines.filter(l => statuses.includes(l.status)) : lines;
}

/** Removes a questline's file (not its quests). */
export async function deleteQuestline(slug: string, id: string): Promise<void> {
  await campaignWriteQueue(slug, `questline:${id}`)(() => getTextStore().delete(questlineKey(slug, id)));
}

/** Writes each questline whole, one at a time per id. */
export async function upsertQuestlines(slug: string, lines: Questline[]): Promise<void> {
  await Promise.all(lines.map(l => campaignWriteQueue(slug, `questline:${l.id}`)(() => writeQuestline(slug, l))));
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

/** The landmass's warmth where the party is, for skyOf/skyAt — undefined without a continent map.
 * ponytail: the first group's hex; a split party in two climates shares the first one's sky. */
export async function partyHeat(slug: string): Promise<number | undefined> {
  const map = await readWorldMap(slug);
  return heatAt(map, map ? Object.values(map.groupHexes)[0] : undefined);
}

export async function writeWorldMap(slug: string, map: WorldMapState): Promise<void> {
  await writeCampaignFile(slug, 'map.json', JSON.stringify(map, null, 2));
}

const writeQueues = new Map<string, ReturnType<typeof serialized>>();
/** One read-modify-write at a time per campaign file. See serialized() for the in-process ceiling. */
export function campaignWriteQueue(slug: string, file: string): ReturnType<typeof serialized> {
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
export async function readTownMap(slug: string, town: string): Promise<TownMap | null> {
  const raw = await readCampaignFile(slug, townMapFile(town));
  return raw === null ? null : (JSON.parse(raw) as TownMap);
}

/** Every settlement with a town map saved, by slug. */
export async function listTownMaps(slug: string): Promise<string[]> {
  const names = await getTextStore().list(path.join(CAMPAIGNS_DIR, slug, 'town-maps')).catch(() => [] as string[]);
  return names.filter(n => n.endsWith('.json')).map(n => n.slice(0, -5));
}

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

