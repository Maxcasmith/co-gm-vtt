// Layered campaign world generation — the Planning VDM's first job (docs/VDM-ROLES.md).
//
// Pass 1 (background, the game shows red until it's done): the world, the one region play begins
// in, and its starting town — worked out and stocked — on a map holding just that town. The town is sealed (WorldMeta.seal):
// nobody leaves, and its quests stay inside the walls. Pass 1.5 (background): every other region,
// every region's settlements and wilderness sites with a short brief, then the whole map — then the
// gates open. Pass 2: how each region and settlement runs — defence, economy, trade, logistics — then
// the world's history, trade routes, acts and world-state. Pass 3: every other settlement stocked the
// same way, nearest to the start first, then what each wilderness site holds.
//
// Everything is written the moment its model call returns (entity folders and quest files never
// share a file). Every unit of work is a step (storage/genSteps.ts): progress lives in
// worldgen.json, and a step cut off by a crash or a failure has the files it created deleted, so a
// server restart or a retry picks up cleanly where it stopped. A background step that fails is
// listed in `failures` until a retry succeeds; a pass-1 step that fails stops the build
// (WorldMeta.generating.error) until a retry. After pass 1.5 later passes
// only add places INSIDE a settlement or site — never a new hex, which would reshape the terrain
// under the players.

import { EventEmitter } from 'node:events';
import type { AppConfig, Quest, WorldBuildProgress, WorldConcept, WorldGenFailure } from 'shared';
import { hexDistance } from 'shared';
import {
  getConfig, getWorldMeta, listCampaigns, listEntitySlugs, listQuestIds, QUEST_STATUSES, readCampaignFile, readManifest,
  readEntity, readWorldMap, readWorldVariables, updateCampaignFile, updateWorldMap, updateWorldMeta, updateWorldVariables, upsertQuests, writeCampaignFile, writeEntityPart,
  writeManifest, emptyManifest, writeWorldMap, writeWorldState,
} from './storage.ts';
import { getFeatureProvider, hasFeatureProvider, type StoryProviderAdapter } from './providers/index.ts';
import {
  buildRegionLorePrompt, buildRegionSettlementsPrompt, buildRegionsFramePrompt, buildSettlementLorePrompt, buildSettlementSeedPrompt,
  buildSiteSeedPrompt, buildWorldLorePrompt, buildWorldSeedPrompt, STARTING_SCENES,
} from './prompts.ts';
import { syncPendingBackstories } from './backstorySync.ts';
import { addPlacesInside, rebuildWorldMap, startMap } from './worldMap.ts';
import { renderBoard } from './missives.ts';
import { generateWorldState } from './session-processor/imagePrompts.ts';
import { serialized } from './dungeon/creatureCatalogue.ts';
import { parseLlmJson } from './utils/llmJson.ts';
import { expectedSecs, planningStream, setWorldProgress } from './planningProgress.ts';
import { logError } from './logger.ts';
import { mirrorGeneration, outsideMirror } from './storage/mirror.ts';
import { genStep, rollBackUnfinished } from './storage/genSteps.ts';
import { classifyCampaignGenre } from './dungeon/genreTiles.ts';
import { finishSavedAdventure, isSavedAdventureBuilding } from './adventures/storage.ts';

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
const today = () => new Date().toISOString().slice(0, 10);

// ponytail: at most 4 model calls at once per campaign — gentle on provider rate limits; pass 3 is
// ~160 calls, so raise it if a campaign's background passes finish too slowly.
const CONCURRENCY = 4;

type Range = readonly [number, number];
/** How big a world gets. `test` (AppConfig.devTestWorlds, development only) is the smallest world that
 * still exercises every system — two regions, a city and a town each, a hidden site to search for —
 * for cheap test data. */
const SIZES = {
  full: {
    regions: [10, 20], towns: [6, 12], lesserCity: 1 / 3, sites: [3, 6],
    locations: { capital: [14, 16], city: [12, 14], town: [10, 12] }, npcs: [1, 2],
    secrets: [1, 3], holders: [3, 6], additions: [0, 2],
  },
  test: {
    regions: [2, 2], towns: [1, 1], lesserCity: 0, sites: [1, 1],
    locations: { capital: [3, 3], city: [3, 3], town: [3, 3] }, npcs: [1, 1],
    secrets: [1, 1], holders: [2, 2], additions: [0, 0],
  },
} as const satisfies Record<string, {
  regions: Range; towns: Range; lesserCity: number; sites: Range;
  locations: Record<'capital' | 'city' | 'town', Range>; npcs: Range; secrets: Range; holders: Range; additions: Range;
}>;
const sizesOf = (st: { test?: boolean | undefined }) => SIZES[st.test ? 'test' : 'full'];
const pick = ([lo, hi]: Range) => randInt(lo, hi);

// ── Shapes ───────────────────────────────────────────────────────────────────

interface GenQuest { id?: string; name?: string; description?: string }
interface GenNpc {
  name?: string; role?: string; race?: string; occupation?: string; personality?: string; motivation?: string;
  secret?: string; factionAffiliation?: string | null; crossFactionTie?: string | null; quest?: GenQuest;
  /** Pass 3: the secret-holder role this NPC was cast as. */
  castRole?: string | null;
}
interface GenLocation { name?: string; kind?: string; description?: string; hidden?: string; npcs?: GenNpc[] }
/** One person who holds a piece of a settlement's secret (pass 2), cast as an NPC when the
 * settlement is stocked. */
interface Holder { secret: string; role: string; knowledge: string; knows: string; silence: string; talks: string; quest: { id?: string | undefined; name: string; description: string } }
interface GenHolder { role?: string; knowledge?: string; knows?: string; silence?: string; talks?: string; quest?: GenQuest }
interface SettlementBrief { character?: string; defences?: string; economy?: string; tension?: string; notable?: string[] }

// Straight from model output, so any optional field may be present-but-undefined.
interface PlannedSettlement {
  slug: string; name: string; tier: 'capital' | 'city' | 'town'; type?: string | undefined; hint?: string | undefined;
  terrain?: string | undefined; water?: string | undefined; known?: boolean; brief: SettlementBrief;
  /** Filled by its lore call; stocking casts these as NPCs. */
  cast?: Holder[];
}
interface PlannedSite { slug: string; name: string; type?: string | undefined; hint?: string | undefined; terrain?: string | undefined; water?: string | undefined; brief: string }
interface PlannedRegion {
  slug: string; name: string; description: string; grid?: unknown; known?: boolean; capital: string; tension: string;
  faction: { slug: string; name: string; description: string; goals: string; methods: string };
  settlements: PlannedSettlement[]; sites: PlannedSite[];
}

/** worldgen.json — the plan every pass works from, and how far each pass has got. */
export interface WorldGenState {
  world: { name: string; overview: string; currentState: string; hooks: string[] };
  startSlug: string;
  /** How many regions the world gets, the starting one included — pass 1.5 lays out the rest. */
  regionCount: number;
  /** A small test world (SIZES.test) — kept here so every later pass and retry stays small. */
  test?: boolean;
  /** The side (a hexNeighbours index) the starting town's one gate and road face. */
  startGate: number;
  regions: PlannedRegion[];
  /** Pass 1 past the seed: the starting town stocked (and where session one opens), then the
   * campaign's own files written. `seal` is why the town's gates are shut. */
  pass1: { stocked: boolean; startLocation?: string | undefined; finished: boolean; seal: string; worldTimeSecs: number };
  /** `regions`: laid out (settlements and sites planned). `map`: the whole map is built — the gates open. */
  pass15: { frame: boolean; regions: string[]; map: boolean };
  pass2: { regions: string[]; settlements: string[]; world: boolean; worldState: boolean };
  pass3: { settlements: string[]; sites: string[] };
  failures: WorldGenFailure[];
  done: boolean;
}

