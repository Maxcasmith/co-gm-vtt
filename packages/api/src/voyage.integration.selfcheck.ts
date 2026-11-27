// End-to-end check for continents and voyages, with no LLM (LLM_STUB and stub providers). Runnable:
//   LLM_STUB=1 npx tsx src/voyage.integration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
//
// Covers: booking is refused from the wrong kind of town and when someone can't pay; a continent
// built in play lands on its own landmass with a port, its landing town stocked, then the rest; a
// voyage takes the fares, passes its days (clock, a Long Rest a day fed from the party's pooled food, going hungry)
// and lands the party in the far shore's port, in town; a day's event pauses it, the DM is briefed
// (players never see it) and it carries on; a voyage to a shore still generating waits offshore
// and puts in once it's ready.
import assert from 'node:assert';
import type { Character, Hex, WorldGenFailure, WorldMapState } from 'shared';
import { continentAt, hexKey, hexNeighbours, isPort, landmassOf, playerWorldMap, foodPoints, purseCp, voyageQuote } from 'shared';
import { LLM_STUB } from './providers/stub.ts';
import type { StoryProviderAdapter } from './providers/index.ts';
import { deleteCampaign, emptyManifest, getCharacter, listCharacters, readCampaignFile, readManifest, readWorldMap, updateCharacter, updateWorldMap, writeCampaignFile, writeCharacter, writeManifest, writeWorldMap } from './storage.ts';
import { buildWorldMap, continentCells, terrainFor, voyageContext } from './worldMap.ts';
import { carryOn, sailOn, setSail, voyageCheck } from './voyage.ts';
import { continentEvents, startContinent } from './continentGen.ts';
import type { WorldGenProviders, WorldGenState } from './worldGenCore.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-voyage__';
const SEED = 'voyage-selfcheck-seed';
const START = 36000;
const land = landmassOf(SEED);
const ids = land.seeds.filter(s => s.kind === 'continent').map(s => s.id);
const world = { continents: ids.map((id, i) => ({ id, name: `Land ${i}`, hook: `What land ${i} is known for.` })) };
const cells = continentCells(land, 'c0', 2);
const startCell = cells.find(c => c.start)!;

const character = (name: string): Character => ({
  id: `fixture-${name.toLowerCase()}`, campaignId: SLUG, name, species: 'Human', background: 'Soldier', class: 'Fighter', level: 3,
  stats: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '',
  createdAt: new Date().toISOString(), currentHp: 30, maxHp: 30, xp: 0, gold: 500,
  inventory: [{ id: 'r', type: 'item', name: 'Rations', description: '', quantity: 2 }],
} as unknown as Character);

/** Every hex reachable on foot from `from` — over land, across rivers only at bridges. */
function onFoot(map: WorldMapState, from: Hex): Set<string> {
  const terrainAt = terrainFor(map), seen = new Set([hexKey(from)]), stack = [from];
  while (stack.length) {
    const h = stack.pop()!;
    for (const n of hexNeighbours(h)) {
      if (seen.has(hexKey(n)) || terrainAt(n) === 'water' || !terrainAt.crosses(h, n)) continue;
      seen.add(hexKey(n)); stack.push(n);
    }
  }
  return seen;
}
const cutOff = (map: WorldMapState, continent: string, from: Hex) => {
  const reach = onFoot(map, from);
  return Object.entries(map.locations).filter(([, l]) => l.kind !== 'region' && continentAt(map, l.hex) === continent && !reach.has(hexKey(l.hex))).map(([s]) => s);
};

