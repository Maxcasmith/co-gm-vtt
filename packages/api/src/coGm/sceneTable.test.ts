// The GM takes a group onto a scene, from one scene to another, and off the table (docs/CO-GM.md, chunk 4c) — and a
// fight there is fought on the scene itself, which outlives the fight.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { io as connect } from 'socket.io-client';
import { AI_GROUPS_OFF, compileArena, type Dungeon, type WorldMeta } from 'shared';
import { aria, bootFixture, dungeon, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { readCampaignFile } from '@/storageWorld.ts';
import { readLibraryArena, saveLibraryArena } from '@/storageArenas.ts';
import { dungeonById, fightDungeon, fightOf, httpServer, unregisterDungeon, unregisterFight } from '@/state.ts';
import { getPartyGroups, setTrackLocations } from '@/partyGroups.ts';
import { newArena } from '@/coGm/arenaEdit.ts';
import { tableScene } from '@/coGm/scenes.ts';
import { endGmFight, startGmFight } from '@/coGm/fight.ts';

let original: WorldMeta;
let crypt: Dungeon, hall: Dungeon;
const loaded: string[] = [];
let cleared = 0;
const onLoaded = (d: { id: string }) => loaded.push(d.id);
const onCleared = () => { cleared++; };

beforeAll(async () => {
  await bootFixture('cogm-scenes');
  original = (await getWorldMeta(SLUG))!;
  aria.on('dungeon:loaded', onLoaded);
  aria.on('dungeon:cleared', onCleared);
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  crypt = await newArena(SLUG, 'Crypt');
  hall = await newArena(SLUG, 'Hall');
  // A new scene is 0 by 0 until it's painted: 8 by 8 of stone, and one room over all of it.
  const tiles: Record<string, { theme: string; material: string }> = {};
  for (let gy = 0; gy < 8; gy++) for (let gx = 0; gx < 8; gx++) tiles[`${gx},${gy}`] = { theme: 'crypt', material: 'stone' };
  for (const s of [crypt, hall]) { Object.assign(s, { width: 8, height: 8, rooms: [] }); s.layers![0]!.tiles = tiles; await saveLibraryArena(SLUG, compileArena(s)); }
  loaded.length = 0; cleared = 0;
});
afterEach(async () => {
  const f = fightOf(SLUG, 'Aria');
  if (f) { f.ended = true; unregisterFight(SLUG, f); }
  for (const s of [crypt, hall]) unregisterDungeon(SLUG, s.id);
  dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 2, gy: 6 } };
  await setTrackLocations(SLUG, null, dungeon.id);
});

const blueIsIn = async () => (await getPartyGroups(SLUG)).locations?.blue;

describe('taking a group between scenes', () => {
  it('puts the group on the scene itself, everyone on its floor, and shows it to them', async () => {
    await tableScene(SLUG, 'blue', crypt.id);
    expect(await blueIsIn()).toBe(crypt.id);
    const live = dungeonById(SLUG, crypt.id)!;
    expect(live.arena).toBeFalsy(); // a scene is not a fight's throwaway arena
    const at = live.positions?.Aria;
    expect(at && live.cells[at.gy]?.[at.gx]).toBe(1);
    await sleep(200);
    expect(loaded).toContain(crypt.id);
  });

  it('places everyone in the group, offline too, and saves the scene with them on it', async () => {
    await tableScene(SLUG, 'blue', crypt.id);
    const live = dungeonById(SLUG, crypt.id)!;
    expect(live.positions?.Bex).toBeDefined(); // the fixture's Bex never connects
    expect(live.positions?.Bex).not.toEqual(live.positions?.Aria);
    const saved = JSON.parse((await readCampaignFile(SLUG, `dungeons/${crypt.id}.json`))!) as Dungeon;
    expect(Object.keys(saved.positions ?? {}).sort()).toEqual(['Aria', 'Bex']);
  });

  it('taken to the scene it is on again (the API restarted under it), stands anyone missing back on it', async () => {
    await tableScene(SLUG, 'blue', crypt.id);
    unregisterDungeon(SLUG, crypt.id);
    await tableScene(SLUG, 'blue', crypt.id);
    expect(dungeonById(SLUG, crypt.id)?.positions?.Aria).toBeDefined();
    expect(await blueIsIn()).toBe(crypt.id);
  });

  it('moves it on to another scene, and unloads the one left empty — its library copy kept', async () => {
    await tableScene(SLUG, 'blue', crypt.id);
    await tableScene(SLUG, 'blue', hall.id);
    expect(await blueIsIn()).toBe(hall.id);
    expect(dungeonById(SLUG, crypt.id)).toBeUndefined();
    expect(await readCampaignFile(SLUG, `dungeons/${crypt.id}.json`)).toBeNull();
    expect(await readLibraryArena(SLUG, crypt.id)).not.toBeNull();
  });

  it('takes it off the table', async () => {
    await tableScene(SLUG, 'blue', crypt.id);
    await tableScene(SLUG, 'blue', null);
    expect(await blueIsIn()).toBeUndefined();
    await sleep(200);
    expect(cleared).toBe(1);
    expect(dungeonById(SLUG, crypt.id)).toBeUndefined();
  });

  it('refuses a group or a scene that does not exist', async () => {
    await expect(tableScene(SLUG, 'purple', crypt.id)).rejects.toThrow('No such group');
    await expect(tableScene(SLUG, 'blue', 'nowhere')).rejects.toThrow('No such scene');
    await expect(tableScene(SLUG, 'blue', 7 as never)).rejects.toThrow('No such scene');
    expect(await blueIsIn()).toBe(dungeon.id);
  });
});

describe("the GM's seat", () => {
  it("takes a group onto a scene, and is told what it can't", async () => {
    const url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
    const gm = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
    const refused: string[] = [];
    gm.on('gm:refused', ({ reason }: { reason: string }) => refused.push(reason));
    await new Promise<void>(r => gm.on('connect', () => r()));
    gm.emit('gm:scene:table', { track: 'blue', sceneId: crypt.id });
    gm.emit('gm:scene:table', { track: 'purple', sceneId: crypt.id } as never);
    await sleep(500);
    gm.close();
    expect(await blueIsIn()).toBe(crypt.id);
    expect(refused).toEqual(['No such group']);
  });
});

describe('a fight on a scene', () => {
  it('is fought on the scene itself, where everyone stands, and the scene outlives it', async () => {
    await tableScene(SLUG, 'blue', crypt.id);
    const before = { ...dungeonById(SLUG, crypt.id)!.positions!.Aria! };
    await startGmFight(SLUG, [{ role: 'Brute', count: 1 }], crypt.id);
    const fight = fightOf(SLUG, 'Aria')!;
    expect(fightDungeon(SLUG, fight)?.id).toBe(crypt.id);
    expect(dungeonById(SLUG, crypt.id)!.positions!.Aria).toEqual(before);
    await endGmFight(SLUG, 'won');
    await sleep(7500); // the victory's aftermath
    expect(dungeonById(SLUG, crypt.id)).toBeDefined();
    expect(await blueIsIn()).toBe(crypt.id);
  }, 15_000);
});