/** worldgen.json as saved — a campaign generated before pass 1.5 has a full map already. */
function loadState(raw: string): WorldGenState {
  const st = JSON.parse(raw) as Partial<WorldGenState> & Omit<WorldGenState, 'pass1' | 'pass15' | 'failures' | 'regionCount' | 'startGate'>;
  return {
    ...st,
    pass1: st.pass1 ?? { stocked: true, finished: true, seal: '', worldTimeSecs: 43200 },
    regionCount: st.regionCount ?? st.regions.length,
    startGate: st.startGate ?? 0,
    pass15: st.pass15 ?? { frame: true, regions: st.regions.map(r => r.slug), map: true },
    failures: st.failures ?? [],
  };
}

/** Lists a failed step (replacing any earlier failure of the same step), for the lobby's
 * development-only Failures tab and its retry button. */
function failed(st: WorldGenState, step: WorldGenFailure['step'], target: string | undefined, label: string, err: unknown): void {
  logError(`worldGen:${step}`, err);
  st.failures = [
    ...st.failures.filter(f => f.step !== step || f.target !== target),
    { step, ...(target ? { target } : {}), label, error: err instanceof Error ? err.message : String(err), at: new Date().toISOString() },
  ];
}
function succeeded(st: WorldGenState, step: WorldGenFailure['step'], target?: string): void {
  st.failures = st.failures.filter(f => f.step !== step || f.target !== target);
}

/** `gatesOpen` fires when pass 1.5 lifts a seal the party tried to get past — session.ts announces
 * it (it can't be imported here: it imports this module). */
export const worldGenEvents = new EventEmitter<{ gatesOpen: [slug: string] }>();

/** The model per pass. Split out of 'worldGeneration' — a saved config that hasn't ticked the new
 * features keeps running every pass on the model it always used. */
export interface WorldGenProviders { frame: StoryProviderAdapter; seed: StoryProviderAdapter; lore: StoryProviderAdapter }

export function worldGenProviders(config: AppConfig): WorldGenProviders {
  const pick = (f: 'worldFrame' | 'worldSeed' | 'worldLore') => getFeatureProvider(config, hasFeatureProvider(config, f) ? f : 'worldGeneration');
  return { frame: pick('worldFrame'), seed: pick('worldSeed'), lore: pick('worldLore') };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** A model call parsed as JSON, retried once — a malformed reply is common and cheap to redo.
 * Streamed and shown live (planningProgress.ts) — never a whole-reply completion. */
async function ask<T>(provider: StoryProviderAdapter, prompt: string, call: { slug: string; kind: string; label: string }): Promise<T> {
  const once = async () => parseLlmJson<T>(await planningStream(call.slug, call.kind, call.label, provider, prompt));
  try { return await once(); }
  catch { return once(); }
}

async function eachLimited<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!);
  }));
}

/** Slugs already taken, per namespace, so a second "Red Lion" in another town gets its own file. */
class SlugBook {
  private used = new Set<string>();
  constructor(taken: Iterable<string>) { for (const s of taken) this.used.add(s); }
  claim(name: string, qualifier: string): string {
    const base = slugify(name) || 'unnamed';
    let slug = this.used.has(base) ? `${base}-${slugify(qualifier)}` : base;
    for (let n = 2; this.used.has(slug); n++) slug = `${base}-${slugify(qualifier)}-${n}`;
    this.used.add(slug);
    return slug;
  }
}

interface Books { location: SlugBook; npc: SlugBook; quest: SlugBook }

async function openBooks(slug: string): Promise<Books> {
  const [map, npcs, questIds] = await Promise.all([
    readWorldMap(slug), listEntitySlugs(slug, 'npc'), Promise.all(QUEST_STATUSES.map(s => listQuestIds(slug, s))),
  ]);
  return {
    location: new SlugBook([...Object.keys(map?.locations ?? {}), ...await listEntitySlugs(slug, 'location')]),
    npc: new SlugBook(npcs),
    quest: new SlugBook(questIds.flat()),
  };
}

function worldSummary(st: WorldGenState): string {
  return `# ${st.world.name}\n${st.world.overview}\n\nRight now: ${st.world.currentState}\n\nRegions: ${st.regions.map(r => `${r.name} (${r.faction.name})`).join('; ')}`;
}

const briefText = (b: SettlementBrief) => [
  b.character, b.defences && `Defences: ${b.defences}`, b.economy && `Economy: ${b.economy}`,
  b.tension && `Tension: ${b.tension}`, b.notable?.length ? `Of note: ${b.notable.join('; ')}` : '',
].filter(Boolean).join('\n');

const neighbours = (st: WorldGenState, region: PlannedRegion) => {
  const cell = region.grid as { col?: number; row?: number } | undefined;
  return st.regions.filter(r => {
    const c = r.grid as { col?: number; row?: number } | undefined;
    return r !== region && cell && c && Math.max(Math.abs((c.col ?? 0) - (cell.col ?? 0)), Math.abs((c.row ?? 0) - (cell.row ?? 0))) === 1;
  }).map(r => r.name);
};

function saver(slug: string, st: WorldGenState): () => Promise<void> {
  const queue = serialized();
  return () => queue(async () => {
    await writeCampaignFile(slug, 'worldgen.json', JSON.stringify(st, null, 2));
    setWorldProgress(slug, await buildProgress(st));
  });
}

// ponytail: a region not laid out yet is guessed at this many settlements — the progress total firms
// up as pass 1.5 lays each one out.
const GUESS_SETTLEMENTS = 9;

/** Background calls done and left, and a rough time to finish (CONCURRENCY run at once); null once complete. */
async function buildProgress(st: WorldGenState): Promise<WorldBuildProgress | null> {
  if (isComplete(st)) return null;
  const regionTotal = st.pass15.frame ? st.regions.length : st.regionCount;
  const unplanned = Math.max(0, regionTotal - st.pass15.regions.length);
  const settlementTotal = st.regions.flatMap(r => r.settlements).length + unplanned * GUESS_SETTLEMENTS;
  const siteTotal = st.regions.filter(r => r.sites.length).length + unplanned;
  const left: Record<string, number> = {
    regionsFrame: st.pass15.frame ? 0 : 1,
    regionSettlements: unplanned,
    regionLore: regionTotal - st.pass2.regions.length,
    settlementLore: settlementTotal - st.pass2.settlements.length,
    worldLore: st.pass2.world ? 0 : 1,
    worldState: st.pass2.worldState ? 0 : 1,
    seedSettlement: settlementTotal - 1 - st.pass3.settlements.length,
    sites: siteTotal - st.pass3.sites.length,
  };
  // The regions frame, every region laid out and worked out, every settlement worked out, world lore
  // and world state, every town but the start stocked, sites per region.
  const total = 1 + regionTotal * 2 + settlementTotal + 2 + (settlementTotal - 1) + siteTotal;
  let secs = 0;
  let remaining = 0;
  for (const [kind, n] of Object.entries(left)) { const m = Math.max(0, n); remaining += m; secs += m * await expectedSecs(kind); }
  return { done: Math.max(0, total - remaining), total, etaSecs: Math.round(secs / CONCURRENCY) };
}

/** The world build's progress from worldgen.json — null when there's none or it's finished. */
export async function worldBuildProgress(slug: string): Promise<WorldBuildProgress | null> {
  const raw = await readCampaignFile(slug, 'worldgen.json');
  return raw ? buildProgress(loadState(raw)) : null;
}