// A tiny far-shore world for the stub model: two regions, each a capital, a port and a town.
let regionNames: string[] = [];
function reply(prompt: string): string {
  if (prompt.includes('skeleton of a continent')) {
    const land = prompt.match(/THIS CONTINENT: (Land \d)/)![1]!;
    regionNames = [`${land} North`, `${land} South`];
    return JSON.stringify({ regions: regionNames.map((name, i) => ({
      name, description: 'Lands.', grid: { col: i, row: 0 }, known: true, capital: `${name} City`, tension: 'rivals',
      faction: { name: `${name} Council`, description: 'rulers', goals: 'rule', methods: 'decree' },
    })) });
  }
  if (prompt.includes('filling in one region')) {
    const name = regionNames.find(r => prompt.includes(`REGION: ${r}`))!;
    return JSON.stringify({
      settlements: [
        { name: `${name} City`, tier: 'capital', type: 'city', hint: 'heart', known: true, brief: { character: 'The capital.' } },
        { name: `${name} Harbour`, tier: 'town', type: 'port', water: 'coast', hint: 'south, 6 leagues', brief: { character: 'A port.' } },
        { name: `${name} Town`, tier: 'town', type: 'town', hint: 'east, 4 leagues', brief: { character: 'A town.' } },
      ],
      sites: [{ name: `${name} Cave`, type: 'cave', hint: 'north, 5 leagues', brief: 'Wolves.' }],
    });
  }
  if (prompt.includes('working out one settlement')) return JSON.stringify({ design: 'Why it is here.', secrets: [], background: 'Trade.', additions: [] });
  if (prompt.includes('working out one region')) return JSON.stringify({ design: 'Why.', background: 'Grain.' });
  if (prompt.includes('stocking one settlement')) {
    const town = prompt.match(/SETTLEMENT: (.+) \(/)![1]!;
    return JSON.stringify({ locations: [{ name: `${town} Docks`, kind: 'docks', description: 'Wet.', hidden: '', npcs: [] }, { name: `${town} Inn`, kind: 'inn', description: 'Warm.', hidden: '', npcs: [] }] });
  }
  if (prompt.includes('wilderness sites')) return JSON.stringify({ sites: [] });
  throw new Error(`unexpected prompt: ${prompt.slice(0, 120)}`);
}
const adapter = (): StoryProviderAdapter => ({
  complete: async p => reply(p), stream: async (p, onToken) => { const t = reply(p); onToken(t); return t; },
  chat: async () => '', validateKey: async () => true,
});
const providers: WorldGenProviders = { frame: adapter(), seed: adapter(), lore: adapter() };

const results: { name: string; ok: boolean }[] = [];
async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); console.info(`  ✔ ${name}`); }
  catch (err) { results.push({ name, ok: false }); console.info(`  ✘ ${name}\n      ${(err as Error).stack}`); }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const quiet = () => { Math.random = () => 0.99; };

