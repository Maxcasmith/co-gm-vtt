// End-to-end check for walking a town's grid over real sockets against a real in-process server, with no LLM:
//   LLM_STUB=1 npx tsx src/townZones.integration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
//
// Covers: tokens are set down at the gate on arrival; moving is refused outside a session; a drop on a house walks to its door;
// a walk reaches everyone and costs clock time; a door of an empty building rolls a place, tells it once and leaves the
// group outside until all of it is there; stepping away takes the group back out; the whole group at a gate leaves town
// and its tokens come off the grid.
import assert from 'node:assert';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { Character, TownMap, TownState, TownZone } from 'shared';
import { townGrid, townZoneAt, trackTown } from 'shared';
import { LLM_STUB } from './providers/stub.ts';
import { deleteCampaign, emptyManifest, readCampaignFile, readManifest, readWorldMap, updateCharacter, updateEntityMeta, writeCharacter, writeEntityPart, writeManifest, writeWorldMap } from './storage.ts';
import { addEvents } from './storyEvents/store.ts';
import { advanceClock } from './effects.ts';
import { activeSessions, httpServer } from './state.ts';
import { registerSocketHandlers } from './socketHandlers/index.ts';
import { issueToken } from './characterAuth.ts';
import { addPlacesInside, buildWorldMap } from './worldMap.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-town-zones__';
const NAMES = ['Aria', 'Bex'] as const;
type Name = (typeof NAMES)[number];
const idOf = (n: string) => `fixture-${n.toLowerCase()}`;
const START_SECS = 50400;

const character = (name: string) => ({
  id: idOf(name), campaignId: SLUG, name, species: 'Human', background: 'Soldier', class: 'Fighter', level: 3,
  stats: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skillProficiencies: [],
  password: 'x', portraitPath: '', tokenPath: '', createdAt: new Date().toISOString(),
  currentHp: 30, maxHp: 30, xp: 0, inventory: [],
}) as unknown as Character;

const map = buildWorldMap('town-zones-seed', [
  { slug: 'the-vale', name: 'The Vale', grid: { col: 2, row: 1 }, places: [
    { slug: 'ashford', name: 'Ashford', kind: 'settlement', hint: 'heart' },
    { slug: 'brook', name: 'Brook', kind: 'settlement', hint: 'north-east, 4 leagues', known: true },
  ] },
], 'ashford', START_SECS);
addPlacesInside(map, 'ashford', [{ slug: 'the-crossed-keys', name: 'The Crossed Keys' }, { slug: 'the-old-pump', name: 'The Old Pump', poi: 'well', concealed: true }]);