/** The steps that failed and haven't been retried successfully. */
export async function worldGenFailures(slug: string): Promise<WorldGenFailure[]> {
  const raw = await readCampaignFile(slug, 'worldgen.json');
  return raw ? loadState(raw).failures : [];
}

// ── Entity writers ───────────────────────────────────────────────────────────

async function writeRegionEntities(slug: string, r: PlannedRegion): Promise<void> {
  const capital = r.settlements.find(s => s.tier === 'capital');
  await Promise.all([
    writeEntityPart(slug, 'location', r.slug, 'profile',
      `# ${r.name}\n\n${r.description}\n\n## DM Notes\n**Kind:** region | **Faction:** [[${r.faction.slug}]]${capital ? ` | **Capital:** [[${capital.slug}]]` : ''}\n**Tension:** ${r.tension}\n**Settlements:** ${r.settlements.map(s => `[[${s.slug}]]`).join(', ')}\n`),
    writeEntityPart(slug, 'faction', r.faction.slug, 'profile',
      `# ${r.faction.name}\n\n${r.faction.description}\n\n**Region:** [[${r.slug}]]${capital ? ` | **Seat:** [[${capital.slug}]]` : ''}\n**Goals:** ${r.faction.goals}\n**Methods:** ${r.faction.methods}\n`),
    ...r.settlements.map(s => writeEntityPart(slug, 'location', s.slug, 'profile',
      `# ${s.name}\n\n${s.brief.character ?? ''}\n\n## DM Notes\n**Tier:** ${s.tier} | **Region:** [[${r.slug}]] | **Faction:** [[${r.faction.slug}]]\n${briefText({ ...s.brief, character: '' })}\n`)),
    ...r.sites.map(p => writeEntityPart(slug, 'location', p.slug, 'profile',
      `# ${p.name}\n\n## DM Notes\n**Kind:** ${p.type ?? 'site'} | **Region:** [[${r.slug}]]\n${p.brief}\n`)),
  ]);
}

const holderText = (h: Holder) =>
  `## What they know\n**Secret:** ${h.secret}\n**Knowledge:** ${h.knowledge} — ${h.knows}\n**Why they keep quiet:** ${h.silence}\n**What would make them talk:** ${h.talks}\n`;

/** One NPC at a place, with their quest. A secret-holder also gets their piece of the secret as a
 * background part, and the quest pass 2 gave them. */
async function writeNpc(slug: string, books: Books, n: GenNpc & { slug: string }, locSlug: string, holder?: Holder): Promise<void> {
  const cross = n.crossFactionTie ? `\n**Cross-faction tie:** ${n.crossFactionTie}` : '';
  const quest = holder?.quest ?? (n.quest?.name && n.quest.description ? n.quest as Holder['quest'] : null);
  await Promise.all([
    writeEntityPart(slug, 'npc', n.slug, 'profile',
      `# ${n.name}\n\n**Role:** ${n.role ?? ''} | **Race:** ${n.race ?? ''} | **Occupation:** ${n.occupation ?? ''}\n**Found at:** [[${locSlug}]]\n\n**Personality:** ${n.personality ?? ''}\n**Motivation:** ${n.motivation ?? ''}\n**Secret:** ${n.secret ?? ''}\n**Faction:** ${n.factionAffiliation ?? 'Independent'}${cross}\n`),
    holder ? writeEntityPart(slug, 'npc', n.slug, 'background', holderText(holder)) : null,
  ]);
  if (quest) {
    await upsertQuests(slug, [{
      id: books.quest.claim(quest.id || quest.name, n.slug), name: quest.name, description: quest.description,
      status: 'undiscovered', log: [], addedAt: today(), relatedNpc: n.slug, relatedLocation: locSlug,
    }]);
  }
}

/** One place inside a settlement or site, with its NPCs and their quests. Returns the place's slug.
 * NPCs cast as one of `cast`'s roles carry that holder's piece of the secret. */
async function writeLocation(slug: string, books: Books, parent: { slug: string; name: string }, loc: GenLocation, description?: string, cast: Holder[] = []): Promise<string | null> {
  if (!loc.name) return null;
  const locSlug = books.location.claim(loc.name, parent.name);
  const npcs = (loc.npcs ?? []).filter(n => n.name).map(n => ({ ...n, slug: books.npc.claim(n.name!, parent.name) }));
  await writeEntityPart(slug, 'location', locSlug, 'profile',
    `# ${loc.name}\n\n${description ?? loc.description ?? ''}\n\n## DM Notes\n**Kind:** ${loc.kind ?? 'place'} | **In:** [[${parent.slug}]]\n${loc.hidden ?? ''}\n${npcs.length ? `**People here:** ${npcs.map(n => `[[${n.slug}]]`).join(', ')}\n` : ''}`);
  await Promise.all(npcs.map(n => writeNpc(slug, books, n, locSlug, cast.find(h => n.castRole && h.role.toLowerCase() === n.castRole.toLowerCase()))));
  return locSlug;
}

// ── Pass 1 ───────────────────────────────────────────────────────────────────

export interface Pass1Input { tags: string[]; conceptName: string; conceptDescription: string; worldId: string; test?: boolean }

interface FrameRegion {
  name?: string; description?: string; grid?: unknown; known?: boolean; capital?: string; tension?: string;
  faction?: { name?: string; description?: string; goals?: string; methods?: string };
}
const framed = (r: FrameRegion): r is FrameRegion & { name: string; capital: string } => !!r.name && !!r.capital;

/** A region from a frame call, with its own and its faction's slugs claimed. */
function planRegion(r: FrameRegion & { name: string; capital: string }, locations: SlugBook, factions: SlugBook): PlannedRegion {
  const factionName = r.faction?.name ?? `${r.name} Authority`;
  return {
    slug: locations.claim(r.name, 'region'), name: r.name, description: r.description ?? '', grid: r.grid,
    known: r.known !== false, capital: r.capital, tension: r.tension ?? '',
    faction: {
      slug: factions.claim(factionName, r.name), name: factionName,
      description: r.faction?.description ?? '', goals: r.faction?.goals ?? '', methods: r.faction?.methods ?? '',
    },
    settlements: [], sites: [],
  };
}

/** What pass 1 is built from: the tags and concept the user picked (meta.json) and the game's id. */
async function pass1Input(slug: string): Promise<Pass1Input> {
  const [meta, raw] = await Promise.all([getWorldMeta(slug), readCampaignFile(slug, 'meta.json')]);
  const { tags, concept } = (raw ? JSON.parse(raw) : {}) as { tags?: string[]; concept?: WorldConcept };
  if (!meta || !concept) throw new Error('The campaign has no world.json or concept to build from');
  return { tags: tags ?? [], conceptName: concept.name, conceptDescription: concept.description, worldId: meta.id, ...(meta.testWorld ? { test: true } : {}) };
}

/** Pass 1's first step: the world, the starting region and town, on a map of just that town, and
 * the game's genre. Writes worldgen.json last — its existence marks the step done. */
