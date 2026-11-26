// Runnable check for layered world generation — `tsx src/worldGen.selfcheck.ts` from packages/api.
// Canned model replies (no real model): pass 1 founds the world, works out and stocks the sealed
// starting town on a map of just that town — a failure part-way leaves the game red until a rerun
// carries on from that step, after undoing whatever a crashed step half-wrote; pass 1.5 lays out every region and builds the whole map
// around the town's one gate, then opens the gates; passes 2 and 3 add lore and stock every other
// town. A step that dies part-way is listed as a failure, a retry clears it, and a second run finishes.
import assert from 'node:assert';
import { PERMANENT_GROUP_TRACKS, hexKey, hexNeighbours, isPort, landmassOf, parseHexKey } from 'shared';
import type { StoryProviderAdapter } from './providers/index.ts';
import {
  deleteCampaign, getWorldMeta, listEntitySlugs, listQuestIds, readCampaignFile, readEntity, readEntityQuestIds, readManifest, readQuestsById, readWorldMap,
  readWorldState, readWorldStatus, readWorldVariables, updateWorldMap, updateWorldMeta, updateWorldVariables, writeCampaignFile, writeEntityPart, writeWorldMeta,
} from './storage.ts';
import { readArchive, readEvents } from './storyEvents/store.ts';
import { regionContext } from './session-processor/index.ts';
import {
  confirmSealNote, overNote, retryWorldGenStep, runBackgroundPasses, worldBuildProgress, worldGenEvents, worldGenFailures, type WorldGenProviders, type WorldGenState,
} from './worldGen.ts';
import { townGates } from './townMap.ts';
import { deleteSavedAdventure, isSavedAdventureBuilding, startSavedAdventure } from './adventures/storage.ts';
import { mirrorGeneration, SAVED_ADVENTURES_DIR } from './storage/mirror.ts';
import { getTextStore } from './storage/index.ts';
import { subscribePlanning } from './planningProgress.ts';

// The scene's end note is world fact: no sentence about the party or an "if".
assert.strictEqual(overNote('By 20:00 the cart had left. If the party came late, the yard was empty.'), 'By 20:00 the cart had left.');
assert.strictEqual(overNote('The party missed it.'), 'It is over.');
assert.strictEqual(overNote('By 08:00, the party had left the hall. They then walked to the square.'), 'It is over.', 'a stub and the party\'s "They" both go');
assert.strictEqual(overNote('By 08:00 the cart had gone. They left for the square.'), 'By 08:00 the cart had gone. They left for the square.', 'a "They" with no cut before it stays');
assert.strictEqual(overNote('By 20:00 the cart was loaded, but nobody left the yard because the party never came.'), 'By 20:00 the cart was loaded, but nobody left the yard.', 'cut back to the clause before the party');
assert.strictEqual(overNote('The partygoers went home.'), 'The partygoers went home.', 'a word that only starts with "party" stays');

const SLUG = '__selfcheck-worldgen__';

const REGIONS = ['Ashmoor', 'Tidereach', 'Greyspire'];
const region = (name: string, i: number) => ({
  name, description: `${name} lands.`, grid: [{ col: 1, row: 1 }, { col: 2, row: 1 }, { col: 1, row: 0 }][i], known: true, capital: `${name} City`, tension: 'rivals',
  faction: { name: `${name} Council`, description: 'rulers', goals: 'rule', methods: 'decree' },
});

