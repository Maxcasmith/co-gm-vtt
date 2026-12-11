// End-to-end check for world-map travel over real sockets against a real in-process server, with
// no LLM (LLM_STUB — see providers/stub.ts). No test framework in this repo, so this is the one
// runnable check:
//   LLM_STUB=1 npx tsx src/worldMap.integration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign (never a real one) and deletes it afterwards, pass or fail.
//
// Covers: players only ever receive visible locations, travel is refused outside a session and
// for a broken route, a split group travels alone (the other group's hex doesn't move), the shared
// clock moves by the route's hours, the Virtual DM reports the trip, route previews reach
// only the traveller's group, you can't join a group standing on another hex, a trip stops on a
// discovery with the rest of the route kept, a search finds a hidden cave then hits the March cap, and
// the sealed starting town catches a way out until its gates open.
import assert from 'node:assert';
import { answerPoll, openPollOf } from './polls.ts';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { Character, LocationDetail, PlayerWorldMap, RoutePreview, TownMap, TownState } from 'shared';
import { MARCH_STEP_MS, findRoute, hexDistance, hexEquals, hexNeighbours, trackTown } from 'shared';
import { LLM_STUB } from './providers/stub.ts';
import { deleteCampaign, readCampaignFile, getCharacter, writeCharacter, updateCharacter, updateWorldMap, writeWorldMap, writeManifest, emptyManifest, readWorldMap, readManifest, readEntity, listEntitySlugs, writeEntityPart, upsertQuests, writeWorldMeta, getWorldMeta, updateWorldMeta } from './storage.ts';
import { applyEffects, triesToLeaveSealedTown } from './effects.ts';
import { processVdmResponse } from './tag-processor.ts';
import { httpServer, activeSessions } from './state.ts';
import { registerSocketHandlers } from './socketHandlers/index.ts';
import { issueToken } from './characterAuth.ts';
import { addPlacesInside, buildWorldMap, eventBrief, terrainFor, trackHex } from './worldMap.ts';
import { getPartyGroups } from './partyGroups.ts';
import { addEvents, readArchive, readEvents } from './storyEvents/store.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-world-map__';
const NAMES = ['Aria', 'Bex'] as const;
type Name = (typeof NAMES)[number];
const idOf = (n: string) => `fixture-${n.toLowerCase()}`;
const START_SECS = 50400;

function character(name: string): Character {
  return {
    id: idOf(name), campaignId: SLUG, name, species: 'Human', background: 'Soldier', class: 'Fighter', level: 3,
    stats: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skillProficiencies: [],
    password: 'x', portraitPath: '', tokenPath: '', createdAt: new Date().toISOString(),
    currentHp: 30, maxHp: 30, xp: 0, inventory: [],
  } as unknown as Character;
}

const map = buildWorldMap('integration-seed', [
  { slug: 'the-pembroke-coast', name: 'The Pembroke Coast', grid: { col: 2, row: 1 }, places: [
    { slug: 'saundersfoot', name: 'Saundersfoot', kind: 'settlement', hint: 'heart', water: 'coast' },
    { slug: 'tenby', name: 'Tenby', kind: 'settlement', hint: 'north-east, 4 leagues', known: true },
  ] },
  { slug: 'preseli-hills', name: 'Preseli Hills', grid: { col: 2, row: 0 }, known: false, places: [{ slug: 'crymych', name: 'Crymych', kind: 'settlement', hint: 'north, 3 leagues' }] },
], 'saundersfoot', START_SECS);
addPlacesInside(map, 'saundersfoot', [{ slug: 'the-hope-and-anchor', name: 'The Hope and Anchor' }]);

type Received = { ev: string; args: unknown[] };
const inbox: Record<Name, Received[]> = { Aria: [], Bex: [] };
const sockets = {} as Record<Name, Socket>;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitFor(what: string, pred: () => boolean, ms = 8000): Promise<void> {
  const until = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > until) throw new Error(`timed out waiting for: ${what}`);
    await sleep(50);
  }
}
/** Red's last trip finished walking on the server's clock — a new trip mid-march is refused ("still marching"), and the
 * checks run faster than a march walks. */
