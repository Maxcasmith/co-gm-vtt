// Layered campaign world generation — the Planning VDM's first job (docs/VDM-ROLES.md).
//
// Pass 1 (the players wait): the frame — every region, its faction, every settlement and
// wilderness site with a short brief — then the map, then the starting settlement stocked with
// places, NPCs and quests. Pass 2 (background): how each region and settlement runs — defence,
// economy, trade, logistics — then the world's history, trade routes, acts and world-state.
// Pass 3 (background): every other settlement stocked the same way, nearest to the start first,
// then what each wilderness site holds.
//
// Everything is written the moment its model call returns (entity folders and quest files never
// share a file). Progress lives in worldgen.json, so a server restart picks up where it stopped.
// Later passes only add places INSIDE a settlement or site — never a new hex, which would reshape
// the terrain under the players.

import type { AppConfig, Quest } from 'shared';
import { hexDistance } from 'shared';
import {
  getConfig, listCampaigns, listEntitySlugs, listQuestIds, QUEST_STATUSES, readCampaignFile,
  readEntity, readWorldMap, updateCampaignFile, updateWorldMap, upsertQuests, writeCampaignFile, writeEntityPart,
  writeManifest, emptyManifest, writeWorldMap, writeWorldState,
} from './storage.ts';
import { getFeatureProvider, hasFeatureProvider, type StoryProviderAdapter } from './providers/index.ts';
import {
  buildRegionLorePrompt, buildRegionSettlementsPrompt, buildSettlementLorePrompt, buildSettlementSeedPrompt, buildSiteSeedPrompt,
  buildWorldFramePrompt, buildWorldLorePrompt, STARTING_SCENES,
} from './prompts.ts';
import { addPlacesInside, buildWorldMap } from './worldMap.ts';
import { generateWorldState } from './session-processor/imagePrompts.ts';
import { serialized } from './dungeon/creatureCatalogue.ts';
import { parseLlmJson } from './utils/llmJson.ts';
import { logError } from './logger.ts';

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
const today = () => new Date().toISOString().slice(0, 10);

// ponytail: at most 4 model calls at once per campaign — gentle on provider rate limits; pass 3 is
// ~160 calls, so raise it if a campaign's background passes finish too slowly.
const CONCURRENCY = 4;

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
  regions: PlannedRegion[];
  pass2: { regions: string[]; settlements: string[]; world: boolean; worldState: boolean };
  pass3: { settlements: string[]; sites: string[] };
  done: boolean;
}

/** The model per pass. Split out of 'worldGeneration' — a saved config that hasn't ticked the new
 * features keeps running every pass on the model it always used. */
export interface WorldGenProviders { frame: StoryProviderAdapter; seed: StoryProviderAdapter; lore: StoryProviderAdapter }

