// A scene linked to a place (docs/CO-GM.md, chunk 4c): the GM links it; a group arriving there is offered it, keeps the
// offer while it stays, and goes in — the whole group — when one of them takes it.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { io as connect } from 'socket.io-client';
import { AI_GROUPS_OFF, type Dungeon, type GmPlaceForm, type Hex, type WorldMeta } from 'shared';
import { aria, bootFixture, dungeon, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, readWorldMap, writeWorldMeta } from '@/storage.ts';
import { httpServer, unregisterDungeon } from '@/state.ts';
import { getPartyGroups, savePartyGroups, setTrackLocations } from '@/partyGroups.ts';
import { saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { moveParty } from '@/coGm/partyMove.ts';
import { newArena } from '@/coGm/arenaEdit.ts';
import { enterScene, linkScene, sceneOfferFor } from '@/coGm/sceneOffer.ts';
import { sceneBoard } from '@/coGm/sceneBoard.ts';
import { tableScene } from '@/coGm/scenes.ts';
import { editArena } from '@/coGm/arenaEdit.ts';
import { saveLibraryArena } from '@/storageArenas.ts';

let original: WorldMeta;
let crypt: Dungeon;
const offers: unknown[] = [];
const onOffer = (o: unknown) => offers.push(o);
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (name: string): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '' });

beforeAll(async () => {
  await bootFixture('cogm-scene-offer');
  original = (await getWorldMeta(SLUG))!;
  aria.on('scene:offer', onOffer);
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await saveWorld(SLUG, 'location', { form: place('Old Barrow') });
  await saveWorld(SLUG, 'location', { form: place('Hollow Oak') });
  await editWorldMap(SLUG, [
    { op: 'paint', hexes: [hex(0, 0), hex(1, 0), hex(2, 0)], terrain: 'plains' },
    { op: 'pin', slug: 'old-barrow', hex: hex(1, 0), kind: 'site' },
    { op: 'pin', slug: 'hollow-oak', hex: hex(2, 0), kind: 'site' },
  ]);
  crypt = await newArena(SLUG, 'Crypt', 8, 8);
  await setTrackLocations(SLUG, null, undefined);
  offers.length = 0;
});
afterEach(async () => {
  unregisterDungeon(SLUG, crypt.id);
  const groups = await getPartyGroups(SLUG);
  delete groups.scenes;
  await savePartyGroups(SLUG, groups);
  await setTrackLocations(SLUG, null, dungeon.id);
});

describe('the GM linking a scene to a place', () => {
  it('links it, and unlinks it', async () => {
    await linkScene(SLUG, 'old-barrow', crypt.id);
    expect((await readWorldMap(SLUG))!.locations['old-barrow']!.scene).toBe(crypt.id);
    await linkScene(SLUG, 'old-barrow', null);
    expect((await readWorldMap(SLUG))!.locations['old-barrow']!.scene).toBeUndefined();
  });

  it('refuses a place or a scene that is not there', async () => {
    await expect(linkScene(SLUG, 'nowhere', crypt.id)).rejects.toThrow('No such place');
    await expect(linkScene(SLUG, 'old-barrow', 'nope')).rejects.toThrow('No such scene');
  });

  it('offers it at once to a group already there', async () => {
    await moveParty(SLUG, 'blue', { place: 'old-barrow' });
    await linkScene(SLUG, 'old-barrow', crypt.id);
    await sleep(200);
    expect(offers.at(-1)).toEqual({ sceneId: crypt.id, name: 'Crypt', arrived: true });
  });
});

describe('a group arriving at the place', () => {
  it('is offered the scene, keeps it while it stays, and loses it on leaving', async () => {
    await linkScene(SLUG, 'old-barrow', crypt.id);
    await moveParty(SLUG, 'blue', { place: 'old-barrow' });
    await sleep(200);
    expect(offers.at(-1)).toEqual({ sceneId: crypt.id, name: 'Crypt', arrived: true });
    // Coming back to the table later: still offered, without the arrival.
    expect(await sceneOfferFor(SLUG, 'Aria')).toEqual({ sceneId: crypt.id, name: 'Crypt', arrived: false });
    await moveParty(SLUG, 'blue', { place: 'hollow-oak' });
    await sleep(200);
    expect(offers.at(-1)).toBeNull();
    expect(await sceneOfferFor(SLUG, 'Aria')).toBeNull();
  });

  it('goes in, the whole group, and is offered it no more', async () => {
    await linkScene(SLUG, 'old-barrow', crypt.id);
    await moveParty(SLUG, 'blue', { place: 'old-barrow' });
    await enterScene(SLUG, 'Aria', crypt.id);
    expect((await getPartyGroups(SLUG)).locations?.blue).toBe(crypt.id);
    expect(await sceneOfferFor(SLUG, 'Aria')).toBeNull();
  });

  it('can only go into the scene where it is', async () => {
    await linkScene(SLUG, 'hollow-oak', crypt.id);
    await moveParty(SLUG, 'blue', { place: 'old-barrow' });
    await expect(enterScene(SLUG, 'Aria', crypt.id)).rejects.toThrow("That scene isn't here");
    expect((await getPartyGroups(SLUG)).locations?.blue).toBeUndefined();
  });
});

describe('over the sockets', () => {
  it('the GM links a scene, and a player takes their group in', async () => {
    const url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
    const gm = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
    await new Promise<void>(r => gm.on('connect', () => r()));
    await moveParty(SLUG, 'blue', { place: 'old-barrow' });
    gm.emit('gm:scene:link', { place: 'old-barrow', sceneId: crypt.id });
    await sleep(400);
    gm.close();
    expect((await readWorldMap(SLUG))!.locations['old-barrow']!.scene).toBe(crypt.id);
    aria.emit('scene:enter', { sceneId: crypt.id });
    await sleep(400);
    expect((await getPartyGroups(SLUG)).locations?.blue).toBe(crypt.id);
  });
});

describe("the GM's scene board", () => {
  it("has every scene, where each group is, and the scenes connected to it: by stairs, and the place's own", async () => {
    const hall = await newArena(SLUG, 'Hall', 8, 8);
    const vault = await newArena(SLUG, 'Vault', 8, 8);
    crypt.entities.push({ id: 'down', type: 'stairs', name: 'Stairs', x: 1, y: 1, discovered: true });
    hall.entities.push({ id: 'up', type: 'stairs', name: 'Stairs', x: 1, y: 1, discovered: true });
    await saveLibraryArena(SLUG, crypt);
    await saveLibraryArena(SLUG, hall);
    await editArena(SLUG, crypt.id, [{ op: 'linkStairs', id: 'down', toScene: hall.id, toId: 'up' }], () => {});
    await linkScene(SLUG, 'old-barrow', vault.id);
    await moveParty(SLUG, 'blue', { place: 'old-barrow' });
    await tableScene(SLUG, 'blue', crypt.id);
    const board = await sceneBoard(SLUG);
    // Earlier tests' scenes are in this game's library too.
    expect(board.scenes.filter(s => [crypt.id, hall.id, vault.id].includes(s.id)).map(s => s.name)).toEqual(['Crypt', 'Hall', 'Vault']);
    expect(board.groups.blue).toEqual({ at: crypt.id, connected: [hall.id, vault.id] });
    expect(board.groups.red).toEqual({ at: null, connected: [] });
    unregisterDungeon(SLUG, hall.id);
  });
});
