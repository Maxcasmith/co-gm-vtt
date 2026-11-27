// The base world generation stands on (worldGen.ts): sizes, worldgen.json's shape, the model-call
// helpers, progress, and the entity writers every pass uses. Split from worldGen.ts to keep it
// under the file-size limit; worldGen.ts re-exports what the rest of the server imports.

import { EventEmitter } from 'node:events';
import type { AppConfig, ContinentInfo, WorldBuildProgress, WorldGenFailure } from 'shared';
import { npcPortrait } from './npcPortrait.ts';
import type { ContinentCell } from './worldMap.ts';
import { listEntitySlugs, listQuestIds, QUEST_STATUSES, readCampaignFile, readWorldMap, upsertQuests, writeCampaignFile, writeEntityPart } from './storage.ts';
import { getFeatureProvider, hasFeatureProvider, type StoryProviderAdapter } from './providers/index.ts';
import { serialized } from './dungeon/creatureCatalogue.ts';
import { parseLlmJson } from './utils/llmJson.ts';
import { expectedSecs, planningStream, setWorldProgress } from './planningProgress.ts';
import { logDebug, logError } from './logger.ts';

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
export const today = () => new Date().toISOString().slice(0, 10);

// ponytail: at most 4 model calls at once per campaign — gentle on provider rate limits; pass 3 is
// ~160 calls, so raise it if a campaign's background passes finish too slowly.
export const CONCURRENCY = 4;

export type Range = readonly [number, number];
/** How big a world gets. `test` (AppConfig.devTestWorlds, development only) is the smallest world that
 * still exercises every system — two regions, a city and a town each, a hidden site to search for —
 * for cheap test data. */
export const SIZES = {
  full: {
    regions: [10, 20], towns: [6, 12], lesserCity: 1 / 3, sites: [3, 6], pois: [3, 5],
    locations: { capital: [14, 16], city: [12, 14], town: [10, 12] }, npcs: [1, 2],
    secrets: [1, 3], holders: [3, 6], additions: [0, 2],
  },
  test: {
    regions: [2, 2], towns: [1, 1], lesserCity: 0, sites: [1, 1], pois: [2, 2],
    locations: { capital: [3, 3], city: [3, 3], town: [3, 3] }, npcs: [1, 1],
    secrets: [1, 1], holders: [2, 2], additions: [0, 0],
  },
} as const satisfies Record<string, {
  regions: Range; towns: Range; lesserCity: number; sites: Range; pois: Range;
  locations: Record<'capital' | 'city' | 'town', Range>; npcs: Range; secrets: Range; holders: Range; additions: Range;
}>;
export const sizesOf = (st: { test?: boolean | undefined }) => SIZES[st.test ? 'test' : 'full'];
export const pick = ([lo, hi]: Range) => randInt(lo, hi);

// ── Shapes ───────────────────────────────────────────────────────────────────

export interface GenQuest { id?: string; name?: string; description?: string }
export interface GenNpc {
  name?: string; role?: string; race?: string; gender?: string; occupation?: string; personality?: string; motivation?: string;
  secret?: string; factionAffiliation?: string | null; crossFactionTie?: string | null; quest?: GenQuest;
  /** Pass 3: the secret-holder role this NPC was cast as. */
  castRole?: string | null;
}
export interface GenLocation { name?: string; kind?: string; description?: string; hidden?: string; npcs?: GenNpc[] }
/** One person who holds a piece of a settlement's secret (pass 2), cast as an NPC when the
 * settlement is stocked. */
export interface Holder { secret: string; role: string; knowledge: string; knows: string; silence: string; talks: string; quest: { id?: string | undefined; name: string; description: string } }
export interface GenHolder { role?: string; knowledge?: string; knows?: string; silence?: string; talks?: string; quest?: GenQuest }
/** `draw` (starting town only): why strangers come here now — session one's reason the party arrived. */
export interface SettlementBrief { character?: string; defences?: string; economy?: string; tension?: string; notable?: string[]; draw?: string }