type Received = { ev: string; args: unknown[] };
const inbox: Record<Name, Received[]> = { Aria: [], Bex: [] };
const sockets = {} as Record<Name, Socket>;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitFor(what: string, pred: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await pred())) {
    if (Date.now() > until) throw new Error(`timed out waiting for: ${what}`);
    await sleep(50);
  }
}
const got = (n: Name, ev: string, match: (a: unknown[]) => boolean = () => true) => inbox[n].some(r => r.ev === ev && match(r.args));
const clear = () => { for (const n of NAMES) inbox[n].length = 0; };
const town = async () => JSON.parse((await readCampaignFile(SLUG, 'town-maps/ashford.json'))!) as TownMap;
const location = async () => (await readManifest(SLUG))!.currentLocation;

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
  await writeManifest(SLUG, { ...emptyManifest(), worldTimeSecs: START_SECS, currentLocation: 'ashford' });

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

  await check('on arrival, every token is set down on a walkable cell by a gate', async () => {
    await waitFor('town:state', () => NAMES.every(n => got(n, 'town:state', a => !!(a[0] as TownState).town?.positions?.[n])));
    const t = await town(), grid = townGrid(t);
    for (const n of NAMES) assert.strictEqual(grid.cells[t.positions![n]!.gy]![t.positions![n]!.gx], 1, `${n} on a walkable cell`);
  });

  const t0 = await town(), grid = townGrid(t0);
  const door = grid.zones.find((z): z is Extract<TownZone, { kind: 'door' }> => z.kind === 'door' && !t0.buildings[z.building]!.place)!;
  const gate = grid.zones.find(z => z.kind === 'gate')!;
  // A cell inside another building, away from its door — a drop on the house itself.
  const other = grid.zones.find((z): z is Extract<TownZone, { kind: 'door' }> => z.kind === 'door' && z.building !== door.building)!;
  const house = (() => {
    for (let gy = 0; gy < grid.cells.length; gy++) for (let gx = 0; gx < grid.cells[0]!.length; gx++) if (grid.buildings[gy]![gx] === other.building && !townZoneAt(grid, gx, gy)) return { gx, gy };
    return { gx: other.gx, gy: other.gy };
  })();

  await check('outside a session, a move is refused', async () => {
    clear();
    sockets.Aria.emit('town:move', { gx: door.gx, gy: door.gy });
    await waitFor('blocked', () => got('Aria', 'combat:attack:blocked'));
    assert.notDeepStrictEqual((await town()).positions!.Aria, { gx: door.gx, gy: door.gy });
  });

  activeSessions.set(SLUG, 'fixture-session');

  await check('a drop on a house walks to its door', async () => {
    clear();
    sockets.Aria.emit('town:move', house);
    await waitFor('Aria at the door', async () => { const p = (await town()).positions!.Aria!; return p.gx === other.gx && p.gy === other.gy; });
  });

  await check('Aria walks to an empty building: everyone sees it, the clock moves, a place is rolled and told once', async () => {
    clear();
    sockets.Aria.emit('town:move', { gx: door.gx, gy: door.gy });
    await waitFor('Bex sees the walk', () => got('Bex', 'town:moved', a => (a[0] as { name: string }).name === 'Aria'));
    await waitFor('the place is told', () => got('Aria', 'chat:message'));
    assert.ok((await readManifest(SLUG))!.worldTimeSecs! > START_SECS, 'walking took time');
    const place = (await town()).buildings[door.building]!.place;
    assert.ok(place, 'the building is a place now');
    assert.ok((await readWorldMap(SLUG))!.locations[place]!.visitedAt !== undefined, 'visited');
    assert.strictEqual(await location(), 'ashford', 'Bex is still outside, so the group is too');
  });

  await check('a hidden point of interest is a street spot nobody sees, until Bex walks past it', async () => {
    const t = await town(), i = t.buildings.findIndex(b => b.place === 'the-old-pump');
    assert.ok(i >= 0 && t.buildings[i]!.poi === 'well', 'the pump has a spot, not a house');
    const sent = () => inbox.Bex.filter(r => r.ev === 'town:state').map(r => (r.args[0] as TownState).town).at(-1)!;
    assert.ok(sent().buildings[i]!.poi && !sent().buildings[i]!.place, 'sent without its name while hidden');
    assert.ok(!sent().names['the-old-pump'], 'no name sent');
    clear();
    const g = townGrid(t), spot = g.zones.find(z => z.kind === 'door' && z.building === i)!;
    const near = [...Array(5)].flatMap((_, dy) => [...Array(5)].map((__, dx) => ({ gx: spot.gx + dx - 2, gy: spot.gy + dy - 2 })))
      .find(c => g.cells[c.gy]?.[c.gx] === 1 && !townZoneAt(g, c.gx, c.gy))!;
    sockets.Bex.emit('town:move', near);
    await waitFor('the pump is found', async () => (await readWorldMap(SLUG))!.locations['the-old-pump']!.revealed);
    await waitFor('and sent by name', () => got('Bex', 'town:state', a => !!(a[0] as TownState).town?.names['the-old-pump']));
  });

  await check('Bex joins at the door: the group is inside', async () => {
    clear();
    sockets.Bex.emit('town:move', { gx: door.gx, gy: door.gy });
    const place = (await town()).buildings[door.building]!.place;
    await waitFor('group inside', async () => (await location()) === place);
  });

  await check('an event stands Odo outside the inn, wearing his face, unnamed until met; its end takes him away', async () => {
    await writeEntityPart(SLUG, 'npc', 'odo', 'profile', '# Odo\n\n**Gender:** Male\n**Species:** Human\n');
    await updateEntityMeta(SLUG, 'npc', 'odo', m => { m.portrait = '/api/npc-faces/Human/Male/x/face_01.jpg'; });
    const now = (await readManifest(SLUG))!.worldTimeSecs!;
    await addEvents(SLUG, [
      { id: 'q-start', linkedQuest: 'q', source: 'plan', triggers: [{ world_time_reached: now + 60 }], effects: [{ type: 'figures:add', place: 'the-crossed-keys', npcs: ['odo'] }] },
      { id: 'q-end', linkedQuest: 'q', source: 'plan', triggers: [{ world_time_reached: now + 600 }], effects: [{ type: 'figures:remove', event: 'q-start' }] },
    ]);
    clear();
    await advanceClock(SLUG, 120);
    const figures = () => inbox.Bex.filter(r => r.ev === 'town:state').map(r => (r.args[0] as TownState).figures ?? []).at(-1);
    await waitFor('Odo in the street', () => !!figures()?.length);
    const [odo] = figures()!;
    assert.deepStrictEqual([odo!.name, odo!.portrait], ['Someone', '/api/npc-faces/Human/Male/x/face_01.jpg'], 'his face, no name yet');
    const t = await town(), g = townGrid(t), i = t.buildings.findIndex(b => b.place === 'the-crossed-keys');
    const door = g.zones.find(z => z.kind === 'door' && z.building === i)!;
    assert.ok(Math.hypot(odo!.gx - door.gx, odo!.gy - door.gy) <= 3 && g.cells[odo!.gy]![odo!.gx] === 1 && !townZoneAt(g, odo!.gx, odo!.gy), 'on the street by the door');
    clear();
    await advanceClock(SLUG, 600);
    await waitFor('Odo gone', () => figures() !== undefined && !figures()!.length);
  });

  await check('Aria steps away: the group is back out in the town', async () => {
    sockets.Aria.emit('town:move', { gx: gate.gx, gy: gate.gy });
    await waitFor('group outside', async () => (await location()) === 'ashford');
  });

  await check('the whole group at a gate leaves town, and its tokens come off the grid', async () => {
    sockets.Bex.emit('town:move', { gx: gate.gx, gy: gate.gy });
    await waitFor('left town', async () => !trackTown((await readWorldMap(SLUG))!, 'blue'));
    await waitFor('tokens cleared', async () => !Object.keys((await town()).positions ?? {}).length);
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