// The first answer for the starting town leaves its scene out: stocking asks again.
let sceneAsks = 0;
function reply(prompt: string): string {
  if (prompt.includes('founding a sandbox world')) {
    return JSON.stringify({
      world: { name: 'Testworld', overview: 'A test world.', currentState: 'Trouble.', hooks: ['a hook'] },
      region: region('Ashmoor', 0),
      // Coastal, as the model might say — the starting town is kept inland regardless.
      town: { name: 'Millbrook', type: 'town', terrain: 'plains', water: 'coast', hint: 'north, 4 leagues', brief: { character: 'A mill town.' }, seal: 'The reeve has shut the gates to catch a thief.' },
      startingTime: '09:30',
    });
  }
  // One short — the last continents get stand-in names.
  if (prompt.includes('Name each and give it a hook')) {
    return JSON.stringify({ continents: [{ name: 'Homeland', hook: 'Where it starts.' }, { name: 'Ashlands', hook: 'Burned long ago.' }, { name: 'Glasswater', hook: 'Drowned cities.' }] });
  }
  if (prompt.includes('laying out the skeleton')) {
    return JSON.stringify({ regions: REGIONS.map(region).filter(r => r.name !== 'Ashmoor') });
  }
  if (prompt.includes('filling in one region')) {
    const name = REGIONS.find(r => prompt.includes(`REGION: ${r}`))!;
    const bearings = ['north', 'south', 'east', 'west', 'north-east', 'south-west'];
    return JSON.stringify({
      settlements: [
        { name: `${name} City`, tier: 'capital', type: 'city', hint: 'heart', terrain: 'plains', water: null, known: true, brief: { character: 'The capital.' } },
        // Every region has a "Millbrook" — Ashmoor's is the starting town (kept, not repeated); the
        // others get their own slugs.
        ...bearings.map((b, i) => ({ name: i === 0 ? 'Millbrook' : `${name} Town ${i}`, tier: 'town', type: 'town', hint: `${b}, 4 leagues`, terrain: 'plains', water: null, brief: { character: 'A town.', tension: 'bandits' } })),
      ],
      sites: [{ name: `${name} Cave`, type: 'cave', hint: 'north-west, 6 leagues', terrain: 'hills', water: null, brief: 'Wolves.' }],
    });
  }
  if (prompt.includes('stocking one settlement')) {
    const town = prompt.match(/SETTLEMENT: (.+) \(/)![1]!;
    // Pass 3 casts pass 2's secret-holders onto the first two NPCs.
    const castRoles = prompt.includes('CAST —') ? ['head of council', 'foreman'] : [];
    const locations = Array.from({ length: 10 }, (_, i) => ({
      name: i === 0 ? 'The Red Lion' : `${town} Place ${i}`, kind: 'inn', description: 'A room.', hidden: 'SECRET cellar.',
      npcs: [{ name: `${town} Keeper ${i}`, role: 'keeper', race: 'human', occupation: 'keeper', personality: 'gruff', motivation: 'coin', secret: 'debts', factionAffiliation: null, crossFactionTie: null,
        quest: { id: 'lost-ring', name: 'Lost Ring', description: 'Find my ring.' }, castRole: castRoles[i] ?? null }],
    }));
    return JSON.stringify({ locations, missiveBoard: `${town} Place 2`, ...(prompt.includes('When play begins,') && ++sceneAsks > 1 ? { startingLocation: { name: `${town} Place 3`, quest: 'Lost Ring', until: '23:00', happens: 'A cart is loading in the yard.', over: 'The cart left.', wentTo: `${town} Place 1` } } : {}) });
  }
  if (prompt.includes('working out one settlement')) {
    const town = prompt.match(/SETTLEMENT: (.+) \(/)![1]!;
    return JSON.stringify({
      design: `**Why it's here** ${town} sells iron to every side.`,
      secrets: [{ secret: `${town}'s seams are running dry`, holders: [
        { role: 'head of council', knowledge: 'knows', knows: 'Two years of ore left.', silence: 'Neutrality dies with it.', talks: 'Cornered with proof.',
          quest: { id: 'council-quest', name: 'Council Quest', description: 'Carry a sealed offer.' } },
        { role: 'foreman', knowledge: 'suspects', knows: 'Fewer carts each month.', silence: 'Blames the council.', talks: 'Over a drink.',
          quest: { id: 'foreman-quest', name: 'Foreman Quest', description: 'Check the deep seam.' } },
      ] }],
      background: town === 'Millbrook' ? 'Mills grain.' : 'Walled; imports grain.',
      additions: town.endsWith(' City') ? [{ location: { name: 'Toll House', kind: 'toll', description: 'A gate.', hidden: 'Bribes.' }, npcs: [] }] : [],
    });
  }
  if (prompt.includes('working out one region')) {
    const name = REGIONS.find(r => prompt.includes(`REGION: ${r}`))!;
    return JSON.stringify({ design: `**Why it's here** ${name} feeds the war.`, background: `${name} runs on grain.` });
  }
  if (prompt.includes('tying a sandbox world')) {
    return JSON.stringify({ history: 'Old wars.', tradeRoutes: ['Ashmoor to Tidereach: grain by the coast road'], countdown: 'Famine in a week.', acts: [{ act: 1, conditions: ['x'] }] });
  }
  if (prompt.includes('world state tracker')) {
    return JSON.stringify({ dayNumber: 1, totalHoursElapsed: 0, actors: [{ id: 'council', name: 'Council', type: 'faction', ultimateGoal: 'rule', totalDays: 30, daysElapsed: 0, milestones: [], currentStatus: 'ruling', status: 'active' }] });
  }
  if (prompt.includes('wilderness sites')) {
    const name = REGIONS.find(r => prompt.includes(`REGION: ${r}`))!;
    return JSON.stringify({ sites: [{ name: `${name} Cave`, description: 'A dark mouth.', hidden: 'Wolf den.', quest: { id: 'wolves', name: 'Wolves', description: 'Clear the den.' } }] });
  }
  throw new Error(`unexpected prompt: ${prompt.slice(0, 120)}`);
}

const prompts: string[] = [];
let completions = 0;
const adapter = (fail?: (prompt: string) => boolean): StoryProviderAdapter => {
  const answer = async (prompt: string) => { if (fail?.(prompt)) throw new Error('model down'); prompts.push(prompt); return reply(prompt); };
  return {
    // Planning calls must stream — a whole-reply completion here is a regression.
    complete: async prompt => { completions++; return answer(prompt); },
    stream: async (prompt, onToken) => { const text = await answer(prompt); onToken(text); return text; },
    chat: async () => '', validateKey: async () => true,
  };
};
const good: WorldGenProviders = { frame: adapter(), seed: adapter(), lore: adapter() };

/** What /generate writes before handing a campaign to the background passes. */
const create = (slug: string, id: string, extra: { savedAdventure?: string; testWorld?: boolean } = {}) => Promise.all([
  writeWorldMeta(slug, { id, name: 'Testworld', campaignDir: slug, type: 'campaign', concept: { name: 'Test', description: 'A test.' }, generating: {}, ...extra }),
  writeCampaignFile(slug, 'meta.json', JSON.stringify({ tags: ['fantasy'], concept: { name: 'Test', description: 'A test.' } })),
]);
const status = async (slug: string) => readWorldStatus(slug, (await getWorldMeta(slug))!);
const stockingFails = (p: string) => p.includes('stocking one settlement');

await deleteCampaign(SLUG);
// Generated alongside, as /generate does for a campaign (storage/mirror.ts).
const ADVENTURE = await startSavedAdventure('Testworld', 'campaign');
try {
  await mirrorGeneration(SLUG, ADVENTURE, () => create(SLUG, 'seed-1', { savedAdventure: ADVENTURE }));
  assert.strictEqual(await status(SLUG), 'pending', 'red from the start');

  // ── Pass 1 fails at stocking the town: red, and the steps before it kept ──
  const started: string[] = [];
  let open = 0;
  const unsubscribe = subscribePlanning(SLUG, e => {
    if (e.type === 'start') { started.push(e.stream.label); open++; }
    if (e.type === 'end') open--;
  });
  await runBackgroundPasses(SLUG, { ...good, seed: adapter(stockingFails) });
  assert.strictEqual(await status(SLUG), 'failed', 'red, failed');
  assert.strictEqual((await getWorldMeta(SLUG))!.generating?.error, 'model down');
  assert.deepStrictEqual(started.slice(0, 4), ['The world and the starting town', 'The continents', 'Millbrook: design and secrets', 'Stocking Millbrook'], 'pass 1 is four streamed calls');
  assert.ok((await getWorldMeta(SLUG))!.genre, 'the genre classified in pass 1');

  // A crash part-way through the stocking step: it had made an NPC, and a place on the map.
  await writeEntityPart(SLUG, 'npc', 'ghost', 'profile', '# Ghost\n');
  await updateWorldMap(SLUG, m => { m.locations['ghost-inn'] = { name: 'Ghost Inn', hex: m.locations['millbrook']!.hex, kind: 'site', parent: 'millbrook', known: false, revealed: false, aliases: [] }; });
  await writeCampaignFile(SLUG, 'genjournal/seedSettlement.millbrook.json', JSON.stringify({ text: [`campaigns/${SLUG}/entities/npc/ghost/profile.md`], media: [] }));
  // Play while red: a character made in the lobby is never touched.
  await writeEntityPart(SLUG, 'npc', 'played', 'profile', '# Played\n');

  // ── The retry carries on from stocking: the seed and the town's lore aren't asked again ──
  const seeds = prompts.filter(p => p.includes('founding a sandbox world')).length;
  // The frame fails, so pass 1.5 stops short of the map and the gates stay shut.
  await runBackgroundPasses(SLUG, { ...good, frame: adapter(p => p.includes('laying out the skeleton')) });
  unsubscribe();
  assert.strictEqual(open, 0, 'every stream ended');
  assert.strictEqual(prompts.filter(p => p.includes('founding a sandbox world')).length, seeds, 'the seed isn\'t redone');
  assert.ok(prompts.filter(p => p.includes('For now nobody may leave this town')).length === 3, 'the town\'s lore (once) and stocking (twice: its scene was left out) keep their quests inside the walls');
  assert.strictEqual(sceneAsks, 2, 'a stocking answer with no starting scene is asked once more');
  assert.ok(!prompts.some(p => p.includes('nobody may leave this town') && p.includes('The reeve')), 'never with the seal\'s reason: it would become the scene');
  const npcs = await listEntitySlugs(SLUG, 'npc');
  assert.ok(!npcs.includes('ghost') && npcs.includes('played'), `the crashed step's NPC is gone, play's stays: ${npcs}`);
  assert.ok(!(await readWorldMap(SLUG))!.locations['ghost-inn'], 'and its map place');
  assert.deepStrictEqual(await getTextStore().list(`campaigns/${SLUG}/genjournal`), [], 'no journals left');
  assert.strictEqual(await status(SLUG), 'building', 'playable: yellow');
  const seal = 'The reeve has shut the gates to catch a thief.';
  assert.deepStrictEqual((await getWorldMeta(SLUG))!.seal, { reason: seal, asked: false }, 'the town is sealed');
  await updateWorldMeta(SLUG, m => { m.seal!.asked = true; }); // the party tries to leave
  const savedFile = (file: string) => getTextStore().get(`${SAVED_ADVENTURES_DIR}/${ADVENTURE}/${file}`);
  assert.ok((await savedFile('worldgen.json')) && (await savedFile('manifest.json')), 'pass 1 lands in the saved adventure too');
  const sealNote = () => readEntity(SLUG, 'location', 'millbrook', ['seal']);
  assert.ok((await sealNote())?.startsWith(`## The town is sealed\n${seal}`), 'the town\'s own seal part tells the DM why');
  assert.strictEqual((await readWorldVariables(SLUG)).sealNoteConfirmed, true, 'read back and confirmed');
  // Once confirmed, the check is skipped: a note lost after that isn't looked for.
  const sealPath = `campaigns/${SLUG}/entities/location/millbrook/seal.md`;
  await getTextStore().delete(sealPath);
  await confirmSealNote(SLUG);
  assert.strictEqual(await sealNote(), null, 'confirmed — skipped');
  // Unconfirmed (a write that never landed), session start puts it back.
  await updateWorldVariables(SLUG, v => { delete v.sealNoteConfirmed; });
  await confirmSealNote(SLUG);
  assert.ok((await sealNote())?.startsWith('## The town is sealed'), 'unconfirmed — rewritten');
  assert.strictEqual((await readWorldVariables(SLUG)).sealNoteConfirmed, true, 'and confirmed');
  // A whole-file world.json write (the session-start worldGenSeen) can't touch it.
  await writeWorldMeta(SLUG, (await getWorldMeta(SLUG))!);
  assert.strictEqual((await readWorldVariables(SLUG)).sealNoteConfirmed, true, 'kept apart from world.json');
  assert.ok(await savedFile('entities/location/millbrook/profile.md'), 'the town is in the saved adventure');
  assert.strictEqual(await savedFile('entities/location/millbrook/seal.md'), null, 'the seal is play — never in the saved adventure');

  const firstMap = (await readWorldMap(SLUG))!;
  let st = JSON.parse((await readCampaignFile(SLUG, 'worldgen.json'))!) as WorldGenState;
  assert.strictEqual(st.startSlug, 'millbrook');
  assert.deepStrictEqual(Object.values(firstMap.locations).filter(l => l.kind === 'settlement').map(l => l.name), ['Millbrook'], 'only the starting town is on the map');
  assert.strictEqual(firstMap.locations['millbrook']!.water, undefined, 'the starting town is inland');
  assert.deepStrictEqual(firstMap.roads, [hexKey(hexNeighbours(firstMap.locations['millbrook']!.hex)[st.startGate]!)], 'one road hex, on the gate side');
  const gate = townGates(firstMap, 'millbrook');
  assert.strictEqual(gate.length, 1, 'the town map gets exactly one gate');

  const manifest = (await readManifest(SLUG))!;
  assert.strictEqual(manifest.worldTimeSecs, 9 * 3600 + 30 * 60);
  assert.strictEqual(manifest.currentLocation, 'millbrook', 'session one opens at the town itself, arriving at its gate');
  const scene = st.pass1.startLocation!;
  assert.ok((await readEntity(SLUG, 'location', scene))?.includes('A cart is loading in the yard.'), 'the starting scene\'s start fired: its note is on its place');
  const [pendingEvents, firedEvents] = await Promise.all([readEvents(SLUG), readArchive(SLUG)]);
  const sceneEnd = pendingEvents.find(e => e.id.endsWith('-end') && e.source === 'world');
  assert.ok(sceneEnd && firedEvents.some(e => e.id === sceneEnd.id.replace(/-end$/, '-start') && e.status === 'DEPLOYED'), 'the scene\'s start fired and its end waits');
  assert.strictEqual(sceneEnd.triggers[0]!.world_time_reached, (9.5 + 10) * 3600, 'an "until" past 10 hours is held to 10');
  assert.ok(sceneEnd.effects.some(fx => fx.type === 'notes:add' && fx.entity.slug !== scene), 'its end note goes where its people went too');
  const [sceneQuest] = await readQuestsById(SLUG, [sceneEnd.linkedQuest!]);
  assert.strictEqual(sceneQuest?.relatedLocation, scene, 'the scene belongs to a quest of its own place');
  assert.strictEqual(firstMap.locations[scene]!.parent, 'millbrook', 'the starting scene is inside the start town, on the map');
  const undiscovered = await listQuestIds(SLUG, 'undiscovered');
  assert.strictEqual(undiscovered.length, 10, 'only the start town is stocked in pass 1 — every NPC with a quest');
  assert.strictEqual((await readEntityQuestIds(SLUG, 'location', scene)).length, 1, 'quest hooked on its location');
  assert.ok((await readEntity(SLUG, 'location', 'millbrook-place-2', ['missive-board']))?.startsWith('## Missive Board'), 'the town\'s missive board hangs where stocking put it');
  assert.ok((await readEntity(SLUG, 'location', 'millbrook', ['background']))?.includes('## Secrets'), 'starting town design and secrets in pass 1');
  assert.ok(!(await readEntity(SLUG, 'location', 'ashmoor', ['background'])), 'the starting region\'s lore waits for pass 2');
  assert.deepStrictEqual([st.pass2.regions, st.pass2.settlements], [[], ['millbrook']], 'pass 2 skips the town, not its region');
  assert.ok((await readEntity(SLUG, 'npc', 'millbrook-keeper-0'))?.includes('Two years of ore left.'), 'starting town\'s secret-holders cast when it\'s stocked');

  // ── Background passes: the seeding model dies, so pass 3 is left unfinished ──
  let gatesOpened = '';
  worldGenEvents.once('gatesOpen', s => { gatesOpened = s; });
  await runBackgroundPasses(SLUG, { ...good, seed: adapter(p => p.includes('stocking one settlement') || p.includes('wilderness sites')) });
  st = JSON.parse((await readCampaignFile(SLUG, 'worldgen.json'))!) as WorldGenState;
  assert.deepStrictEqual(st.pass15, { frame: true, regions: st.regions.map(r => r.slug), map: true }, 'pass 1.5 done');
  assert.strictEqual(gatesOpened, SLUG, 'the gates opened — announced, since the party tried to leave');
  assert.deepStrictEqual((await getWorldMeta(SLUG))!.seal, { reason: seal, asked: true, open: true }, 'the seal waits for the DM to announce it');
  assert.ok((await sealNote())?.startsWith(`## The town's lock-in is lifted\nIt was: ${seal}`), 'the town\'s seal part now says it\'s lifted');
  assert.strictEqual((await readWorldVariables(SLUG)).sealNoteConfirmed, true, 'the lifted note confirmed too');
  assert.strictEqual(await savedFile('entities/location/millbrook/seal.md'), null, 'still not in the saved adventure');
  assert.strictEqual(await savedFile('worldVariables.json'), null, 'nor its flag');

  const map = (await readWorldMap(SLUG))!;
  const settlements = Object.entries(map.locations).filter(([, l]) => l.kind === 'settlement');
  assert.strictEqual(settlements.length, 21, '3 regions × (capital + 6 towns), the starting town kept');
  assert.ok(map.locations['millbrook-tidereach'] && !map.locations['millbrook-ashmoor'], 'the start not repeated; other Millbrooks get their own slugs');
  assert.strictEqual(new Set(settlements.map(([, l]) => hexKey(l.hex))).size, 21, 'no two settlements share a hex');
  const town = map.locations['millbrook']!;
  const ring = hexNeighbours(town.hex).map(hexKey);
  assert.deepStrictEqual(ring.filter(k => map.roads.includes(k)), [ring[st.startGate]], 'the only road touching the town is on its gate side');
  assert.ok(!Object.values(map.locations).some(l => l.kind !== 'region' && ring.includes(hexKey(l.hex))), 'nothing stands next to the town');
  assert.deepStrictEqual(townGates(map, 'millbrook'), gate, 'the town map\'s gate still matches');
  assert.ok(town.visitedAt !== undefined && town.revealed, 'the town keeps its visit');
  assert.strictEqual(map.locations[scene]!.parent, 'millbrook', 'the town\'s places came across');
  const track = PERMANENT_GROUP_TRACKS[0]!;
  assert.strictEqual(hexKey(map.groupHexes[track]!), hexKey(town.hex), 'the party is still in the town');
  assert.strictEqual(map.towns?.[track], 'millbrook');

  // ── Continents: the map sits on the seed's landmass ──
  const land = landmassOf(map.seed);
  const continentIds = land.seeds.filter(s => s.kind === 'continent').map(s => s.id);
  assert.deepStrictEqual(map.world?.continents.map(c => c.id), continentIds, 'one name and hook per continent');
  assert.deepStrictEqual(map.world!.continents.slice(0, 2).map(c => c.name), ['Homeland', 'Ashlands'], 'names from the seed call, in order');
  assert.strictEqual(map.world!.name, 'Testworld', 'the world\'s name on the map, kept through the rebuild');
  assert.ok(map.world!.continents.every(c => c.name), 'a continent the model left out still gets a name');
  assert.ok(prompts.some(p => p.includes('Name each and give it a hook') && p.includes(`Exactly ${continentIds.length} continents`)), 'every continent named in its own call');
  assert.ok(prompts.some(p => p.includes('laying out the skeleton') && p.includes('CELLS (col, row')), 'the frame gets the continent\'s cells');
  const placed = Object.entries(map.locations).filter(([, l]) => l.kind !== 'region');
  assert.deepStrictEqual(placed.filter(([, l]) => land.sample(l.hex).owner !== 'c0').map(([s]) => s), [], 'every place stands on the starting continent');
  assert.ok(map.roads.every(k => land.sample(parseHexKey(k)).owner === 'c0'), 'roads never cross the sea');
  const ports = settlements.filter(([, l]) => isPort(l));
  assert.ok(ports.length >= 1, 'at least one port');
  assert.ok(ports.every(([, l]) => hexNeighbours(l.hex).some(n => !land.sample(n).owner)), 'ports stand on the shore');
  assert.ok(settlements.filter(([, l]) => l.airport).length >= 3, 'capitals have airports');
  assert.ok(!settlements.some(([s, l]) => l.airport && !/ City$/.test(map.locations[s]!.name)), 'only capitals and cities');
  const regionHearts = Object.values(map.locations).filter(l => l.kind === 'region').map(l => hexKey(l.hex));
  assert.strictEqual(new Set(regionHearts).size, regionHearts.length, 'every region on its own cell');

  assert.strictEqual(st.done, false, 'a failed pass is not done');
  assert.strictEqual(await isSavedAdventureBuilding(ADVENTURE), true, 'the saved adventure is building while the world is');
  assert.ok(JSON.parse((await savedFile('map.json'))!).locations['millbrook-tidereach'], 'the background passes land in the saved adventure');
  const partial = await worldBuildProgress(SLUG);
  assert.ok(partial && partial.done < partial.total && partial.etaSecs > 0, `progress shows work left: ${JSON.stringify(partial)}`);
  const failures = await worldGenFailures(SLUG);
  assert.strictEqual(failures.filter(f => f.step === 'seedSettlement').length, 20, `every unstocked town listed: ${failures.map(f => f.label)}`);
  assert.ok(failures.every(f => f.error === 'model down'));
  assert.strictEqual(st.pass2.regions.length, 3, 'pass 2 finished, the starting region included');
  assert.ok((await readEntity(SLUG, 'location', 'ashmoor', ['background']))?.includes('Ashmoor feeds the war.'), 'starting region design in pass 2');
  const millbrook = (await readEntity(SLUG, 'location', 'millbrook-tidereach', ['background']))!;
  assert.ok(/## Design Notes[\s\S]*## Secrets[\s\S]*seams are running dry[\s\S]*## Background\nMills grain\./.test(millbrook), `design, then secrets, then logistics:\n${millbrook}`);
  assert.ok((await readCampaignFile(SLUG, 'world.md'))?.includes('## Trade Routes'), 'world lore appended');
  assert.ok((await readWorldState(SLUG))?.actors.length, 'world-state made in pass 2');
  assert.ok(map.locations['toll-house'], 'logistics addition placed inside its settlement');

  // ── Retry one failed step ──
  const tidereachTown = failures.find(f => f.target === 'millbrook-tidereach')!;
  assert.strictEqual(await retryWorldGenStep(SLUG, tidereachTown.step, tidereachTown.target, good), null);
  assert.ok(!(await worldGenFailures(SLUG)).some(f => f.target === 'millbrook-tidereach'), 'a successful retry clears its failure');
  assert.ok(Object.values((await readWorldMap(SLUG))!.locations).some(l => l.parent === 'millbrook-tidereach'), 'the retried town is stocked, inside it');
  assert.match((await retryWorldGenStep(SLUG, 'regionSettlements', 'tidereach', good))!, /map is already built/, 'a region can\'t be laid out after the map');

  // ── Restart: the rest gets done ──
  await runBackgroundPasses(SLUG, good);
  st = JSON.parse((await readCampaignFile(SLUG, 'worldgen.json'))!) as WorldGenState;
  assert.strictEqual(st.done, true, 'finished on the second run');
  assert.strictEqual(await status(SLUG), 'ready', 'green');
  assert.deepStrictEqual(st.failures, [], 'nothing left failed');
  assert.strictEqual(await worldBuildProgress(SLUG), null, 'no progress once complete');
  assert.strictEqual(st.pass3.settlements.length, 20, 'every other settlement stocked');
  assert.ok((await readEntity(SLUG, 'location', 'ashmoor-cave'))?.includes('A dark mouth.'), 'site described');
  // 10 per stocked town (cast NPCs carry their holder quest instead), plus 3 sites.
  assert.strictEqual((await listQuestIds(SLUG, 'undiscovered')).length, 10 * 21 + 3, 'a quest per NPC, plus one per site');
  assert.ok((await readEntity(SLUG, 'npc', 'tidereach-town-2-keeper-1'))?.includes('Fewer carts each month.'), 'pass 3 casts the secret-holders as NPCs');
  assert.strictEqual(completions, 0, 'every Planning call streamed');
  assert.strictEqual(await isSavedAdventureBuilding(ADVENTURE), false, 'the saved adventure is finished with the world');
  assert.strictEqual(JSON.parse((await savedFile('worldgen.json'))!).done, true);

  // A worldgen.json from before pass 1.5 reads as having it done (its map is already whole).
  const { pass1: _p1, pass15: _p, failures: _f, ...legacy } = st;
  await writeCampaignFile(SLUG, 'worldgen.json', JSON.stringify(legacy));
  assert.strictEqual(await worldBuildProgress(SLUG), null, 'a legacy finished world stays finished');

  // The DM's per-turn context: this region, its faction, this town — nothing from other regions.
  const finalMap = (await readWorldMap(SLUG))!;
  const ctx = (await regionContext(SLUG, finalMap, finalMap.locations['millbrook']!.hex, scene)).join('\n');
  assert.ok(ctx.includes('Ashmoor runs on grain.') && ctx.includes('Ashmoor feeds the war.') && ctx.includes('Ashmoor Council'), `region design, lore and faction: ${ctx}`);
  assert.ok(ctx.includes('### Settlement'), 'the town the starting spot is in');
  assert.ok(!ctx.includes('Tidereach runs on grain.'), 'other regions stay out');

  // ── A small test world (AppConfig.devTestWorlds): every prompt asks for the test sizes ──
  const TEST = '__selfcheck-worldgen-test__';
  await deleteCampaign(TEST);
  try {
    const from = prompts.length;
    await create(TEST, 'seed-2', { testWorld: true });
    await runBackgroundPasses(TEST, good);
    const asked = prompts.slice(from);
    const of = (marker: string) => asked.filter(p => p.includes(marker));
    assert.strictEqual(JSON.parse((await readCampaignFile(TEST, 'worldgen.json'))!).test, true, 'kept for every later pass');
    assert.match(of('laying out the skeleton')[0]!, /Exactly 1 regions/, 'two regions, the starting one included');
    assert.ok(of('filling in one region').every(p => /Sites: 1 wilderness place \(/.test(p)), 'one site a region');
    const ashmoor = of('filling in one region').find(p => p.includes('REGION: Ashmoor'))!;
    assert.match(ashmoor, /exactly 0 towns/, 'the starting region\'s town is the starting town');
    assert.match(of('filling in one region').find(p => p.includes('REGION: Tidereach'))!, /exactly 1 towns/);
    assert.ok(!of('filling in one region').some(p => p.includes('one lesser city')), 'no lesser cities');
    assert.ok(of('stocking one settlement').every(p => p.includes('Exactly 3 locations') && p.includes('- 1 NPC per location')), 'three places, one NPC each');
    assert.ok(of('working out one settlement').every(p => p.includes('Then the secrets: 1 hidden truth ') && p.includes('name 2 holders') && p.includes('"additions": 0 places')), 'one secret, two holders, no additions');
    assert.ok(prompts.slice(0, from).some(p => p.includes('Exactly 10 locations') || p.includes('Exactly 11') || p.includes('Exactly 12')), 'full size unchanged');
  } finally {
    await deleteCampaign(TEST);
  }

  console.log('worldGen selfcheck passed');
} finally {
  await Promise.all([deleteCampaign(SLUG), deleteSavedAdventure(ADVENTURE)]);
}