export function worldGenProviders(config: AppConfig): WorldGenProviders {
  const pick = (f: 'worldFrame' | 'worldSeed' | 'worldLore') => getFeatureProvider(config, hasFeatureProvider(config, f) ? f : 'worldGeneration');
  return { frame: pick('worldFrame'), seed: pick('worldSeed'), lore: pick('worldLore') };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** A model call parsed as JSON, retried once — a malformed reply is common and cheap to redo. */
async function ask<T>(provider: StoryProviderAdapter, prompt: string): Promise<T> {
  try { return parseLlmJson<T>(await provider.complete(prompt)); }
  catch { return parseLlmJson<T>(await provider.complete(prompt)); }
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
  return () => queue(() => writeCampaignFile(slug, 'worldgen.json', JSON.stringify(st, null, 2)));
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

export interface Pass1Input { tags: string[]; conceptName: string; conceptDescription: string; worldId: string }

/** Pass 1: frame, map, and the starting settlement. Returns the world's name. The caller starts
 * the background passes (runBackgroundPasses) once the campaign's own files are written. */
export async function runPass1(slug: string, input: Pass1Input, providers: WorldGenProviders, onProgress: (msg: string) => void): Promise<string> {
  const regionCount = randInt(10, 20);
  onProgress(`Laying out ${regionCount} regions…`);
  const frame = await ask<{
    world?: { name?: string; overview?: string; currentState?: string; hooks?: string[] };
    regions?: Array<{ name?: string; description?: string; grid?: unknown; known?: boolean; capital?: string; tension?: string; faction?: { name?: string; description?: string; goals?: string; methods?: string } }>;
    startingRegion?: string; startingTime?: string;
  }>(providers.frame, buildWorldFramePrompt(input.tags, input.conceptName, input.conceptDescription, regionCount));

  const frameRegions = (frame.regions ?? []).filter(r => r.name && r.capital);
  if (!frameRegions.length) throw new Error('World frame came back with no regions');
  const locations = new SlugBook([]);
  const factions = new SlugBook([]);
  const st: WorldGenState = {
    world: {
      name: frame.world?.name ?? input.conceptName, overview: frame.world?.overview ?? '',
      currentState: frame.world?.currentState ?? '', hooks: frame.world?.hooks ?? [],
    },
    startSlug: '',
    regions: frameRegions.map(r => ({
      slug: locations.claim(r.name!, 'region'), name: r.name!, description: r.description ?? '', grid: r.grid,
      known: r.known !== false, capital: r.capital!, tension: r.tension ?? '',
      faction: {
        slug: factions.claim(r.faction?.name ?? `${r.name} Authority`, r.name!), name: r.faction?.name ?? `${r.name} Authority`,
        description: r.faction?.description ?? '', goals: r.faction?.goals ?? '', methods: r.faction?.methods ?? '',
      },
      settlements: [], sites: [],
    })),
    pass2: { regions: [], settlements: [], world: false, worldState: false },
    pass3: { settlements: [], sites: [] },
    done: false,
  };

  // Settlements and sites, region by region; each region's entities written as it lands. The
  // capital is claimed first so the region's own name never pushes it onto a qualified slug.
  const summary = worldSummary(st);
  await eachLimited(st.regions, async region => {
    try {
      const got = await ask<{
        settlements?: Array<{ name?: string; tier?: string; type?: string; hint?: string; terrain?: string; water?: string; known?: boolean; brief?: SettlementBrief }>;
        sites?: Array<{ name?: string; type?: string; hint?: string; terrain?: string; water?: string; brief?: string }>;
      }>(providers.frame, buildRegionSettlementsPrompt(
        summary,
        { name: region.name, description: region.description, capital: region.capital, faction: `${region.faction.name} — ${region.faction.description}`, tension: region.tension },
        neighbours(st, region), randInt(6, 12), Math.random() < 1 / 3,
      ));
      const settlements = (got.settlements ?? []).filter(s => s.name);
      // The frame named the capital; hold the model to it even if this call renamed or dropped it.
      if (!settlements.some(s => s.tier === 'capital')) settlements.unshift({ name: region.capital, tier: 'capital', hint: 'heart', known: true, brief: {} });
      region.settlements = settlements.map(s => ({
        slug: locations.claim(s.name!, region.name), name: s.name!,
        tier: s.tier === 'capital' || s.tier === 'city' ? s.tier : 'town',
        type: s.type, hint: s.tier === 'capital' ? 'heart' : s.hint, terrain: s.terrain, water: s.water ?? undefined,
        known: s.tier === 'capital' || s.known === true, brief: s.brief ?? {},
      }));
      region.sites = (got.sites ?? []).filter(p => p.name).map(p => ({
        slug: locations.claim(p.name!, region.name), name: p.name!, type: p.type, hint: p.hint,
        terrain: p.terrain, water: p.water ?? undefined, brief: p.brief ?? '',
      }));
      await writeRegionEntities(slug, region);
      onProgress(`${region.name}: ${region.settlements.length} settlements, ${region.sites.length} sites`);
    } catch (err) {
      // A region with no settlements still stands on the map; the world goes on without its towns.
      logError('worldGen:regionSettlements', err);
      await writeRegionEntities(slug, region);
    }
  });

  // Start in a town of the starting region — the capital stays a place to travel to.
  const startRegion = st.regions.find(r => r.name === frame.startingRegion) ?? st.regions.find(r => r.settlements.length) ?? st.regions[0]!;
  const candidates = startRegion.settlements.filter(s => s.tier === 'town');
  const start = candidates[randInt(0, candidates.length - 1)] ?? startRegion.settlements[0];
  if (!start) throw new Error('The starting region has no settlements');
  st.startSlug = start.slug;

  const [hh, mm] = (frame.startingTime ?? '').split(':').map(Number);
  const worldTimeSecs = Number.isFinite(hh) && Number.isFinite(mm) ? hh! * 3600 + mm! * 60 : 43200;
  const map = buildWorldMap(input.worldId, st.regions.map(r => ({
    slug: r.slug, name: r.name, grid: r.grid, known: r.known,
    places: [
      ...r.settlements.map(s => ({ ...s, kind: 'settlement' as const })),
      ...r.sites.map(p => ({ ...p, kind: 'site' as const, known: false })),
    ],
  })), st.startSlug, worldTimeSecs);
  await writeWorldMap(slug, map);

  // The party's own region and town get their design, secrets and logistics now (pass 2 skips
  // them), so the starting town is stocked around its theme and its secret-holders are cast.
  const books = await openBooks(slug);
  onProgress(`Working out ${startRegion.name}…`);
  await regionLore(slug, st, startRegion, providers.lore);
  onProgress(`Working out ${start.name}…`);
  await settlementLore(slug, st, startRegion, start, providers.lore, books);
  onProgress(`Stocking ${start.name}…`);
  const startLocation = await seedSettlement(slug, st, startRegion, start, providers.seed, books, STARTING_SCENES[randInt(0, STARTING_SCENES.length - 1)]);

  const manifest = emptyManifest();
  manifest.currentLocation = startLocation ?? start.slug;
  manifest.worldTimeSecs = worldTimeSecs;
  await Promise.all([
    writeManifest(slug, manifest),
    writeCampaignFile(slug, 'world.md', `# ${st.world.name}\n\n## Overview\n${st.world.overview}\n\n## Current State\n${st.world.currentState}\n${st.world.hooks.length ? `\n## Hooks\n${st.world.hooks.map(h => `- ${h}`).join('\n')}\n` : ''}`),
    writeCampaignFile(slug, 'acts.json', '[]'),
    writeCampaignFile(slug, 'worldgen.json', JSON.stringify(st, null, 2)),
  ]);
  return st.world.name;
}

/** Stocks one settlement: its places of note, their NPCs and quests, on the map inside it. With
 * `startingScene` (pass 1b) it also returns the slug of the spot session one opens on. */
async function seedSettlement(
  slug: string, st: WorldGenState, region: PlannedRegion, settlement: PlannedSettlement,
  provider: StoryProviderAdapter, books: Books, startingScene?: string,
): Promise<string | undefined> {
  const background = await readEntity(slug, 'location', settlement.slug, ['background']);
  const locationCount = settlement.tier === 'capital' ? randInt(14, 16) : settlement.tier === 'city' ? randInt(12, 14) : randInt(10, 12);
  const got = await ask<{ locations?: GenLocation[]; startingLocation?: { name?: string; description?: string } }>(provider, buildSettlementSeedPrompt({
    worldSummary: worldSummary(st),
    region: `${region.name} — ${region.description}`,
    faction: `${region.faction.name} — ${region.faction.description} Goals: ${region.faction.goals}`,
    settlement: { name: settlement.name, tier: settlement.tier, brief: briefText(settlement.brief) },
    ...(background ? { background } : {}),
    existingNames: [...region.settlements.map(s => s.name), ...region.sites.map(p => p.name), region.faction.name],
    locationCount,
    ...(startingScene ? { startingScene } : {}),
    ...(settlement.cast?.length ? { cast: settlement.cast } : {}),
  }));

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
  return startSlug;
}

// ── Passes 2 and 3 ───────────────────────────────────────────────────────────

const running = new Set<string>();

/** Passes 2 and 3 for one campaign, from wherever worldgen.json says they got to. Never throws;
 * a second call while one is running is ignored. */
export async function runBackgroundPasses(slug: string, providers?: WorldGenProviders): Promise<void> {
  if (running.has(slug)) return;
  running.add(slug);
  try {
    const raw = await readCampaignFile(slug, 'worldgen.json');
    if (!raw) return;
    const st = JSON.parse(raw) as WorldGenState;
    if (st.done) return;
    const p = providers ?? worldGenProviders(await getConfig());
    const save = saver(slug, st);
    console.log(`[worldgen] ${slug}: background passes starting`);
    await runPass2(slug, st, p, save);
    await runPass3(slug, st, p, save);
    // Anything that failed stays undone, so the next server start tries it again.
    st.done = isComplete(st);
    await save();
    console.log(`[worldgen] ${slug}: ${st.done ? 'world complete' : 'background passes stopped with work left — retried on next start'}`);
  } catch (err) {
    logError('worldGen:runBackgroundPasses', err);
  } finally {
    running.delete(slug);
  }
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

/** A region's design notes and logistics (pass 2, or pass 1 for the starting region). Never throws —
 * a failure leaves it undone for the next run. */
async function regionLore(slug: string, st: WorldGenState, region: PlannedRegion, provider: StoryProviderAdapter): Promise<void> {
  try {
    const got = await ask<{ design?: string; background?: string }>(provider, buildRegionLorePrompt(
      worldSummary(st), regionPrompt(region), neighbours(st, region),
      region.settlements.map(settlementPrompt), region.sites.map(s => ({ name: s.name, brief: s.brief })),
    ));
    await writeEntityPart(slug, 'location', region.slug, 'background',
      [got.design && `## Design Notes\n${got.design.trim()}`, got.background && `## Background\n${got.background.trim()}`].filter(Boolean).join('\n\n') + '\n');
    st.pass2.regions.push(region.slug);
    console.log(`[worldgen] ${slug}: lore for ${region.name}`);
  } catch (err) { logError('worldGen:regionLore', err); }
}

/** A settlement's design notes, secrets (with who holds them, kept as its `cast` for stocking) and
 * logistics — pass 2, or pass 1 for the starting town. Never throws. */
async function settlementLore(slug: string, st: WorldGenState, region: PlannedRegion, settlement: PlannedSettlement, provider: StoryProviderAdapter, books: Books): Promise<void> {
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
    ));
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
  } catch (err) { logError('worldGen:settlementLore', err); }
}

async function runPass2(slug: string, st: WorldGenState, p: WorldGenProviders, save: () => Promise<void>): Promise<void> {
  const summary = worldSummary(st);
  const books = await openBooks(slug);

  // Regions first: each settlement's call reads its region's design and logistics. The starting
  // region and town were done in pass 1.
  await eachLimited(st.regions.filter(r => !st.pass2.regions.includes(r.slug)), async region => {
    await regionLore(slug, st, region, p.lore);
    await save();
  });
  await eachLimited(
    st.regions.filter(r => st.pass2.regions.includes(r.slug))
      .flatMap(region => region.settlements.map(settlement => ({ region, settlement })))
      .filter(({ settlement }) => !st.pass2.settlements.includes(settlement.slug)),
    async ({ region, settlement }) => {
      await settlementLore(slug, st, region, settlement, p.lore, books);
      await save();
    },
  );

  if (!st.pass2.world) {
    try {
      const regions = await Promise.all(st.regions.map(async r => ({
        name: r.name, faction: r.faction.name,
        lore: (await readEntity(slug, 'location', r.slug, ['background']))?.slice(0, 2500) ?? r.description,
      })));
      const got = await ask<{ history?: string; tradeRoutes?: string[]; countdown?: string; acts?: unknown[] }>(p.lore, buildWorldLorePrompt(summary, regions));
      await updateCampaignFile(slug, 'world.md', md => [
        (md ?? `# ${st.world.name}\n`).trimEnd(),
        got.history ? `## History\n${got.history.trim()}` : '',
        got.tradeRoutes?.length ? `## Trade Routes\n${got.tradeRoutes.map(t => `- ${t}`).join('\n')}` : '',
        got.countdown ? `## Countdown\n${got.countdown.trim()}` : '',
      ].filter(Boolean).join('\n\n') + '\n');
      if (got.acts?.length) await writeCampaignFile(slug, 'acts.json', JSON.stringify(got.acts, null, 2));
      st.pass2.world = true;
      await save();
    } catch (err) { logError('worldGen:worldLore', err); }
  }

  if (!st.pass2.worldState) {
    try {
      // The regions' design notes, so the villains' plans aim at the places that matter. Settlement
      // secrets are left out on purpose: the villains learn those in play, like the party.
      const designs = await Promise.all(st.regions.map(async r =>
        `### ${r.name}\n${((await readEntity(slug, 'location', r.slug, ['background'])) ?? '').split('## Background')[0]!.slice(0, 1200)}`));
      const worldMd = `${await readCampaignFile(slug, 'world.md') ?? ''}\n\n## Places that matter\n${designs.join('\n\n')}`;
      const state = await generateWorldState(slug, worldMd, await factionsDigest(slug), p.lore);
      if (state) {
        await writeWorldState(slug, { ...state, dayNumber: 1, totalHoursElapsed: 0 });
        st.pass2.worldState = true;
        await save();
      }
    } catch (err) { logError('worldGen:worldState', err); }
  }
}

async function runPass3(slug: string, st: WorldGenState, p: WorldGenProviders, save: () => Promise<void>): Promise<void> {
  const books = await openBooks(slug);
  const map = await readWorldMap(slug);
  const startHex = map?.locations[st.startSlug]?.hex ?? { q: 0, r: 0 };
  const distance = (s: PlannedSettlement) => { const at = map?.locations[s.slug]?.hex; return at ? hexDistance(at, startHex) : Infinity; };

  // Nearest the start first, so the towns the party can reach soonest are ready soonest.
  const queue = st.regions
    .flatMap(region => region.settlements.map(settlement => ({ region, settlement })))
    .filter(({ settlement }) => settlement.slug !== st.startSlug && !st.pass3.settlements.includes(settlement.slug))
    .sort((a, b) => distance(a.settlement) - distance(b.settlement));
  await eachLimited(queue, async ({ region, settlement }) => {
    try {
      await seedSettlement(slug, st, region, settlement, p.seed, books);
      st.pass3.settlements.push(settlement.slug);
      await save();
    } catch (err) { logError('worldGen:seedSettlement', err); }
  });

  const summary = worldSummary(st);
  await eachLimited(st.regions.filter(r => r.sites.length && !st.pass3.sites.includes(r.slug)), async region => {
    try {
      const lore = (await readEntity(slug, 'location', region.slug, ['background'])) ?? region.description;
      const got = await ask<{ sites?: Array<{ name?: string; description?: string; hidden?: string; quest?: GenQuest }> }>(
        p.seed, buildSiteSeedPrompt(summary, region.name, lore, region.sites.map(s => ({ name: s.name, ...(s.type ? { type: s.type } : {}), brief: s.brief }))),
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
      await save();
    } catch (err) { logError('worldGen:seedSites', err); }
  });
}

function isComplete(st: WorldGenState): boolean {
  return st.pass2.world && st.pass2.worldState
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
      const raw = await readCampaignFile(c.id, 'worldgen.json');
      if (raw && !(JSON.parse(raw) as WorldGenState).done) void runBackgroundPasses(c.id);
    }
  } catch (err) { logError('worldGen:resume', err); }
}