// Straight from model output, so any optional field may be present-but-undefined.
export interface PlannedSettlement {
  slug: string; name: string; tier: 'capital' | 'city' | 'town'; type?: string | undefined; hint?: string | undefined;
  terrain?: string | undefined; water?: string | undefined; known?: boolean; brief: SettlementBrief;
  /** Filled by its lore call; stocking casts these as NPCs. */
  cast?: Holder[];
}
export interface PlannedSite { slug: string; name: string; type?: string | undefined; hint?: string | undefined; terrain?: string | undefined; water?: string | undefined; brief: string }
export interface PlannedRegion {
  slug: string; name: string; description: string; grid?: unknown; known?: boolean; capital: string; tension: string;
  faction: { slug: string; name: string; description: string; goals: string; methods: string };
  settlements: PlannedSettlement[]; sites: PlannedSite[];
}

/** worldgen.json — the plan every pass works from, and how far each pass has got. */
/** The starting scene's window, from stocking: the quest it belongs to, when it's over ("HH:MM"), and the place's notes
 * while it goes on and after. Written as a world event pair when pass 1 finishes. */
/** `wentTo`: the town place the scene's people went once it was over — its end note goes there too. */
export interface StartScene { quest: string; until: string; happens: string; over: string; wentTo?: string }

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
  pass1: { stocked: boolean; startLocation?: string | undefined; scene?: StartScene; finished: boolean; seal: string; worldTimeSecs: number };
  /** `regions`: laid out (settlements and sites planned). `map`: the whole map is built — the gates open. */
  pass15: { frame: boolean; regions: string[]; map: boolean };
  pass2: { regions: string[]; settlements: string[]; world: boolean; worldState: boolean };
  /** `pois`: regions whose points of interest are seeded (pointOfInterest.ts) — never needed for `done`. */
  pass3: { settlements: string[]; sites: string[]; pois: string[] };
  failures: WorldGenFailure[];
  done: boolean;
  /** Every continent's name and hook (continent campaigns — absent on older ones). */
  continents?: ContinentInfo[] | undefined;
  /** The continent's region cells (worldMap.ts continentCells). Absent = the old 5-column grid. */
  cells?: ContinentCell[] | undefined;
  /** Another continent generated in play (continentGen.ts): its own state file and step journal.
   * Unset = the starting continent's worldgen.json. */
  file?: string | undefined;
  journal?: string | undefined;
}

/** worldgen.json as saved — a campaign generated before pass 1.5 has a full map already. */
export function loadState(raw: string): WorldGenState {
  const st = JSON.parse(raw) as Partial<WorldGenState> & Omit<WorldGenState, 'pass1' | 'pass15' | 'failures' | 'regionCount' | 'startGate'>;
  return {
    ...st,
    pass1: st.pass1 ?? { stocked: true, finished: true, seal: '', worldTimeSecs: 43200 },
    regionCount: st.regionCount ?? st.regions.length,
    startGate: st.startGate ?? 0,
    pass15: st.pass15 ?? { frame: true, regions: st.regions.map(r => r.slug), map: true },
    failures: st.failures ?? [],
    // Saved before points of interest: those regions count as seeded, so an old world never grows them.
    pass3: { ...st.pass3, pois: st.pass3.pois ?? st.regions.map(r => r.slug) },
  };
}

/** Lists a failed step (replacing any earlier failure of the same step), for the lobby's
 * development-only Failures tab and its retry button. */