async function seedWorld(slug: string, input: Pass1Input, provider: StoryProviderAdapter): Promise<WorldGenState> {
  const genre = classifyCampaignGenre(input.tags, await getConfig());
  const seed = await ask<{
    world?: { name?: string; overview?: string; currentState?: string; hooks?: string[] };
    region?: FrameRegion;
    town?: { name?: string; type?: string; terrain?: string; hint?: string; brief?: SettlementBrief; seal?: string };
    startingTime?: string;
  }>(provider, buildWorldSeedPrompt(input.tags, input.conceptName, input.conceptDescription), { slug, kind: 'worldSeed', label: 'The world and the starting town' });
  if (!seed.region || !framed(seed.region)) throw new Error('World seed came back with no starting region');
  if (!seed.town?.name) throw new Error('World seed came back with no starting town');

  const locations = new SlugBook([]);
  const region = planRegion(seed.region, locations, new SlugBook([]));
  // Always inland: no water hint, whatever the model said (see the Laterbase — a town map's sea side
  // isn't matched to the hex map's).
  const start: PlannedSettlement = {
    slug: locations.claim(seed.town.name, region.name), name: seed.town.name, tier: 'town', type: seed.town.type,
    hint: seed.town.hint, terrain: seed.town.terrain, known: false, brief: seed.town.brief ?? {},
  };
  region.settlements = [start];
  const [hh, mm] = (seed.startingTime ?? '').split(':').map(Number);
  const worldTimeSecs = Number.isFinite(hh) && Number.isFinite(mm) ? hh! * 3600 + mm! * 60 : 43200;
  const st: WorldGenState = {
    world: {
      name: seed.world?.name ?? input.conceptName, overview: seed.world?.overview ?? '',
      currentState: seed.world?.currentState ?? '', hooks: seed.world?.hooks ?? [],
    },
    startSlug: start.slug,
    regionCount: pick(sizesOf(input).regions),
    ...(input.test ? { test: true } : {}),
    startGate: randInt(0, 5),
    regions: [region],
    pass1: { stocked: false, finished: false, seal: seed.town.seal?.trim() || 'The gates are shut, and nobody may leave until further notice.', worldTimeSecs },
    pass15: { frame: false, regions: [], map: false },
    pass2: { regions: [], settlements: [], world: false, worldState: false },
    pass3: { settlements: [], sites: [] },
    failures: [],
    done: false,
  };
  const resolved = await genre;
  await Promise.all([
    writeRegionEntities(slug, region),
    writeWorldMap(slug, startMap(input.worldId, region, start, st.startGate, worldTimeSecs)),
    updateWorldMeta(slug, meta => { meta.genre = resolved; }, true),
  ]);
  await writeCampaignFile(slug, 'worldgen.json', JSON.stringify(st, null, 2));
  return st;
}

/** Pass 1: the world, the starting region and its starting town — worked out and stocked, its
 * quests kept inside its sealed walls — on a map of just that town; then the campaign is playable.
 * Picks up from whichever step it stopped at. Throws on a step that failed. */