async function main(): Promise<void> {
  if (process.env.VERBOSE !== '1') console.log = () => {};
  await deleteCampaign(SLUG);
  const map = buildWorldMap(SEED, [{ slug: 'home', name: 'Home', grid: { col: startCell.col, row: startCell.row }, places: [
    { slug: 'harbour', name: 'Harbour', kind: 'settlement', type: 'port', water: 'coast', tier: 'town', hint: 'east, 5 leagues' },
    { slug: 'home-city', name: 'Home City', kind: 'settlement', type: 'city', tier: 'capital', hint: 'heart', known: true },
    { slug: 'mill-town', name: 'Mill Town', kind: 'settlement', type: 'town', tier: 'town', water: 'river', hint: 'west, 6 leagues' },
  ] }], 'harbour', START, undefined, { id: 'c0', cells, world });
  await writeWorldMap(SLUG, map);
  await writeManifest(SLUG, { ...emptyManifest(), worldTimeSecs: START, currentLocation: 'harbour' });
  await writeCampaignFile(SLUG, 'worldgen.json', JSON.stringify({
    world: { name: 'Testworld', overview: 'A test world.', currentState: 'Trouble.', hooks: [] }, startSlug: 'home-city', regionCount: 1, test: true, startGate: 0,
    regions: [], pass1: { stocked: true, finished: true, seal: '', worldTimeSecs: START }, pass15: { frame: true, regions: [], map: true },
    pass2: { regions: [], settlements: [], world: true, worldState: true }, pass3: { settlements: [], sites: [], pois: [] }, failures: [] as WorldGenFailure[], done: true, continents: world.continents,
  } satisfies WorldGenState));
  for (const n of ['Aria', 'Bex']) await writeCharacter(SLUG, `fixture-${n.toLowerCase()}`, character(n));

  await check('a river town stands beside a river, with no lake carved for it', async () => {
    const terrainAt = terrainFor(map), at = map.locations['mill-town']!.hex;
    assert.ok(hexNeighbours(at).some(n => terrainAt.river(at, n)), `Mill Town at ${hexKey(at)} has no river beside it`);
    assert.ok(hexNeighbours(at).every(n => terrainAt(n) !== 'water' || continentAt(map, n) === null), 'no lake carved beside it');
  });

  await check('booking is refused from the wrong town, or when someone can\'t pay', async () => {
    assert.match(await voyageCheck(SLUG, 'Aria', 'c1', 'airship') as string, /No airships fly from Harbour/);
    await updateCharacter(SLUG, 'fixture-bex', c => ({ ...c, gold: 0 }));
    assert.match(await voyageCheck(SLUG, 'Aria', 'c1', 'ship') as string, /^Bex can't pay/);
    await updateCharacter(SLUG, 'fixture-bex', c => ({ ...c, gold: 500 }));
    const ok = await voyageCheck(SLUG, 'Aria', 'c1', 'ship');
    assert.ok(typeof ok !== 'string' && ok.quote.days >= 1, `quoted: ${JSON.stringify(ok)}`);
  });

  await check('a continent built in play: its own land, a port, the landing town stocked, then the rest', async () => {
    let ready = '';
    continentEvents.once('ready', (_cid, to) => { ready = to; });
    await startContinent(SLUG, 'c1', 'ship', providers);
    assert.strictEqual(ready, 'c1', 'ready fired');
    const m = (await readWorldMap(SLUG))!;
    const there = Object.entries(m.locations).filter(([, l]) => l.kind !== 'region' && continentAt(m, l.hex) === 'c1');
    assert.ok(there.length >= 6, `places on c1: ${there.length}`);
    const regions = Object.values(m.locations).filter(l => l.kind === 'region' && l.name.startsWith('Land 1'));
    assert.strictEqual(regions.length, 2, 'both regions on the map');
    assert.ok(there.some(([, l]) => isPort(l)), 'a port');
    const st = JSON.parse((await readCampaignFile(SLUG, 'worldgen-c1.json'))!) as WorldGenState;
    assert.ok(st.startSlug && Object.values(m.locations).some(l => l.parent === st.startSlug), 'the landing town is stocked');
    assert.ok(isPort(m.locations[st.startSlug]!), 'a ship lands at a port');
    assert.strictEqual(st.done, true, `the rest finished too: ${JSON.stringify(st.failures)}`);
    assert.ok(!Object.values(m.locations).some(l => l.kind !== 'region' && continentAt(m, l.hex) === null), 'nothing at sea');
    // Rivers are crossed only at bridges, yet every place is still reachable on foot from where you land.
    assert.deepStrictEqual(cutOff(m, 'c1', m.locations[st.startSlug]!.hex), [], 'every c1 place reachable on foot');
    assert.deepStrictEqual(cutOff(m, 'c0', m.locations['harbour']!.hex), [], 'every c0 place reachable on foot');
  });

  await check('a voyage takes the fares, passes its days and lands the party in the far port', async () => {
    quiet();
    const before = await listCharacters(SLUG);
    const fromHex = (await readWorldMap(SLUG))!.locations['harbour']!.hex;
    const quote = voyageQuote(land, fromHex, 'c1', 'ship');
    assert.strictEqual(await setSail(SLUG, 'Aria', 'c1', 'ship'), null);
    const m = (await readWorldMap(SLUG))!;
    assert.strictEqual(m.voyage, undefined, 'arrived');
    const town = m.towns?.blue;
    assert.ok(town && isPort(m.locations[town]!) && continentAt(m, m.locations[town]!.hex) === 'c1', `in the far port: ${town}`);
    assert.deepStrictEqual(m.groupHexes.blue, m.locations[town]!.hex, 'standing in it');
    assert.strictEqual((await readManifest(SLUG))!.worldTimeSecs, START + quote.days * 86400, 'a day on the clock per day at sea');
    // Each carries two days' rations, pooled: the party eats a day's worth a head each day until it runs out.
    const pooled = (await Promise.all(before.map(c => getCharacter(SLUG, c.id)))).reduce((n, c) => n + foodPoints(c!), 0);
    assert.strictEqual(pooled, Math.max(0, 2 - quote.days) * 20 * before.length, 'the party ate a day a head per day');
    for (const c of before) {
      const after = (await getCharacter(SLUG, c.id))!;
      assert.strictEqual(purseCp(c) - purseCp(after), quote.fareCp, `${c.name} paid the fare`);
      // Hungry every night after the food ran out; the sixth level kills.
      assert.strictEqual(after.exhaustion ?? 0, Math.min(6, Math.max(0, quote.days - 2)), `${c.name} went hungry the nights after`);
      if (quote.days - 2 >= 6) assert.ok(after.deathState === 'dead' || after.deathState === 'permadead', `${c.name} starved at sea`);
    }
  });

  await check('a day\'s event pauses the voyage, briefs the DM only, and carries on', async () => {
    quiet();
    const m0 = (await readWorldMap(SLUG))!;
    await updateWorldMap(SLUG, m => { m.voyage = { mode: 'ship', from: m0.towns!.blue!, to: 'c0', day: 0, days: 3 }; m.towns = {}; });
    await sailOn(SLUG, true);
    const m = (await readWorldMap(SLUG))!;
    assert.ok(m.voyage?.paused && m.voyage.day === 1 && m.voyage.event, `paused on day 1: ${JSON.stringify(m.voyage)}`);
    assert.match(voyageContext(m)!, /EVENT TODAY — DM EYES ONLY/);
    assert.ok(!('event' in (playerWorldMap(m).voyage ?? {})), 'players never see the event');
    assert.strictEqual(await carryOn(SLUG), null);
    const done = (await readWorldMap(SLUG))!;
    assert.strictEqual(done.voyage, undefined, 'carried on and arrived');
    assert.strictEqual(done.towns?.blue, 'harbour', 'home, at the nearest port');
  });

  await check('a voyage to a shore still generating waits offshore, then puts in', async () => {
    quiet();
    await updateWorldMap(SLUG, m => { m.voyage = { mode: 'airship', from: 'home-city', to: 'c2', day: 1, days: 2 }; m.towns = {}; });
    await sailOn(SLUG);
    assert.strictEqual((await readWorldMap(SLUG))!.voyage?.landing, true, 'waiting offshore');
    await startContinent(SLUG, 'c2', 'airship', providers);
    for (let i = 0; i < 100 && (await readWorldMap(SLUG))!.voyage; i++) await sleep(50);
    const m = (await readWorldMap(SLUG))!;
    assert.strictEqual(m.voyage, undefined, 'landed once ready');
    const town = m.towns?.blue;
    assert.ok(town && m.locations[town]!.airport && continentAt(m, m.locations[town]!.hex) === 'c2', `an airship lands at a city: ${town}`);
  });
}

main()
  .catch(err => { console.info('fatal:', err); results.push({ name: 'fatal', ok: false }); })
  .finally(async () => {
    await deleteCampaign(SLUG).catch(() => {});
    const failed = results.filter(r => !r.ok);
    console.info(`\n${results.length - failed.length}/${results.length} passed`);
    process.exit(failed.length ? 1 : 0);
  });