export function failed(st: WorldGenState, step: WorldGenFailure['step'], target: string | undefined, label: string, err: unknown): void {
  logError(`worldGen:${step}`, err);
  st.failures = [
    ...st.failures.filter(f => f.step !== step || f.target !== target),
    { step, ...(target ? { target } : {}), label, error: err instanceof Error ? err.message : String(err), at: new Date().toISOString() },
  ];
}
export function succeeded(st: WorldGenState, step: WorldGenFailure['step'], target?: string): void {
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
export async function ask<T>(provider: StoryProviderAdapter, prompt: string, call: { slug: string; kind: string; label: string }): Promise<T> {
  const once = async () => {
    const raw = await planningStream(call.slug, call.kind, call.label, provider, prompt);
    try { return parseLlmJson<T>(raw); }
    catch (err) { logDebug(`[worldgen] ${call.kind} not JSON: ${raw.slice(0, 20000)}`); throw err; }
  };
  try { return await once(); }
  catch { return once(); }
}

export async function eachLimited<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!);
  }));
}

/** Slugs already taken, per namespace, so a second "Red Lion" in another town gets its own file. */
export class SlugBook {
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

export interface Books { location: SlugBook; npc: SlugBook; quest: SlugBook }

export async function openBooks(slug: string): Promise<Books> {
  const [map, npcs, questIds] = await Promise.all([
    readWorldMap(slug), listEntitySlugs(slug, 'npc'), Promise.all(QUEST_STATUSES.map(s => listQuestIds(slug, s))),
  ]);
  return {
    location: new SlugBook([...Object.keys(map?.locations ?? {}), ...await listEntitySlugs(slug, 'location')]),
    npc: new SlugBook(npcs),
    quest: new SlugBook(questIds.flat()),
  };
}

export function worldSummary(st: WorldGenState): string {
  const [home, ...abroad] = st.continents ?? [];
  const lands = home ? `\n\nThis continent: ${home.name} — ${home.hook}\nAcross the sea: ${abroad.map(c => `${c.name} — ${c.hook}`).join('; ')}` : '';
  return `# ${st.world.name}\n${st.world.overview}\n\nRight now: ${st.world.currentState}${lands}\n\nRegions: ${st.regions.map(r => `${r.name} (${r.faction.name})`).join('; ')}`;
}

/** A region's cell's land, for its layout prompt — continent campaigns only. */
export function cellOf(st: WorldGenState, region: PlannedRegion): { coast: boolean; ground: string } | undefined {
  const g = region.grid as { col?: number; row?: number } | undefined;
  const cell = st.cells?.find(c => c.col === g?.col && c.row === g?.row);
  return cell && { coast: cell.coast, ground: cell.ground };
}

export const briefText = (b: SettlementBrief) => [
  b.character, b.defences && `Defences: ${b.defences}`, b.economy && `Economy: ${b.economy}`,
  b.tension && `Tension: ${b.tension}`, b.notable?.length ? `Of note: ${b.notable.join('; ')}` : '', b.draw && `Draws strangers: ${b.draw}`,
].filter(Boolean).join('\n');

export const neighbours = (st: WorldGenState, region: PlannedRegion) => {
  const cell = region.grid as { col?: number; row?: number } | undefined;
  return st.regions.filter(r => {
    const c = r.grid as { col?: number; row?: number } | undefined;
    return r !== region && cell && c && Math.max(Math.abs((c.col ?? 0) - (cell.col ?? 0)), Math.abs((c.row ?? 0) - (cell.row ?? 0))) === 1;
  }).map(r => r.name);
};

export function saver(slug: string, st: WorldGenState): () => Promise<void> {
  const queue = serialized();
  return () => queue(async () => {
    await writeCampaignFile(slug, st.file ?? 'worldgen.json', JSON.stringify(st, null, 2));
    // The lobby's progress bar is the starting world's; a continent built in play streams its calls instead.
    if (!st.file) setWorldProgress(slug, await buildProgress(st));
  });
}

// ponytail: a region not laid out yet is guessed at this many settlements — the progress total firms
// up as pass 1.5 lays each one out.
export const GUESS_SETTLEMENTS = 9;

/** Background calls done and left, and a rough time to finish (CONCURRENCY run at once); null once complete. */
export async function buildProgress(st: WorldGenState): Promise<WorldBuildProgress | null> {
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

export async function writeRegionEntities(slug: string, r: PlannedRegion): Promise<void> {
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

export const holderText = (h: Holder) =>
  `## What they know\n**Secret:** ${h.secret}\n**Knowledge:** ${h.knowledge} — ${h.knows}\n**Why they keep quiet:** ${h.silence}\n**What would make them talk:** ${h.talks}\n`;

/** One NPC at a place, with their quest. A secret-holder also gets their piece of the secret as a
 * background part, and the quest pass 2 gave them. */
export async function writeNpc(slug: string, books: Books, n: GenNpc & { slug: string }, locSlug: string, holder?: Holder): Promise<void> {
  const cross = n.crossFactionTie ? `\n**Cross-faction tie:** ${n.crossFactionTie}` : '';
  const quest = holder?.quest ?? (n.quest?.name && n.quest.description ? n.quest as Holder['quest'] : null);
  await Promise.all([
    writeEntityPart(slug, 'npc', n.slug, 'profile',
      `# ${n.name}\n\n**Role:** ${n.role ?? ''} | **Race:** ${n.race ?? ''} | **Gender:** ${n.gender ?? ''} | **Occupation:** ${n.occupation ?? ''}\n**Found at:** [[${locSlug}]]\n\n**Personality:** ${n.personality ?? ''}\n**Motivation:** ${n.motivation ?? ''}\n**Secret:** ${n.secret ?? ''}\n**Faction:** ${n.factionAffiliation ?? 'Independent'}${cross}\n`),
    holder ? writeEntityPart(slug, 'npc', n.slug, 'background', holderText(holder)) : null,
  ]);
  // Their face, from the race and gender just written (npcPortrait.ts) — their token wherever they're seen.
  await npcPortrait(slug, n.slug);
  if (quest) {
    await upsertQuests(slug, [{
      id: books.quest.claim(quest.id || quest.name, n.slug), name: quest.name, description: quest.description,
      status: 'undiscovered', log: [], addedAt: today(), relatedNpc: n.slug, relatedLocation: locSlug,
    }]);
  }
}

/** One place inside a settlement or site, with its NPCs and their quests. Returns the place's slug.
 * NPCs cast as one of `cast`'s roles carry that holder's piece of the secret. */
export async function writeLocation(slug: string, books: Books, parent: { slug: string; name: string }, loc: GenLocation, description?: string, cast: Holder[] = []): Promise<string | null> {
  if (!loc.name) return null;
  const locSlug = books.location.claim(loc.name, parent.name);
  const npcs = (loc.npcs ?? []).filter(n => n.name).map(n => ({ ...n, slug: books.npc.claim(n.name!, parent.name) }));
  await writeEntityPart(slug, 'location', locSlug, 'profile',
    `# ${loc.name}\n\n${description ?? loc.description ?? ''}\n\n## DM Notes\n**Kind:** ${loc.kind ?? 'place'} | **In:** [[${parent.slug}]]\n${loc.hidden ?? ''}\n${npcs.length ? `**People here:** ${npcs.map(n => `[[${n.slug}]]`).join(', ')}\n` : ''}`);
  await Promise.all(npcs.map(n => writeNpc(slug, books, n, locSlug, cast.find(h => n.castRole && h.role.toLowerCase() === n.castRole.toLowerCase()))));
  return locSlug;
}


export function isComplete(st: WorldGenState): boolean {
  return st.pass15.frame && st.pass15.map && st.pass2.world && st.pass2.worldState
    && st.regions.every(r => r.settlements.every(s => st.pass2.settlements.includes(s.slug)))
    && st.regions.every(r => st.pass2.regions.includes(r.slug) && (!r.sites.length || st.pass3.sites.includes(r.slug)))
    && st.regions.every(r => r.settlements.every(s => s.slug === st.startSlug || st.pass3.settlements.includes(s.slug)));
}

