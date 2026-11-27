import { EventEmitter } from 'node:events';
import type { VoyageMode, WorldMapState } from 'shared';
import { arrivalFor, landmassOf } from 'shared';
import { getConfig, listCampaigns, listEntitySlugs, readCampaignFile, readManifest, readWorldMap, updateWorldMap } from './storage.ts';
import { buildContinentFramePrompt } from './prompts.ts';
import { assignCells, buildWorldMap, cellsText, continentCells, pickCells } from './worldMap.ts';
import {
  framed, layoutRegion, planRegion, pruneOrphanPlaces, runPass2, runPass3, seedSettlement, settlementLore, stepDone, stepper,
  type FrameRegion,
} from './worldGen.ts';
import {
  ask, eachLimited, failed, isComplete, loadState, openBooks, pick, saver, sizesOf, SlugBook, succeeded, worldGenProviders,
  worldSummary, writeRegionEntities, type WorldGenProviders, type WorldGenState,
} from './worldGenCore.ts';
import { rollBackUnfinished } from './storage/genSteps.ts';
import { logError } from './logger.ts';

// Another continent, generated the first time the party sets out for it (voyage.ts) — the Planning
// VDM's layered passes again, on the far shore. First the necessities while the party is still at
// sea: every region on the continent's cells, every region's settlements and sites, the map, then
// the town they'll land in worked out and stocked — then `ready` (the ship can put in). Then the
// rest in the background, like the first continent's passes 2 and 3: region and settlement lore,
// every other town stocked nearest the landing first, wilderness sites.
//
// It runs on the same pass code as worldGen.ts, over its own state file (worldgen-<id>.json) and
// step journal, so a crash or a restart picks it up where it stopped (resumeContinents).

/** `ready` fires once the landing town is stocked — a voyage waiting offshore puts in. */
export const continentEvents = new EventEmitter<{ ready: [cid: string, continent: string] }>();

const fileOf = (to: string) => `worldgen-${to}.json`;
const journalOf = (to: string) => `genjournal-${to}`;

/** The continent's plan, from the first continent's worldgen.json (the world, its size) and the
 * landmass: its cells sized to its region count, its own continent listed first. */
async function planContinent(cid: string, map: WorldMapState, to: string): Promise<WorldGenState> {
  const raw = await readCampaignFile(cid, 'worldgen.json');
  if (!raw) throw new Error('The campaign has no worldgen.json to build a continent from');
  const main = loadState(raw);
  const land = landmassOf(map.seed);
  const wanted = pick(sizesOf(main).regions);
  const cells = pickCells(continentCells(land, to, wanted, land.centreHex(to)), wanted);
  const continents = map.world?.continents ?? [];
  return {
    world: main.world, startSlug: '', regionCount: cells.length, ...(main.test ? { test: true } : {}), startGate: 0,
    regions: [],
    pass1: { stocked: false, finished: true, seal: '', worldTimeSecs: 0 },
    pass15: { frame: false, regions: [], map: false },
    // World lore and world state are the whole world's — written once, with the first continent.
    pass2: { regions: [], settlements: [], world: true, worldState: true },
    pass3: { settlements: [], sites: [], pois: [] },
    failures: [], done: false,
    continents: [...continents.filter(c => c.id === to), ...continents.filter(c => c.id !== to)],
    cells, file: fileOf(to), journal: journalOf(to),
  };
}

const running = new Set<string>();

/** Builds continent `to` (or carries on building it) unless it's done or already running. `mode`
 * picks the landing town: a port for a ship, a capital or city for an airship. */
export async function startContinent(cid: string, to: string, mode: VoyageMode, providers?: WorldGenProviders): Promise<void> {
  const key = `${cid}:${to}`;
  if (running.has(key)) return;
  running.add(key);
  try { await buildContinent(cid, to, mode, providers); }
  catch (err) { logError('continentGen', err); }
  finally { running.delete(key); }
}