async function marchDone(): Promise<void> {
  const walking = (await readWorldMap(SLUG))!.marches?.red;
  if (walking) await sleep(Math.max(0, walking.startedAt + walking.walked.length * MARCH_STEP_MS - Date.now()) + 50);
}
const got = (n: Name, ev: string, match: (a: unknown[]) => boolean = () => true) => inbox[n].some(r => r.ev === ev && match(r.args));
const last = <T>(n: Name, ev: string) => inbox[n].filter(r => r.ev === ev).at(-1)?.args[0] as T | undefined;
const clear = () => { for (const n of NAMES) inbox[n].length = 0; };

const results: { name: string; ok: boolean }[] = [];
async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); console.info(`  ✔ ${name}`); }
  catch (err) { results.push({ name, ok: false }); console.info(`  ✘ ${name}\n      ${(err as Error).message}`); }
}

async function main(): Promise<void> {
  if (process.env.VERBOSE !== '1') console.log = () => {};
  await deleteCampaign(SLUG);
  for (const n of NAMES) await writeCharacter(SLUG, idOf(n), character(n));
  await writeWorldMap(SLUG, map);
  await writeManifest(SLUG, { ...emptyManifest(), worldTimeSecs: START_SECS, currentLocation: 'the-hope-and-anchor' });

  registerSocketHandlers();
  await new Promise<void>(r => httpServer.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  for (const n of NAMES) {
    const { token, fields } = issueToken({}, 'x');
    await updateCharacter(SLUG, idOf(n), c => ({ ...c, ...fields }));
    const s = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, characterId: idOf(n), token } });
    s.onAny((ev: string, ...args: unknown[]) => inbox[n].push({ ev, args }));
    await new Promise<void>(r => s.on('connect', () => r()));
    sockets[n] = s;
  }

  const route = findRoute(terrainFor(map), trackHex(map, 'blue'), map.locations['tenby']!.hex)!;

  await check('on join, players get the map with hidden places stripped', async () => {
    await waitFor('map:state on join', () => NAMES.every(n => got(n, 'map:state')));
    const m = last<PlayerWorldMap>('Aria', 'map:state')!;
    assert.ok(m.locations['tenby'], 'known place sent');
    assert.ok(m.locations['saundersfoot'], 'start sent');
    assert.ok(!m.locations['crymych'], 'hidden place never sent');
    assert.ok(!m.locations['preseli-hills'], 'hidden region never sent');
    const crymych = map.locations['crymych']!.hex;
    assert.ok(m.anchors.some(a => a.hex.q === crymych.q && a.hex.r === crymych.r), 'but its terrain anchor is, so terrain matches');
  });

  await check('on join, the party (in Saundersfoot) gets its town map, laid out and saved', async () => {
    await waitFor('town:state on join', () => NAMES.every(n => got(n, 'town:state')));
    const { town, hub } = last<TownState>('Bex', 'town:state')!;
    assert.ok(town, 'Saundersfoot has a place, so it is laid out');
    assert.strictEqual(town.name, 'Saundersfoot');
    assert.strictEqual(hub, 'the-hope-and-anchor', 'the marker is at the inn');
    assert.strictEqual(town.names['the-hope-and-anchor'], 'The Hope and Anchor');
    assert.ok(town.buildings.filter(b => !b.place).length > 20, 'plenty of empty buildings');
    assert.ok(!('seed' in town) && !('hubs' in town), 'no layout internals sent');
    assert.ok(await readCampaignFile(SLUG, 'town-maps/saundersfoot.json'), 'saved');
  });

  await check('travel is refused outside a running session', async () => {
    clear();
    sockets.Aria.emit('map:travel', { hexes: route.hexes });
    await waitFor('blocked', () => got('Aria', 'combat:attack:blocked'));
    assert.deepStrictEqual((await readWorldMap(SLUG))!.groupHexes.blue, map.groupHexes.blue);
  });

  activeSessions.set(SLUG, 'fixture-session');

  await check('a broken route is refused and changes nothing', async () => {
    clear();
    sockets.Aria.emit('map:travel', { hexes: [{ q: 30, r: 30 }] });
    await waitFor('blocked', () => got('Aria', 'combat:attack:blocked'));
    assert.strictEqual((await readManifest(SLUG))!.worldTimeSecs, START_SECS);
  });

  await check('Aria splits off to red', async () => {
    sockets.Aria.emit('groups:move', { track: 'red' });
    await waitFor('Aria on red', () => got('Bex', 'groups:update', a => (a[0] as { members: Record<string, string> }).members['Aria'] === 'red'));
  });

  await check('a route preview reaches only the sender\'s group, with server-checked hours', async () => {
    clear();
    sockets.Aria.emit('map:route:preview', { hexes: route.hexes });
    await waitFor('Aria sees her preview', () => got('Aria', 'map:route:preview'));
    const p = last<RoutePreview>('Aria', 'map:route:preview')!;
    assert.strictEqual(p.hours, route.hours);
    assert.strictEqual(p.track, 'red');
    await sleep(300);
    assert.ok(!got('Bex', 'map:route:preview'), 'Bex is on another track');
  });

  await check('while the starting town is sealed, a way out is caught before it applies; once open, it isn\'t', async () => {
    await writeWorldMeta(SLUG, { id: SLUG, name: 'Selfcheck', campaignDir: SLUG, type: 'campaign', seal: { reason: 'The gates are shut.', asked: false } });
    assert.ok(await triesToLeaveSealedTown(SLUG, [{ type: 'leave', locationName: 'Saundersfoot' }], ['Aria']), 'LEAVE caught');
    assert.strictEqual((await getWorldMeta(SLUG))!.seal!.asked, true, 'the attempt is remembered for the announcement');
    assert.ok(!(await triesToLeaveSealedTown(SLUG, [{ type: 'travel', locationName: 'The Hope and Anchor' }], ['Aria'])), 'moving inside town is fine');
    assert.ok(await triesToLeaveSealedTown(SLUG, [{ type: 'travel', locationName: 'Tenby' }], ['Aria']), 'TRAVEL out of town caught');
    await applyEffects(SLUG, [{ type: 'leave', locationName: 'Saundersfoot' }], ['Aria']);
    assert.strictEqual(trackTown((await readWorldMap(SLUG))!, 'red'), 'saundersfoot', 'the backstop drops a LEAVE that got through');
    await updateWorldMeta(SLUG, m => { m.seal!.open = true; });
    assert.ok(!(await triesToLeaveSealedTown(SLUG, [{ type: 'leave', locationName: 'Saundersfoot' }], ['Aria'])), 'open gates let LEAVE through');
  });

  await check('in town, hex travel is refused; LEAVE walks red out onto the hex map', async () => {
    assert.strictEqual(trackTown((await readWorldMap(SLUG))!, 'red'), 'saundersfoot', 'an unmoved track is where the party started');
    clear();
    sockets.Aria.emit('map:travel', { hexes: route.hexes });
    await waitFor('blocked', () => got('Aria', 'combat:attack:blocked', a => (a[0] as { reason: string }).reason.includes('in town')));
    assert.deepStrictEqual((await readWorldMap(SLUG))!.groupHexes.red ?? map.groupHexes.blue, map.groupHexes.blue, 'red did not move');
    const { effects } = await processVdmResponse('You pass the gatehouse. [[LEAVE:Saundersfoot]]', { complete: async () => '{}', stream: async () => {} } as never);
    await applyEffects(SLUG, effects, ['Aria']);
    assert.strictEqual(trackTown((await readWorldMap(SLUG))!, 'red'), 'saundersfoot', 'LEAVE only opens the vote');
    await waitFor('the leave vote', () => !!openPollOf(SLUG, 'town-leave')?.eligible.length);
    const vote = openPollOf(SLUG, 'town-leave')!;
    for (const id of vote.eligible) await answerPoll(SLUG, vote.id, id, 'Yes');
    for (const until = Date.now() + 8000; (await getPartyGroups(SLUG)).scenes?.red?.currentLocation !== null && Date.now() < until;) await sleep(50);
    const after = (await readWorldMap(SLUG))!;
    assert.strictEqual(after.towns?.red, undefined, 'red is out');
    assert.strictEqual(after.towns?.blue, 'saundersfoot', 'blue is still in town');
    assert.strictEqual((await getPartyGroups(SLUG)).scenes?.red?.currentLocation, null, 'red stands nowhere in particular');
    await waitFor('red\'s town map goes', () => got('Aria', 'town:state', a => (a[0] as TownState).town === null));
    assert.ok(last<TownState>('Bex', 'town:state')!.town, 'blue still sees Saundersfoot');
  });

  await check('red travels to Tenby: clock moves by the route hours, blue stays put, Aria\'s line is posted', async () => {
    clear();
    // Something waiting on a hex the route passes (hidden: never sighted, so the trip doesn't stop) and one off it.
    const mid = route.hexes[Math.floor(route.hexes.length / 2) - 1]!, far = { q: map.locations['tenby']!.hex.q + 12, r: map.locations['tenby']!.hex.r };
    const site = (name: string, hex: typeof mid) => ({ name, hex, kind: 'site' as const, concealed: true, known: false, revealed: false, addedInPlay: true as const, aliases: [] });
    await updateWorldMap(SLUG, mm => { mm.locations['toll-cairn'] = site('Toll Cairn', mid); mm.locations['far-cairn'] = site('Far Cairn', far); });
    await addEvents(SLUG, [
      { id: 'on-the-way', source: 'plan', triggers: [{ entered_area: { map: 'world', anchor: 'toll-cairn', radius: 0 } }], effects: [] },
      { id: 'off-the-way', source: 'plan', triggers: [{ entered_area: { map: 'world', anchor: 'far-cairn', radius: 0 } }], effects: [] },
    ]);
    sockets.Aria.emit('map:travel', { hexes: route.hexes });
    await waitFor('map:state after travel', () => got('Bex', 'map:state'));
    const m = last<PlayerWorldMap>('Bex', 'map:state')!;
    assert.deepStrictEqual(m.groupHexes.red, map.locations['tenby']!.hex);
    assert.deepStrictEqual(m.groupHexes.blue ?? map.groupHexes.blue, map.groupHexes.blue, 'blue did not move');
    assert.strictEqual((await readManifest(SLUG))!.worldTimeSecs, START_SECS + route.hours * 3600);
    await waitFor('clock:update', () => got('Bex', 'clock:update', a => (a[0] as { worldTimeSecs: number }).worldTimeSecs === START_SECS + route.hours * 3600));
    await waitFor('Virtual DM travel line in chat', () => got('Aria', 'chat:message', a => (a[0] as { text: string; senderName: string }).senderName === 'Virtual DM' && (a[0] as { text: string }).text.includes('arriving at Tenby')));
    assert.strictEqual((await getPartyGroups(SLUG)).scenes?.red?.currentLocation, 'tenby');
    assert.ok((await readWorldMap(SLUG))!.locations['tenby']!.visitedAt === START_SECS + route.hours * 3600);
    // A march is a step past every hex it walked: what waited on the way fired; what waits elsewhere still waits.
    for (const until = Date.now() + 8000; !(await readArchive(SLUG)).some(e => e.id === 'on-the-way') && Date.now() < until;) await sleep(50);
    assert.strictEqual((await readArchive(SLUG)).find(e => e.id === 'on-the-way')?.status, 'DEPLOYED', 'passed on the march: fired');
    assert.ok((await readEvents(SLUG)).some(e => e.id === 'off-the-way'), 'off the route: still waiting');
  });

  await check('RUMOR / TRAVEL tags parse out of DM text', async () => {
    const { effects } = await processVdmResponse(
      'The ferryman spits. "Caldey Priory lies two days south." [[RUMOR:Caldey Priory:two days south]] [[RUMOR:Manorbier]] You ride on. [[TRAVEL:Tenby]] [[CLOCK:60]]',
      { complete: async () => '{}', stream: async () => {} } as never,
    );
    assert.deepStrictEqual(effects.filter(e => e.type === 'rumor' || e.type === 'travel'), [
      { type: 'rumor', locationName: 'Caldey Priory', hint: 'two days south' },
      { type: 'rumor', locationName: 'Manorbier' },
      { type: 'travel', locationName: 'Tenby' },
    ]);
  });

  await check('RUMOR lights a hidden place for everyone, and places + files a brand-new one', async () => {
    clear();
    await applyEffects(SLUG, [{ type: 'rumor', locationName: 'Crymych' }, { type: 'rumor', locationName: 'Caldey Priory', hint: 'two days south' }], ['Bex']);
    await waitFor('map:state', () => got('Aria', 'map:state'));
    const m = last<PlayerWorldMap>('Aria', 'map:state')!;
    assert.ok(m.locations['crymych'], 'Crymych now sent to players');
    assert.ok(m.locations['caldey-priory'], 'new place on the map');
    assert.ok((await readEntity(SLUG, 'location', 'caldey-priory'))?.includes('two days south'), 'stub entity written');
  });

  await check('a variant name in a tag resolves to the existing place (no fork)', async () => {
    await applyEffects(SLUG, [{ type: 'rumor', locationName: 'The Caldey Priory, on the island' }], ['Bex']);
    const priories = (await listEntitySlugs(SLUG, 'location')).filter(s => s.includes('caldey'));
    assert.deepStrictEqual(priories, ['caldey-priory']);
  });

  await check('TRAVEL moves only the narrated group, and SCENE_BUILD then places the new inn there', async () => {
    clear();
    await applyEffects(SLUG, [
      { type: 'travel', locationName: 'Crymych' },
      { type: 'scene_build', locationName: "The Drover's Arms", detail: 'Low beams, a peat fire.' },
    ], ['Bex']);
    const w = (await readWorldMap(SLUG))!;
    assert.deepStrictEqual(w.groupHexes.blue, w.locations['crymych']!.hex, 'blue (Bex) moved');
    assert.deepStrictEqual(w.groupHexes.red, w.locations['tenby']!.hex, 'red (Aria) stayed in Tenby');
    assert.deepStrictEqual(w.locations['the-drover-s-arms']?.hex, w.locations['crymych']!.hex, 'inn placed at the group');
    assert.strictEqual(w.locations['the-drover-s-arms']?.parent, 'crymych');
    assert.strictEqual(w.towns?.blue, 'crymych', 'blue is in Crymych');
    await waitFor('Crymych laid out on its first place', () => got('Bex', 'town:state', a => (a[0] as TownState).town?.name === 'Crymych'));
    assert.strictEqual(last<TownState>('Bex', 'town:state')!.hub, 'the-drover-s-arms');
  });

  await check('a place added later moves into an empty building; nothing else moves', async () => {
    const before = JSON.parse((await readCampaignFile(SLUG, 'town-maps/crymych.json'))!) as TownMap;
    clear();
    await applyEffects(SLUG, [{ type: 'scene_build', locationName: 'The Tollhouse', detail: 'A squat stone booth.' }], ['Bex']);
    await waitFor('town:state', () => got('Bex', 'town:state'));
    const after = JSON.parse((await readCampaignFile(SLUG, 'town-maps/crymych.json'))!) as TownMap;
    assert.strictEqual(after.buildings.length, before.buildings.length, 'no new building while empty ones remain');
    const moved = after.buildings.filter((b, i) => b.place !== before.buildings[i]!.place);
    assert.deepStrictEqual(moved.map(b => b.place), ['the-tollhouse'], 'only the tollhouse changed');
    assert.strictEqual(last<TownState>('Bex', 'town:state')!.hub, 'the-tollhouse', 'the marker follows the scene');
  });

  await check('a place\'s panel has its town, NPCs met, open quests and tagged notes — never DM notes or hidden places', async () => {
    await writeEntityPart(SLUG, 'location', 'tenby', 'profile', '# Tenby\n\nA walled harbour town.\n\n## Session Notes\nWe met the harbourmaster.\n\n## DM Notes\n- SECRET: the harbourmaster smuggles.\n');
    await writeEntityPart(SLUG, 'npc', 'harbourmaster-rhys', 'profile', '# Harbourmaster Rhys\n\n**Role:** Harbourmaster | **Race:** Human\n**Secret:** SECRET smuggler\n\n## Observed\n- Met at [[tenby]] quay.\n');
    await writeEntityPart(SLUG, 'npc', 'unmet-bishop', 'profile', '# The Bishop\n\n**Role:** Bishop\n\n## Observed\n');
    await upsertQuests(SLUG, [
      { id: 'q1', name: 'Harbour dues', description: 'Pay or dodge.', status: 'open', log: [], addedAt: '2026-09-30', relatedLocation: 'tenby' },
      { id: 'q2', name: 'Hidden hook', description: 'Not yet found.', status: 'undiscovered', log: [], addedAt: '2026-09-30', relatedLocation: 'tenby' },
    ]);
    sockets.Aria.emit('note:add', { text: 'Rhys owes us', authorName: 'Aria', locationSlug: 'tenby' });
    sockets.Aria.emit('note:add', { text: 'General note', authorName: 'Aria' });
    await waitFor('notes saved', () => got('Bex', 'note:added', a => (a[0] as { text: string }).text === 'General note'));
    clear();
    sockets.Bex.emit('map:location:get', { slug: 'tenby' });
    await waitFor('map:location', () => got('Bex', 'map:location'));
    const d = last<LocationDetail>('Bex', 'map:location')!;
    assert.strictEqual(d.description, 'A walled harbour town.');
    assert.strictEqual(d.sessionNotes, 'We met the harbourmaster.');
    assert.ok(!JSON.stringify(d).includes('SECRET'), 'no DM notes or NPC secrets');
    assert.deepStrictEqual(d.npcs, [{ slug: 'harbourmaster-rhys', name: 'Harbourmaster Rhys', role: 'Harbourmaster' }]);
    assert.deepStrictEqual(d.quests.map(q => q.id), ['q1']);
    assert.deepStrictEqual(d.notes.map(n => n.text), ['Rhys owes us']);
    assert.strictEqual(d.region?.slug ?? d.parent?.slug, 'the-pembroke-coast');
  });

  await check('asking for a hidden place gets no answer', async () => {
    const w = (await readWorldMap(SLUG))!;
    w.locations['secret-cove'] = { name: 'Secret Cove', hex: { q: 9, r: 9 }, kind: 'site', known: false, revealed: false, aliases: [] };
    await writeWorldMap(SLUG, w);
    clear();
    sockets.Bex.emit('map:location:get', { slug: 'secret-cove' });
    await sleep(500);
    assert.ok(!got('Bex', 'map:location'));
  });

  await check('Bex can\'t join red while red is on another hex', async () => {
    clear();
    sockets.Bex.emit('groups:move', { track: 'red' });
    await sleep(500);
    assert.ok(!got('Bex', 'groups:update'), 'Bex teleported into red');
  });

  await check('red walks out of Tenby', async () => {
    assert.ok(trackTown((await readWorldMap(SLUG))!, 'red'), 'TRAVEL to the inn put red in town');
    await applyEffects(SLUG, [{ type: 'leave', locationName: 'Tenby', voted: true }], ['Aria']);
    assert.strictEqual(trackTown((await readWorldMap(SLUG))!, 'red'), undefined);
  });

  await check('red stops at a newly sighted camp, keeps the rest of the route drawn, and the Virtual DM says so', async () => {
    clear();
    const m = (await readWorldMap(SLUG))!;
    const from = trackHex(m, 'red');
    const back = findRoute(terrainFor(m), from, m.locations['saundersfoot']!.hex)!;
    const i = 2;
    const earlier = [from, ...back.hexes.slice(0, i)];
    const campHex = hexNeighbours(back.hexes[i]!).find(h => earlier.every(e => hexDistance(e, h) > 1) && !back.hexes.some(r => hexEquals(r, h)))!;
    assert.ok(campHex, 'room for a camp beside the route');
    await updateWorldMap(SLUG, mm => {
      mm.locations['blackmere-camp'] = { name: 'Blackmere Camp', hex: campHex, kind: 'site', type: 'camp', known: false, revealed: false, aliases: [] };
      mm.marchHours = {};
    });
    // Terrain anchors changed with the camp — re-plan over the map as it now stands.
    const route2 = findRoute(terrainFor((await readWorldMap(SLUG))!), from, m.locations['saundersfoot']!.hex)!;
    const stopAt = route2.hexes.findIndex(h => hexDistance(h, campHex) <= 1);
    assert.ok(stopAt >= 0 && stopAt < route2.hexes.length - 1, 'route passes the camp before the end');
    // The trip to Tenby may still be walking on the server's clock — a new trip mid-march is refused ("still marching").
    await marchDone();
    sockets.Aria.emit('map:travel', { hexes: route2.hexes });
    await waitFor('discovery line', () => got('Aria', 'chat:message', a => (a[0] as { senderName: string; text: string }).senderName === 'Virtual DM' && (a[0] as { text: string }).text.includes('discovered Blackmere Camp')));
    const after = (await readWorldMap(SLUG))!;
    assert.deepStrictEqual(after.groupHexes.red, route2.hexes[stopAt], 'stopped on the sighting hex');
    const kept = inbox.Aria.filter(r => r.ev === 'map:route:preview').map(r => r.args[0] as RoutePreview).at(-1)!;
    assert.deepStrictEqual(kept.hexes, route2.hexes.slice(stopAt + 1), 'the rest of the route is re-previewed');
    assert.ok(kept.hours > 0);
  });

  await check('searching red\'s hex finds a cave past the safe march; the known cave then refuses a re-search, and the cap refuses more', async () => {
    clear();
    const redHex = trackHex((await readWorldMap(SLUG))!, 'red');
    await updateWorldMap(SLUG, mm => {
      mm.locations['sunken-cave'] = { name: 'Sunken Cave', hex: redHex, kind: 'site', type: 'cave', known: false, revealed: false, aliases: [] };
      mm.marchHours = { red: 8 };
    });
    sockets.Aria.emit('map:search');
    await waitFor('search line', () => got('Aria', 'chat:message', a => (a[0] as { senderName: string; text: string }).senderName === 'Virtual DM' && (a[0] as { text: string }).text.includes('finds Sunken Cave')));
    await waitFor('cave on the map', () => got('Bex', 'map:state', a => !!(a[0] as PlayerWorldMap).locations['sunken-cave']));
    const used = (await readWorldMap(SLUG))!.marchHours!.red!;
    assert.ok(used > 8);
    const aria = (await getCharacter(SLUG, idOf('Aria')))!;
    assert.ok((aria.exhaustion ?? 0) <= used - 8, 'at most one level per overtime hour');
    assert.strictEqual((await getCharacter(SLUG, idOf('Bex')))!.exhaustion ?? 0, 0, 'blue was not marching');

    clear();
    sockets.Aria.emit('map:search');
    await waitFor('known place refused', () => got('Aria', 'combat:attack:blocked', a => (a[0] as { reason: string }).reason.includes('already known')));

    clear();
    await updateWorldMap(SLUG, mm => { delete mm.locations['sunken-cave']; mm.marchHours = { red: 14 }; });
    sockets.Aria.emit('map:search');
    await waitFor('refused', () => got('Aria', 'combat:attack:blocked', a => (a[0] as { reason: string }).reason.includes('exhausted')));
  });

  await check('a forced travel event stops red on its first hex, is briefed to the DM, and a new quest ties to its site', async () => {
    clear();
    process.env.NODE_ENV = 'development'; // Dev Tools' switch is development-only
    const m = (await readWorldMap(SLUG))!;
    const from = trackHex(m, 'red');
    const route = findRoute(terrainFor(m), from, m.locations['saundersfoot']!.hex)!;
    await updateWorldMap(SLUG, mm => { mm.marchHours = {}; });
    await marchDone();
    sockets.Aria.emit('map:travel', { hexes: route.hexes, forceEvent: true });
    await waitFor('event line', () => got('Aria', 'chat:message', a => (a[0] as { senderName: string; text: string }).senderName === 'Virtual DM' && (a[0] as { text: string }).text.includes('brings them up short')));
    const after = (await readWorldMap(SLUG))!;
    assert.deepStrictEqual(after.groupHexes.red, route.hexes[0], 'stopped on the first hex');
    const event = after.events?.red;
    assert.ok(event, 'event stored for red');
    if (event.kind === 'hostile') assert.ok(event.outcome, 'noticing settled before the DM speaks');
    assert.ok(eventBrief(after, 'red')?.includes(event.actor), 'the DM is briefed');
    assert.strictEqual(eventBrief(after, 'blue'), null, 'blue has no event');

    // Taking the hook: a new quest ties to the event's site and puts it on the map.
    await applyEffects(SLUG, [{ type: 'quest_add', id: 'event-hook', name: 'Event Hook', description: 'Follow it up.' }], ['Aria']);
    const done = (await readWorldMap(SLUG))!;
    assert.strictEqual(done.events?.red, undefined, 'event resolved');
    if (!event.anchor.startsWith('nemesis:')) assert.ok(done.locations[event.anchor]!.revealed, 'site on the map');
  });
}

main()
  .catch(err => { console.info('fatal:', err); results.push({ name: 'fatal', ok: false }); })
  .finally(async () => {
    for (const s of Object.values(sockets)) s.disconnect();
    await deleteCampaign(SLUG).catch(() => {});
    const failed = results.filter(r => !r.ok);
    console.info(`\n${results.length - failed.length}/${results.length} passed`);
    process.exit(failed.length ? 1 : 0);
  });