async function runPass1(slug: string, existing: WorldGenState | null, p: WorldGenProviders): Promise<WorldGenState> {
  let st = existing;
  if (!st) {
    const input = await pass1Input(slug);
    const seeded: { st?: WorldGenState } = {};
    await genStep(slug, 'seed', async () => { seeded.st = await seedWorld(slug, input, p.frame); }, async () => true);
    st = seeded.st!;
  }
  const state = st;
  const step = stepper(slug, state, saver(slug, state));
  const region = state.regions[0]!; // pass 1 wrote exactly one region: the starting one
  const start = region.settlements.find(s => s.slug === state.startSlug)!;
  const books = await openBooks(slug);

  // The starting town's design, secrets and logistics (pass 2 skips it), so it's stocked around its
  // theme and its secret-holders are cast. Its region's lore waits for pass 2 — the region's
  // description stands in.
  if (!state.pass2.settlements.includes(start.slug)) {
    await step(`settlementLore.${start.slug}`, () => settlementLore(slug, state, region, start, p.lore, books, state.pass1.seal));
    if (!state.pass2.settlements.includes(start.slug)) throw new Error(failureOf(state, 'settlementLore', start.slug));
  }
  if (!state.pass1.stocked) {
    await step(`seedSettlement.${start.slug}`, async () => {
      state.pass1.startLocation = await seedSettlement(slug, state, region, start, p.seed, books, STARTING_SCENES[randInt(0, STARTING_SCENES.length - 1)], state.pass1.seal);
      state.pass1.stocked = true;
    });
  }
  if (!state.pass1.finished) {
    await step('finish', async () => {
      const manifest = emptyManifest();
      manifest.currentLocation = state.pass1.startLocation ?? start.slug;
      manifest.worldTimeSecs = state.pass1.worldTimeSecs;
      await Promise.all([
        writeManifest(slug, manifest),
        writeCampaignFile(slug, 'world.md', `# ${state.world.name}\n\n## Overview\n${state.world.overview}\n\n## Current State\n${state.world.currentState}\n${state.world.hooks.length ? `\n## Hooks\n${state.world.hooks.map(h => `- ${h}`).join('\n')}\n` : ''}`),
        writeCampaignFile(slug, 'acts.json', '[]'),
      ]);
      state.pass1.finished = true;
    });
  }
  // Playable: the dot goes yellow, the town sealed until pass 1.5 has laid out the world.
  await updateWorldMeta(slug, meta => {
    if (!meta.generating) return;
    delete meta.generating;
    if (!state.pass15.map) meta.seal = { reason: state.pass1.seal, asked: false };
  });
  await confirmSealNote(slug);
  return state;
}

const sealedNote = (reason: string) => `## The town is sealed\n${reason}\nNobody may leave the town yet. Refuse any attempt in the story — the guards at the gate, the order posted, whatever fits — and steer the party to what the town itself offers: its people, its quests, anything under or inside its walls. Never say when it will lift.`;
const liftedNote = (reason: string) => `## The town's lock-in is lifted\nIt was: ${reason}\nThat is over. The lock-in on this town is lifted and the party is free to come and go as they please. Anything else here that says the town is sealed, its gates shut or its roads closed is out of date.`;

/** One confirm at a time: one that read the plan before the gates opened mustn't land after the one
 * that writes them open. ponytail: one queue for every campaign — confirms are rare and quick. */
const sealNoteQueue = serialized();

/** Makes sure the starting town's `seal` part says what it should — sealed until pass 1.5 has built
 * the map, lifted after — writing it if it's missing or wrong, then reading it back. The DM reads it
 * whenever the party is in the town (regionContext), so the lock-in costs nothing anywhere else.
 * Play: never in the saved adventure. `sealNoteConfirmed` (worldVariables.json) skips all this once
 * it's landed; `force` checks anyway — the gates opening, when the note has to change. Run after each
 * change and on session start. */
export const confirmSealNote = (slug: string, { force = false } = {}): Promise<void> => sealNoteQueue(async () => {
  const meta = await getWorldMeta(slug);
  if (!meta || meta.generating || (!force && (await readWorldVariables(slug)).sealNoteConfirmed)) return;
  const raw = await readCampaignFile(slug, 'worldgen.json');
  if (!raw) return; // not a generated campaign
  const st = loadState(raw);
  // A campaign from before the seal has no reason on file, and nothing to confirm.
  const reason = st.pass1.seal || meta.seal?.reason;
  if (reason) {
    const want = st.pass15.map ? liftedNote(reason) : sealedNote(reason);
    const read = () => readEntity(slug, 'location', st.startSlug, ['seal']);
    if ((await read()) !== want) {
      await outsideMirror(() => writeEntityPart(slug, 'location', st.startSlug, 'seal', `${want}\n`));
      if ((await read()) !== want) {
        logError('worldGen:confirmSealNote', new Error(`${slug}: the starting town's seal note didn't land`));
        await updateWorldVariables(slug, v => { delete v.sealNoteConfirmed; });
        return;
      }
    }
  }
  await updateWorldVariables(slug, v => { v.sealNoteConfirmed = true; });
});

const failureOf = (st: WorldGenState, step: WorldGenFailure['step'], target?: string) =>
  st.failures.find(f => f.step === step && f.target === target)?.error ?? `${step} failed`;

/** Whether step `id` (storage/genSteps.ts) is recorded done in `st`. */
function stepDone(st: WorldGenState | null, id: string): boolean {
  if (!st) return false;
  const dot = id.indexOf('.');
  const step = dot < 0 ? id : id.slice(0, dot);
  const target = dot < 0 ? '' : id.slice(dot + 1);
  switch (step) {
    case 'seed': return true;
    case 'finish': return st.pass1.finished;
    case 'regionsFrame': return st.pass15.frame;
    case 'regionSettlements': return st.pass15.regions.includes(target);
    case 'map': return st.pass15.map;
    case 'regionLore': return st.pass2.regions.includes(target);
    case 'settlementLore': return st.pass2.settlements.includes(target);
    case 'worldLore': return st.pass2.world;
    case 'worldState': return st.pass2.worldState;
    case 'seedSettlement': return target === st.startSlug ? st.pass1.stocked : st.pass3.settlements.includes(target);
    case 'sites': return st.pass3.sites.includes(target);
    default: return false;
  }
}

/** Runs one step: worldgen.json is saved after it, and what it created is kept only if it's done. */
const stepper = (slug: string, st: WorldGenState, save: () => Promise<void>) => (id: string, fn: () => Promise<void>) =>
  genStep(slug, id, fn, async () => { await save(); return stepDone(st, id); });

/** Map places inside a settlement whose files a rolled-back step deleted. */
async function pruneOrphanPlaces(slug: string): Promise<void> {
  const locations = new Set(await listEntitySlugs(slug, 'location'));
  await updateWorldMap(slug, map => {
    for (const [s, loc] of Object.entries(map.locations)) if (loc.kind === 'site' && loc.parent && !locations.has(s)) delete map.locations[s];
  });
}

/** Stocks one settlement: its places of note, their NPCs and quests, on the map inside it. With
 * `startingScene` (pass 1) it also returns the slug of the spot session one opens on; with `seal`,
 * every quest stays inside the town. */
async function seedSettlement(
  slug: string, st: WorldGenState, region: PlannedRegion, settlement: PlannedSettlement,
  provider: StoryProviderAdapter, books: Books, startingScene?: string, seal?: string,
): Promise<string | undefined> {
  const background = await readEntity(slug, 'location', settlement.slug, ['background']);
  const locationCount = pick(sizesOf(st).locations[settlement.tier]);
  const got = await ask<{ locations?: GenLocation[]; missiveBoard?: string; startingLocation?: { name?: string; description?: string } }>(provider, buildSettlementSeedPrompt({
    worldSummary: worldSummary(st),
    region: `${region.name} — ${region.description}`,
    faction: `${region.faction.name} — ${region.faction.description} Goals: ${region.faction.goals}`,
    settlement: { name: settlement.name, tier: settlement.tier, brief: briefText(settlement.brief) },
    ...(background ? { background } : {}),
    existingNames: [...region.settlements.map(s => s.name), ...region.sites.map(p => p.name), region.faction.name],
    locationCount,
    ...(startingScene ? { startingScene } : {}),
    ...(seal ? { seal } : {}),
    npcsPerLocation: sizesOf(st).npcs,
    ...(settlement.cast?.length ? { cast: settlement.cast } : {}),
  }), { slug, kind: 'seedSettlement', label: `Stocking ${settlement.name}` });

  const startName = got.startingLocation?.name?.toLowerCase();
  let startSlug: string | undefined;
  const placed: Array<{ slug: string; name: string }> = [];
  for (const loc of got.locations ?? []) {
    const isStart = !!startName && loc.name?.toLowerCase() === startName;
    const locSlug = await writeLocation(slug, books, settlement, loc, isStart ? got.startingLocation?.description : undefined, settlement.cast);
    if (!locSlug) continue;
    placed.push({ slug: locSlug, name: loc.name! });
    if (isStart) startSlug = locSlug;
  }
  await updateWorldMap(slug, map => addPlacesInside(map, settlement.slug, placed));
  const board = placed.find(p => p.name.toLowerCase() === got.missiveBoard?.toLowerCase())?.slug;
  if (board) await writeEntityPart(slug, 'location', board, 'missive-board', renderBoard({ postedAt: null, missives: [] }));
  return startSlug;
}

// ── Pass 1.5 ─────────────────────────────────────────────────────────────────

/** Pass 1.5: every other region, every region's settlements and sites, then the whole map — and the
 * starting town's gates open. Never throws; what failed is listed in `failures`. */
async function runPass15(slug: string, st: WorldGenState, p: WorldGenProviders, save: () => Promise<void>): Promise<void> {
  const books = await openBooks(slug);
  const step = stepper(slug, st, save);
  if (!st.pass15.frame) {
    const start = st.regions[0]!; // pass 1 wrote exactly one region: the starting one
    await step('regionsFrame', async () => { try {
      const got = await ask<{ regions?: FrameRegion[] }>(
        p.frame, buildRegionsFramePrompt(worldSummary(st), start, st.regionCount - 1), { slug, kind: 'regionsFrame', label: 'The other regions' },
      );
      const factions = new SlugBook(await listEntitySlugs(slug, 'faction'));
      const regions = (got.regions ?? []).filter(framed)
        .filter(r => r.name.toLowerCase() !== start.name.toLowerCase())
        .map(r => planRegion(r, books.location, factions));
      if (!regions.length) throw new Error('The regions frame came back with no regions');
      st.regions.push(...regions);
      await Promise.all(regions.map(r => writeRegionEntities(slug, r)));
      st.pass15.frame = true;
      succeeded(st, 'regionsFrame');
    } catch (err) { failed(st, 'regionsFrame', undefined, 'The other regions', err); } });
    // No frame, no world to map: the town stays sealed until a retry or the next server start.
    if (!st.pass15.frame) return;
  }

  const summary = worldSummary(st);
  await eachLimited(st.regions.filter(r => !st.pass15.regions.includes(r.slug)), region =>
    step(`regionSettlements.${region.slug}`, () => layoutRegion(slug, st, region, p.frame, books.location, summary)));

  await step('map', async () => { try {
    const worldTimeSecs = (await readManifest(slug))?.worldTimeSecs ?? 43200;
    const regions = st.regions.map(r => ({
      slug: r.slug, name: r.name, grid: r.grid, known: r.known,
      places: [
        ...r.settlements.map(s => ({ ...s, kind: 'settlement' as const })),
        ...r.sites.map(site => ({ ...site, kind: 'site' as const, known: false })),
      ],
    }));
    const built = await updateWorldMap(slug, map => Object.assign(map, rebuildWorldMap(map, regions, st.startSlug, st.startGate, worldTimeSecs)));
    if (!built) throw new Error('The campaign has no map.json');
    st.pass15.map = true;
    succeeded(st, 'map');
  } catch (err) { failed(st, 'map', undefined, 'Building the world map', err); } });
  if (st.pass15.map) await openGates(slug);
}

/** One region's settlements and sites, each with a brief; the starting town, if it's here, is kept.
 * Never throws: a region whose layout fails still stands on the map, without its towns. */
async function layoutRegion(slug: string, st: WorldGenState, region: PlannedRegion, provider: StoryProviderAdapter, locations: SlugBook, summary: string): Promise<void> {
  try {
    const kept = region.settlements.filter(s => s.slug === st.startSlug);
    const got = await ask<{
      settlements?: Array<{ name?: string; tier?: string; type?: string; hint?: string; terrain?: string; water?: string; known?: boolean; brief?: SettlementBrief }>;
      sites?: Array<{ name?: string; type?: string; hint?: string; terrain?: string; water?: string; brief?: string }>;
    }>(provider, buildRegionSettlementsPrompt(
      summary,
      { name: region.name, description: region.description, capital: region.capital, faction: `${region.faction.name} — ${region.faction.description}`, tension: region.tension },
      // The starting town counts toward its region's towns.
      neighbours(st, region), Math.max(0, pick(sizesOf(st).towns) - kept.length), Math.random() < sizesOf(st).lesserCity,
      kept.map(s => `${s.name} (a town)`), sizesOf(st).sites,
    ), { slug, kind: 'regionSettlements', label: `Laying out ${region.name}` });
    const settlements = (got.settlements ?? []).filter(s => s.name && !kept.some(k => k.name.toLowerCase() === s.name!.toLowerCase()));
    // The frame named the capital; hold the model to it even if this call renamed or dropped it.
    // Claimed first so the region's own name never pushes it onto a qualified slug.
    if (!settlements.some(s => s.tier === 'capital')) settlements.unshift({ name: region.capital, tier: 'capital', hint: 'heart', known: true, brief: {} });
    region.settlements = [...kept, ...settlements.map((s): PlannedSettlement => ({
      slug: locations.claim(s.name!, region.name), name: s.name!,
      tier: s.tier === 'capital' || s.tier === 'city' ? s.tier : 'town',
      type: s.type, hint: s.tier === 'capital' ? 'heart' : s.hint, terrain: s.terrain, water: s.water ?? undefined,
      known: s.tier === 'capital' || s.known === true, brief: s.brief ?? {},
    }))];
    region.sites = (got.sites ?? []).filter(p => p.name).map(p => ({
      slug: locations.claim(p.name!, region.name), name: p.name!, type: p.type, hint: p.hint,
      terrain: p.terrain, water: p.water ?? undefined, brief: p.brief ?? '',
    }));
    st.pass15.regions.push(region.slug);
    succeeded(st, 'regionSettlements', region.slug);
    console.log(`[worldgen] ${slug}: ${region.name} laid out — ${region.settlements.length} settlements, ${region.sites.length} sites`);
  } catch (err) { failed(st, 'regionSettlements', region.slug, `Laying out ${region.name}`, err); }
  await writeRegionEntities(slug, region);
}

/** Pass 1.5 is done: the starting town's gates open — silently, unless the party tried to leave;
 * then the DM owes them an announcement (worldGenEvents 'gatesOpen'). The town's `seal` part says
 * so for good: lore written while it was sealed can still read like a lockout. */
async function openGates(slug: string): Promise<void> {
  let announce = false;
  await updateWorldMeta(slug, meta => {
    if (!meta.seal || meta.seal.open) return;
    if (meta.seal.asked) { meta.seal.open = true; announce = true; } else delete meta.seal;
  });
  await confirmSealNote(slug, { force: true }); // the note has to change
  // The announcement is play — outside the generation run, so it never reaches the saved adventure.
  if (announce) outsideMirror(() => worldGenEvents.emit('gatesOpen', slug));
}

// ── Passes 2 and 3 ───────────────────────────────────────────────────────────

const running = new Set<string>();

/** Passes 1.5, 2 and 3 for one campaign, from wherever worldgen.json says they got to. Never throws;
 * a second call while one is running is ignored. */
export async function runBackgroundPasses(slug: string, providers?: WorldGenProviders): Promise<void> {
  if (running.has(slug)) return;
  running.add(slug);
  try {
    await asGeneration(slug, () => backgroundPasses(slug, providers));
  } catch (err) {
    logError('worldGen:runBackgroundPasses', err);
  } finally {
    running.delete(slug);
  }
}

/** Runs `fn` as a generation run of the campaign's saved adventure, if it has one — its writes land
 * there too (storage/mirror.ts) — and finishes that adventure once the world is complete. */
async function asGeneration(slug: string, fn: () => Promise<WorldGenState | null>): Promise<void> {
  const adventure = (await getWorldMeta(slug))?.savedAdventure;
  const st = adventure ? await mirrorGeneration(slug, adventure, fn) : await fn();
  if (adventure && st?.done) await finishSavedAdventure(adventure);
  // Backstories finished while the world was still being built wait for it (backstorySync.ts).
  if (st?.done) await syncPendingBackstories(slug);
}

async function backgroundPasses(slug: string, providers?: WorldGenProviders): Promise<WorldGenState | null> {
  const raw = await readCampaignFile(slug, 'worldgen.json');
  const saved = raw ? loadState(raw) : null;
  if (saved?.done) return saved;
  // Whatever a crash or a failure cut off is undone first, so every step starts clean.
  if (await rollBackUnfinished(slug, id => stepDone(saved, id))) await pruneOrphanPlaces(slug);
  const p = providers ?? worldGenProviders(await getConfig());
  console.log(`[worldgen] ${slug}: ${saved?.pass1.finished ? 'background passes' : 'pass 1'} starting`);
  let st: WorldGenState;
  try {
    await updateWorldMeta(slug, meta => { if (meta.generating) meta.generating = {}; });
    st = saved?.pass1.finished ? saved : await runPass1(slug, saved, p);
  } catch (err) {
    // Red until a retry (the lobby's button, or the next server start) carries on from this step.
    logError('worldGen:pass1', err);
    await updateWorldMeta(slug, meta => { meta.generating = { error: err instanceof Error ? err.message : String(err) }; });
    return null;
  }
  const save = saver(slug, st);
  if (!st.pass15.map) await runPass15(slug, st, p, save);
  // Passes 2 and 3 work over the laid-out world; without the map they wait for a retry.
  if (st.pass15.map) {
    await runPass2(slug, st, p, save);
    await runPass3(slug, st, p, save);
  }
  // Anything that failed stays undone (and listed), so the next server start tries it again.
  st.done = isComplete(st);
  await save();
  console.log(`[worldgen] ${slug}: ${st.done ? 'world complete' : 'background passes stopped with work left — retried on next start'}`);
  return st;
}

/** Reruns one failed step (the lobby's development-only Failures tab). Refused while this
 * campaign's passes are running, since both would write worldgen.json. Returns why it was refused,
 * or null once the step has run (it may have failed again — see `failures`). */
export async function retryWorldGenStep(slug: string, step: WorldGenFailure['step'], target?: string, providers?: WorldGenProviders): Promise<string | null> {
  if (running.has(slug)) return 'World generation is still running for this campaign — retry once it stops.';
  const raw = await readCampaignFile(slug, 'worldgen.json');
  if (!raw) return 'This campaign has no world generation to retry.';
  const st = loadState(raw);
  if (step === 'regionSettlements' && st.pass15.map) return 'The map is already built — this region stays without its towns (see the Laterbase).';
  running.add(slug);
  try {
    await asGeneration(slug, () => retryStep(slug, st, step, target, providers));
    return null;
  } finally {
    running.delete(slug);
  }
}

async function retryStep(slug: string, st: WorldGenState, step: WorldGenFailure['step'], target?: string, providers?: WorldGenProviders): Promise<WorldGenState> {
  const p = providers ?? worldGenProviders(await getConfig());
  const save = saver(slug, st);
  const run = stepper(slug, st, save);
  const books = await openBooks(slug);
  const region = st.regions.find(r => r.slug === target);
  const place = st.regions.flatMap(r => r.settlements.map(settlement => ({ region: r, settlement }))).find(x => x.settlement.slug === target);
  switch (step) {
    case 'regionsFrame': case 'regionSettlements': case 'map': await runPass15(slug, st, p, save); break;
    case 'regionLore': if (region) await run(`regionLore.${region.slug}`, () => regionLore(slug, st, region, p.lore)); break;
    case 'settlementLore': if (place) await run(`settlementLore.${place.settlement.slug}`, () => settlementLore(slug, st, place.region, place.settlement, p.lore, books)); break;
    case 'worldLore': await run('worldLore', () => worldLore(slug, st, p)); break;
    case 'worldState': await run('worldState', () => worldStateStep(slug, st, p)); break;
    case 'seedSettlement': if (place) await run(`seedSettlement.${place.settlement.slug}`, () => stockSettlement(slug, st, place.region, place.settlement, p, books)); break;
    case 'sites': if (region) await run(`sites.${region.slug}`, () => seedSites(slug, st, region, p, books)); break;
  }
  st.done = isComplete(st);
  await save();
  return st;
}

const regionPrompt = (r: PlannedRegion) => ({ name: r.name, description: r.description, faction: `${r.faction.name} — ${r.faction.description} Goals: ${r.faction.goals}`, tension: r.tension });
const settlementPrompt = (s: PlannedSettlement) => ({ name: s.name, tier: s.tier, ...(s.terrain ? { terrain: s.terrain } : {}), ...(s.water ? { water: s.water } : {}), brief: briefText(s.brief) });

/** The markdown a settlement's pass-2 background part holds: design intent, then the secrets and
 * who holds them, then how it runs. DM-only — players only ever see a profile's opening text. */
function settlementBackground(design: string, secrets: Holder[], background: string): string {
  const bySecret = new Map<string, Holder[]>();
  for (const h of secrets) bySecret.set(h.secret, [...(bySecret.get(h.secret) ?? []), h]);
  const secretsMd = [...bySecret].map(([secret, holders]) => `### ${secret}\n${holders.map(h =>
    `- **${h.role}** (${h.knowledge}) — ${h.knows} *Silent because:* ${h.silence} *Talks if:* ${h.talks} *Quest:* "${h.quest.name}"`).join('\n')}`).join('\n\n');
  return [`## Design Notes\n${design.trim()}`, secretsMd && `## Secrets\n${secretsMd}`, `## Background\n${background.trim()}`].filter(Boolean).join('\n\n') + '\n';
}

/** A region's design notes and logistics (pass 2). Never throws — a failure is listed and left
 * undone for a retry. */
async function regionLore(slug: string, st: WorldGenState, region: PlannedRegion, provider: StoryProviderAdapter): Promise<void> {
  try {
    const got = await ask<{ design?: string; background?: string }>(provider, buildRegionLorePrompt(
      worldSummary(st), regionPrompt(region), neighbours(st, region),
      region.settlements.map(settlementPrompt), region.sites.map(s => ({ name: s.name, brief: s.brief })),
    ), { slug, kind: 'regionLore', label: `${region.name}: design and logistics` });
    await writeEntityPart(slug, 'location', region.slug, 'background',
      [got.design && `## Design Notes\n${got.design.trim()}`, got.background && `## Background\n${got.background.trim()}`].filter(Boolean).join('\n\n') + '\n');
    st.pass2.regions.push(region.slug);
    succeeded(st, 'regionLore', region.slug);
    console.log(`[worldgen] ${slug}: lore for ${region.name}`);
  } catch (err) { failed(st, 'regionLore', region.slug, `${region.name}: design and logistics`, err); }
}

/** A settlement's design notes, secrets (with who holds them, kept as its `cast` for stocking) and
 * logistics — pass 2, or pass 1 for the starting town (with its `seal`). Never throws. */
async function settlementLore(slug: string, st: WorldGenState, region: PlannedRegion, settlement: PlannedSettlement, provider: StoryProviderAdapter, books: Books, seal?: string): Promise<void> {
  try {
    const got = await ask<{
      design?: string; background?: string;
      secrets?: Array<{ secret?: string; holders?: GenHolder[] }>;
      additions?: Array<{ location?: GenLocation; npcs?: GenNpc[] }>;
    }>(provider, buildSettlementLorePrompt(
      worldSummary(st),
      { name: region.name, faction: region.faction.name, lore: (await readEntity(slug, 'location', region.slug, ['background']))?.slice(0, 4000) ?? region.description },
      settlementPrompt(settlement),
      region.settlements.filter(s => s !== settlement).map(s => s.name),
      seal,
      sizesOf(st),
    ), { slug, kind: 'settlementLore', label: `${settlement.name}: design and secrets` });
    settlement.cast = (got.secrets ?? []).flatMap(sec => (sec.holders ?? [])
      .filter(h => h.role && sec.secret)
      .map(h => ({
        secret: sec.secret!, role: h.role!, knowledge: h.knowledge ?? 'knows', knows: h.knows ?? '', silence: h.silence ?? '', talks: h.talks ?? '',
        quest: h.quest?.name && h.quest.description ? { id: h.quest.id, name: h.quest.name, description: h.quest.description } : { name: `${settlement.name}: ${h.role}`, description: h.knows ?? '' },
      })));
    await writeEntityPart(slug, 'location', settlement.slug, 'background', settlementBackground(got.design ?? '', settlement.cast, got.background ?? ''));
    for (const add of got.additions ?? []) {
      if (!add.location?.name) continue;
      const locSlug = await writeLocation(slug, books, settlement, { ...add.location, npcs: add.npcs ?? [] });
      if (locSlug) await updateWorldMap(slug, map => addPlacesInside(map, settlement.slug, [{ slug: locSlug, name: add.location!.name! }]));
    }
    st.pass2.settlements.push(settlement.slug);
    succeeded(st, 'settlementLore', settlement.slug);
  } catch (err) { failed(st, 'settlementLore', settlement.slug, `${settlement.name}: design and secrets`, err); }
}

/** The world's history, trade routes, countdown and acts (pass 2). Never throws. */
async function worldLore(slug: string, st: WorldGenState, p: WorldGenProviders): Promise<void> {
  try {
    const regions = await Promise.all(st.regions.map(async r => ({
      name: r.name, faction: r.faction.name,
      lore: (await readEntity(slug, 'location', r.slug, ['background']))?.slice(0, 2500) ?? r.description,
    })));
    const got = await ask<{ history?: string; tradeRoutes?: string[]; countdown?: string; acts?: unknown[] }>(p.lore, buildWorldLorePrompt(worldSummary(st), regions), { slug, kind: 'worldLore', label: 'World history and trade' });
    // A rerun after a crash replaces these sections instead of adding them twice.
    await updateCampaignFile(slug, 'world.md', md => [
      (md ?? `# ${st.world.name}\n`).replace(/\n## (History|Trade Routes|Countdown)\n[\s\S]*?(?=\n## |$)/g, '').trimEnd(),
      got.history ? `## History\n${got.history.trim()}` : '',
      got.tradeRoutes?.length ? `## Trade Routes\n${got.tradeRoutes.map(t => `- ${t}`).join('\n')}` : '',
      got.countdown ? `## Countdown\n${got.countdown.trim()}` : '',
    ].filter(Boolean).join('\n\n') + '\n');
    if (got.acts?.length) await writeCampaignFile(slug, 'acts.json', JSON.stringify(got.acts, null, 2));
    st.pass2.world = true;
    succeeded(st, 'worldLore');
  } catch (err) { failed(st, 'worldLore', undefined, 'World history and trade', err); }
}

/** The villains' and factions' plans (pass 2, after the world's lore). Never throws. */
async function worldStateStep(slug: string, st: WorldGenState, p: WorldGenProviders): Promise<void> {
  try {
    // The regions' design notes, so the villains' plans aim at the places that matter. Settlement
    // secrets are left out on purpose: the villains learn those in play, like the party.
    const designs = await Promise.all(st.regions.map(async r =>
      `### ${r.name}\n${((await readEntity(slug, 'location', r.slug, ['background'])) ?? '').split('## Background')[0]!.slice(0, 1200)}`));
    const worldMd = `${await readCampaignFile(slug, 'world.md') ?? ''}\n\n## Places that matter\n${designs.join('\n\n')}`;
    const state = await generateWorldState(slug, worldMd, await factionsDigest(slug), p.lore);
    if (!state) throw new Error('World state came back empty');
    await writeWorldState(slug, { ...state, dayNumber: 1, totalHoursElapsed: 0 });
    st.pass2.worldState = true;
    succeeded(st, 'worldState');
  } catch (err) { failed(st, 'worldState', undefined, 'Villain and faction plans', err); }
}

async function runPass2(slug: string, st: WorldGenState, p: WorldGenProviders, save: () => Promise<void>): Promise<void> {
  const books = await openBooks(slug);
  const step = stepper(slug, st, save);

  // Regions first: each settlement's call reads its region's design and logistics. The starting
  // town was worked out in pass 1.
  await eachLimited(st.regions.filter(r => !st.pass2.regions.includes(r.slug)), region =>
    step(`regionLore.${region.slug}`, () => regionLore(slug, st, region, p.lore)));
  await eachLimited(
    st.regions.filter(r => st.pass2.regions.includes(r.slug))
      .flatMap(region => region.settlements.map(settlement => ({ region, settlement })))
      .filter(({ settlement }) => !st.pass2.settlements.includes(settlement.slug)),
    ({ region, settlement }) => step(`settlementLore.${settlement.slug}`, () => settlementLore(slug, st, region, settlement, p.lore, books)),
  );

  if (!st.pass2.world) await step('worldLore', () => worldLore(slug, st, p));
  if (!st.pass2.worldState) await step('worldState', () => worldStateStep(slug, st, p));
}

/** One settlement stocked (pass 3). Never throws. */
async function stockSettlement(slug: string, st: WorldGenState, region: PlannedRegion, settlement: PlannedSettlement, p: WorldGenProviders, books: Books): Promise<void> {
  try {
    await seedSettlement(slug, st, region, settlement, p.seed, books);
    st.pass3.settlements.push(settlement.slug);
    succeeded(st, 'seedSettlement', settlement.slug);
  } catch (err) { failed(st, 'seedSettlement', settlement.slug, `Stocking ${settlement.name}`, err); }
}

/** What each of a region's wilderness sites holds (pass 3). Never throws. */
async function seedSites(slug: string, st: WorldGenState, region: PlannedRegion, p: WorldGenProviders, books: Books): Promise<void> {
  try {
    const lore = (await readEntity(slug, 'location', region.slug, ['background'])) ?? region.description;
    const got = await ask<{ sites?: Array<{ name?: string; description?: string; hidden?: string; quest?: GenQuest }> }>(
      p.seed, buildSiteSeedPrompt(worldSummary(st), region.name, lore, region.sites.map(s => ({ name: s.name, ...(s.type ? { type: s.type } : {}), brief: s.brief }))),
      { slug, kind: 'sites', label: `${region.name}: wilderness sites` },
    );
    const byName = new Map(region.sites.map(s => [s.name.toLowerCase(), s]));
    const quests: Quest[] = [];
    await Promise.all((got.sites ?? []).map(async s => {
      const site = s.name && byName.get(s.name.toLowerCase());
      if (!site) return;
      // The visible description leads the file (profile keeps the brief under DM Notes).
      await writeEntityPart(slug, 'location', site.slug, 'profile',
        `# ${site.name}\n\n${s.description ?? ''}\n\n## DM Notes\n**Kind:** ${site.type ?? 'site'} | **Region:** [[${region.slug}]]\n${site.brief}\n${s.hidden ?? ''}\n`);
      if (s.quest?.name && s.quest.description) {
        quests.push({ id: books.quest.claim(s.quest.id || s.quest.name, site.slug), name: s.quest.name, description: s.quest.description, status: 'undiscovered', log: [], addedAt: today(), relatedLocation: site.slug });
      }
    }));
    await upsertQuests(slug, quests);
    st.pass3.sites.push(region.slug);
    succeeded(st, 'sites', region.slug);
  } catch (err) { failed(st, 'sites', region.slug, `${region.name}: wilderness sites`, err); }
}

async function runPass3(slug: string, st: WorldGenState, p: WorldGenProviders, save: () => Promise<void>): Promise<void> {
  const books = await openBooks(slug);
  const step = stepper(slug, st, save);
  const map = await readWorldMap(slug);
  const startHex = map?.locations[st.startSlug]?.hex ?? { q: 0, r: 0 };
  const distance = (s: PlannedSettlement) => { const at = map?.locations[s.slug]?.hex; return at ? hexDistance(at, startHex) : Infinity; };

  // Nearest the start first, so the towns the party can reach soonest are ready soonest.
  const queue = st.regions
    .flatMap(region => region.settlements.map(settlement => ({ region, settlement })))
    .filter(({ settlement }) => settlement.slug !== st.startSlug && !st.pass3.settlements.includes(settlement.slug))
    .sort((a, b) => distance(a.settlement) - distance(b.settlement));
  await eachLimited(queue, ({ region, settlement }) =>
    step(`seedSettlement.${settlement.slug}`, () => stockSettlement(slug, st, region, settlement, p, books)));

  await eachLimited(st.regions.filter(r => r.sites.length && !st.pass3.sites.includes(r.slug)), region =>
    step(`sites.${region.slug}`, () => seedSites(slug, st, region, p, books)));
}

function isComplete(st: WorldGenState): boolean {
  return st.pass15.frame && st.pass15.map && st.pass2.world && st.pass2.worldState
    && st.regions.every(r => r.settlements.every(s => st.pass2.settlements.includes(s.slug)))
    && st.regions.every(r => st.pass2.regions.includes(r.slug) && (!r.sites.length || st.pass3.sites.includes(r.slug)))
    && st.regions.every(r => r.settlements.every(s => s.slug === st.startSlug || st.pass3.settlements.includes(s.slug)));
}

/** Every faction's profile, for prompts that need the whole cast of powers. */
export async function factionsDigest(slug: string): Promise<string> {
  const slugs = await listEntitySlugs(slug, 'faction');
  const profiles = await Promise.all(slugs.map(s => readEntity(slug, 'faction', s, ['profile'])));
  return profiles.filter(Boolean).join('\n\n');
}

/** On server start: finish any campaign whose background passes were cut off by a restart. */
export async function resumeWorldGen(): Promise<void> {
  try {
    for (const c of await listCampaigns()) {
      if (c.type !== 'campaign') continue;
      const raw = await readCampaignFile(c.id, 'worldgen.json');
      // Still red with no worldgen.json: cut off during pass 1's first step.
      if (!raw ? c.worldStatus === 'pending' || c.worldStatus === 'failed' : !loadState(raw).done) { void runBackgroundPasses(c.id); continue; }
      if (!raw) continue;
      // Finished, but stopped before its saved adventure was marked built.
      const adventure = (await getWorldMeta(c.id))?.savedAdventure;
      if (adventure && await isSavedAdventureBuilding(adventure)) await finishSavedAdventure(adventure);
    }
  } catch (err) { logError('worldGen:resume', err); }
}