async function buildContinent(cid: string, to: string, mode: VoyageMode, providers?: WorldGenProviders): Promise<void> {
  const map = await readWorldMap(cid);
  if (!map?.world?.continents.some(c => c.id === to)) return;
  const raw = await readCampaignFile(cid, fileOf(to));
  const saved = raw ? loadState(raw) : null;
  if (saved?.done) return;
  if (await rollBackUnfinished(cid, id => stepDone(saved, id), journalOf(to))) await pruneOrphanPlaces(cid);
  const st = saved ?? await planContinent(cid, map, to);
  const p = providers ?? worldGenProviders(await getConfig());
  const save = saver(cid, st);
  const step = stepper(cid, st, save);
  const books = await openBooks(cid);
  const name = st.continents![0]!.name;
  console.log(`[continent] ${cid}: ${name} ${saved ? 'resuming' : 'starting'}`);
  if (!saved) await save();

  // Every region, each on its own cell.
  if (!st.pass15.frame) {
    await step('regionsFrame', async () => { try {
      const got = await ask<{ regions?: FrameRegion[] }>(p.frame, buildContinentFramePrompt(worldSummary(st), st.continents![0]!, st.regionCount, {
        text: cellsText(st.cells!), start: cellsText(st.cells!.filter(c => c.start)),
      }), { slug: cid, kind: 'regionsFrame', label: `The regions of ${name}` });
      const named = (got.regions ?? []).filter(framed);
      const grids = assignCells(named.map(r => r.grid), st.cells!);
      const factions = new SlugBook(await listEntitySlugs(cid, 'faction'));
      const regions = named.map((r, i) => ({ ...r, grid: grids[i] ?? null })).filter(r => r.grid !== null).map(r => planRegion(r, books.location, factions));
      if (!regions.length) throw new Error(`${name}'s frame came back with no regions`);
      st.regions.push(...regions);
      await Promise.all(regions.map(r => writeRegionEntities(cid, r)));
      st.pass15.frame = true;
      succeeded(st, 'regionsFrame');
    } catch (err) { failed(st, 'regionsFrame', undefined, `The regions of ${name}`, err); } });
    if (!st.pass15.frame) return;
  }

  // Each region's settlements and sites.
  const summary = worldSummary(st);
  await eachLimited(st.regions.filter(r => !st.pass15.regions.includes(r.slug)), region =>
    step(`regionSettlements.${region.slug}`, () => layoutRegion(cid, st, region, p.frame, books.location, summary)));
  if (st.regions.some(r => !st.pass15.regions.includes(r.slug))) return;

  // The continent onto the one world map, and the landing town picked.
  if (!st.pass15.map) {
    await step('map', async () => { try {
      const now = (await readManifest(cid))?.worldTimeSecs ?? 43200;
      await updateWorldMap(cid, m => {
        const regions = st.regions.map(r => ({
          slug: r.slug, name: r.name, grid: r.grid, known: r.known,
          places: [...r.settlements.map(s => ({ ...s, kind: 'settlement' as const })), ...r.sites.map(site => ({ ...site, kind: 'site' as const, known: false }))],
        }));
        const fresh = buildWorldMap(m.seed, regions, '', now, undefined, { id: to, cells: st.cells!, world: m.world! });
        for (const [slug, l] of Object.entries(fresh.locations)) m.locations[slug] ??= l;
        m.roads = [...new Set([...m.roads, ...fresh.roads])];
        const from = m.voyage ? m.locations[m.voyage.from]?.hex : undefined;
        st.startSlug = arrivalFor(m, to, m.voyage?.mode ?? mode, from ?? landmassOf(m.seed).centreHex(to)) ?? '';
      });
      if (!st.startSlug) throw new Error(`${name} has nowhere to land`);
      st.pass15.map = true;
      succeeded(st, 'map');
    } catch (err) { failed(st, 'map', undefined, `Mapping ${name}`, err); } });
    if (!st.pass15.map) return;
  }

  // The landing town, worked out and stocked — then the ship can put in.
  const region = st.regions.find(r => r.settlements.some(s => s.slug === st.startSlug))!;
  const landing = region.settlements.find(s => s.slug === st.startSlug)!;
  if (!st.pass2.settlements.includes(landing.slug)) {
    await step(`settlementLore.${landing.slug}`, () => settlementLore(cid, st, region, landing, p.lore, books));
    if (!st.pass2.settlements.includes(landing.slug)) return;
  }
  if (!st.pass1.stocked) {
    await step(`seedSettlement.${landing.slug}`, async () => {
      await seedSettlement(cid, st, region, landing, p.seed, books);
      st.pass1.stocked = true;
    });
    if (!st.pass1.stocked) return;
  }
  continentEvents.emit('ready', cid, to);

  await runPass2(cid, st, p, save);
  await runPass3(cid, st, p, save);
  st.done = isComplete(st);
  await save();
  console.log(`[continent] ${cid}: ${name} ${st.done ? 'complete' : 'stopped with work left — retried on next start'}`);
}

/** On server start: carry on any continent whose build a restart cut off. */
export async function resumeContinents(): Promise<void> {
  try {
    for (const c of await listCampaigns()) {
      const map = await readWorldMap(c.id);
      for (const cont of map?.world?.continents ?? []) {
        const raw = await readCampaignFile(c.id, fileOf(cont.id));
        if (raw && !loadState(raw).done) void startContinent(c.id, cont.id, map?.voyage?.mode ?? 'ship');
      }
    }
  } catch (err) { logError('continentGen:resume', err); }
}
