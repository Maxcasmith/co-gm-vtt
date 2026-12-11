// Live arena editing from the GM's seat (docs/CO-GM.md, chunk 2b): every edit lands on the map the table is on, is
// saved, and is on the players' screens at once — or is refused, leaving the map as it was.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, type ArenaOp, type Dungeon, type WorldMeta } from 'shared';
import { aria, bootFixture, dungeon, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { httpServer } from '@/state.ts';
import { listLibraryArenas, readLibraryArena } from '@/storageArenas.ts';
import { stubAdapter } from '@/providers/stub.ts';

let url = '';
let original: WorldMeta;
const open: Socket[] = [];
let snapshot: string;
let stubCalls: () => number;

type Seat = { s: Socket; refused: string[]; maps: Dungeon[]; library: (Dungeon | null)[]; lists: { id: string; name: string }[][] };
const gmSeat = () => new Promise<Seat>((resolve, reject) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
  open.push(s);
  const seat: Seat = { s, refused: [], maps: [], library: [], lists: [] };
  s.on('gm:refused', ({ reason }: { reason: string }) => seat.refused.push(reason));
  s.on('dungeon:loaded', (d: Dungeon) => seat.maps.push(d));
  s.on('gm:arena', (d: Dungeon | null) => seat.library.push(d));
  s.on('gm:arenas', (l: { id: string; name: string }[]) => seat.lists.push(l));
  s.on('connect', () => resolve(seat));
  s.on('connect_error', reject);
});
const playerMaps: Dungeon[] = [];
const edit = async (gm: Seat, ops: ArenaOp[], mapId = dungeon.id) => { gm.s.emit('gm:arena:edit', { mapId, ops }); await sleep(400); };
const lastPlayerMap = () => playerMaps.filter(d => d.id === dungeon.id).at(-1);
const base = () => dungeon.layers![0]!.id;

beforeAll(async () => {
  await bootFixture('arena-edit');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
  aria.on('dungeon:loaded', (d: Dungeon) => playerMaps.push(d));
  snapshot = JSON.stringify(dungeon);
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  Object.assign(dungeon, JSON.parse(snapshot));
  delete dungeon.layers; delete dungeon.pointLights;
  dungeon.positions = { Aria: { gx: 2, gy: 5 } };
  playerMaps.length = 0;
  const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete'), vi.spyOn(stubAdapter, 'stream')];
  stubCalls = () => spies.reduce((n, s) => n + s.mock.calls.length, 0);
});
afterEach(() => { for (const s of open.splice(0)) s.close(); vi.restoreAllMocks(); expect(stubCalls()).toBe(0); });

describe('tiles on the live map', () => {
  it('a map with no layers gets a base layer holding its floor at the first edit; a new layer paints over it', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'layer:add', id: 'top', name: 'Moss' }, { op: 'paint', layerId: 'top', cells: [{ gx: 1, gy: 1 }], tile: { theme: 'crypt', material: 'moss' } }]);
    expect(gm.refused).toEqual([]);
    expect(dungeon.layers!.map(l => l.id)).toEqual([base(), 'top']);
    expect(Object.keys(dungeon.layers![0]!.tiles)).toHaveLength(dungeon.width * dungeon.height); // every floor cell
    expect(lastPlayerMap()?.layers?.[1]?.tiles['1,1']).toEqual({ theme: 'crypt', material: 'moss' });
  });

  it('erasing a cell from every layer makes it a wall, on the players\' screens too', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'layer:add', id: 'x', name: 'x' }]);
    await edit(gm, [{ op: 'erase', layerId: base(), cells: [{ gx: 6, gy: 6 }, { gx: 7, gy: 6 }] }]);
    expect(dungeon.cells[6]![6]).toBe(0);
    expect(lastPlayerMap()?.cells[6]![7]).toBe(0);
  });

  it('refuses to wall in someone standing there, and leaves the map as it was', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'layer:add', id: 'x', name: 'x' }]);
    await edit(gm, [{ op: 'erase', layerId: base(), cells: [{ gx: 3, gy: 3 }, { gx: 2, gy: 5 }] }]);
    expect(gm.refused.at(-1)).toMatch(/standing/i);
    expect(dungeon.cells[3]![3]).toBe(1); // the whole edit is refused, not half of it
    expect(dungeon.cells[5]![2]).toBe(1);
  });

  it('refuses cells off the map and edits on a locked layer', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'layer:add', id: 'x', name: 'x' }]);
    await edit(gm, [{ op: 'erase', layerId: base(), cells: [{ gx: 999, gy: 0 }] }]);
    expect(gm.refused.at(-1)).toMatch(/off the map/i);
    await edit(gm, [{ op: 'layer:update', id: base(), locked: true }]);
    await edit(gm, [{ op: 'erase', layerId: base(), cells: [{ gx: 8, gy: 8 }] }]);
    expect(gm.refused.at(-1)).toMatch(/locked/i);
    expect(dungeon.cells[8]![8]).toBe(1);
  });
});

describe('layers', () => {
  it('reorders, renames and hides layers; removing one takes what sits on it; the last one stays', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'layer:add', id: 'a', name: 'A' }, { op: 'place', entity: { id: 'rug', type: 'object', name: 'rug', layerId: 'a', discovered: true, x: 0, y: 0, cover: 'none', transform: { x: 4, y: 4, w: 2, h: 1, rot: 0 } } }]);
    await edit(gm, [{ op: 'layer:move', id: 'a', to: 0 }, { op: 'layer:update', id: 'a', name: 'Rugs', hidden: true }]);
    expect(dungeon.layers!.map(l => l.name)).toEqual(['Rugs', expect.any(String)]);
    expect(dungeon.layers![0]!.hidden).toBe(true);
    await edit(gm, [{ op: 'layer:remove', id: 'a' }]);
    expect(dungeon.entities.find(e => e.id === 'rug')).toBeUndefined();
    await edit(gm, [{ op: 'layer:remove', id: base() }]);
    expect(gm.refused.at(-1)).toMatch(/last layer/i);
  });
});

describe('items', () => {
  const crate = (extra: Record<string, unknown> = {}) => ({ op: 'place', entity: { id: 'crate', type: 'object', name: 'crate', discovered: true, x: 0, y: 0, cover: 'half', spriteSrc: '/api/props/fantasy/standard/crate/sprite_01.png', transform: { x: 5, y: 2, w: 2, h: 1, rot: 0 }, ...extra } }) as ArenaOp;

  it('places a prop freely: its footprint is compiled where every rule reads it, and the players see it', async () => {
    const gm = await gmSeat();
    await edit(gm, [crate({ layerId: undefined })]);
    expect(dungeon.entities.find(e => e.id === 'crate')).toMatchObject({ x: 5, y: 2, width: 2, height: 1, layerId: base() });
    expect(lastPlayerMap()?.entities.some(e => e.id === 'crate')).toBe(true);
  });

  it('moves, turns and removes it', async () => {
    const gm = await gmSeat();
    await edit(gm, [crate()]);
    await edit(gm, [{ op: 'update', id: 'crate', patch: { transform: { x: 8.5, y: 2.5, w: 1, h: 2, rot: 90 } } }]);
    expect(dungeon.entities.find(e => e.id === 'crate')).toMatchObject({ x: 8, y: 3, width: 2, height: 1 });
    await edit(gm, [{ op: 'remove', id: 'crate' }]);
    expect(dungeon.entities.some(e => e.id === 'crate')).toBe(false);
  });

  it('undoes the last edits one at a time (Ctrl+Z), for the players too', async () => {
    const gm = await gmSeat();
    await edit(gm, [crate()]);
    await edit(gm, [{ op: 'update', id: 'crate', patch: { transform: { x: 8.5, y: 2.5, w: 1, h: 2, rot: 90 } } }]);
    gm.s.emit('gm:arena:undo', { mapId: dungeon.id }); await sleep(400);
    expect(dungeon.entities.find(e => e.id === 'crate')).toMatchObject({ x: 5, y: 2 });
    gm.s.emit('gm:arena:undo', { mapId: dungeon.id }); await sleep(400);
    expect(dungeon.entities.some(e => e.id === 'crate')).toBe(false);
    expect(lastPlayerMap()?.entities.some(e => e.id === 'crate')).toBe(false);
    expect(gm.refused).toEqual([]);
  });

  it('refuses a solid prop on someone; a flat one (a rug) can lie under them', async () => {
    const gm = await gmSeat();
    await edit(gm, [crate({ cover: 'total', transform: { x: 2, y: 5, w: 1, h: 1, rot: 0 } })]);
    expect(gm.refused.at(-1)).toMatch(/standing/i);
    expect(dungeon.entities.some(e => e.id === 'crate')).toBe(false);
    await edit(gm, [crate({ id: 'rug', cover: 'none', transform: { x: 2, y: 5, w: 1, h: 1, rot: 0 } })]);
    expect(dungeon.entities.some(e => e.id === 'rug')).toBe(true);
  });

  it('places doors, traps, loot and stairs; a hidden trap is the GM\'s to see, not the players\'', async () => {
    const gm = await gmSeat();
    await edit(gm, [
      { op: 'place', entity: { id: 'door1', type: 'door', name: 'Oak door', discovered: true, x: 9, y: 4 } },
      { op: 'place', entity: { id: 'trap1', type: 'trap', name: 'Pit trap', discovered: false, hideDC: 15, x: 10, y: 4, trap: { saveAbility: 'dex', saveDC: 13, damage: '2d6', damageType: 'Bludgeoning' } as never } },
      { op: 'place', entity: { id: 'chest1', type: 'loot', name: 'Chest', discovered: true, x: 11, y: 4, contents: ['Rope'] } },
      { op: 'place', entity: { id: 'down', type: 'stairs', name: 'Stairs down', discovered: true, x: 12, y: 4 } },
    ]);
    expect(gm.refused).toEqual([]);
    expect(dungeon.entities.map(e => e.id)).toEqual(expect.arrayContaining(['door1', 'trap1', 'chest1', 'down']));
    expect(lastPlayerMap()?.entities.map(e => e.id)).not.toContain('trap1');
    expect(gm.maps.filter(d => d.id === dungeon.id).at(-1)?.entities.map(e => e.id)).toContain('trap1');
  });

  it('refuses creatures (fights bring those), art from anywhere but the props or this game\'s uploads, and taken ids', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'place', entity: { id: 'z', type: 'creature', name: 'Zombie', discovered: true, x: 1, y: 1 } }]);
    expect(gm.refused.at(-1)).toMatch(/creature/i);
    await edit(gm, [crate({ spriteSrc: 'https://example.com/x.png' })]);
    expect(gm.refused.at(-1)).toMatch(/art/i);
    await edit(gm, [crate({ spriteSrc: `/api/campaigns/${SLUG}/gm/uploads/map.webp` })]);
    await edit(gm, [crate()]);
    expect(gm.refused.at(-1)).toMatch(/already/i);
  });
});

describe('light', () => {
  it('adds and removes a light, and sets how lit the map is', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'light:add', light: { gx: 4, gy: 4, rangeFt: 20 } }, { op: 'illumination', value: 0.2 }]);
    expect(dungeon.pointLights).toEqual([{ gx: 4, gy: 4, rangeFt: 20 }]);
    expect(dungeon.illumination).toBe(0.2);
    expect(lastPlayerMap()?.pointLights).toHaveLength(1);
    await edit(gm, [{ op: 'light:remove', index: 0 }]);
    expect(dungeon.pointLights).toEqual([]);
  });
});

describe('a scene sized by what is drawn', () => {
  it('grows as the GM paints past any edge, shifting what is on it, and trims empty edges on erase', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:arena:new', { name: 'Sprawl' });
    await sleep(400);
    const made = gm.library.at(-1)!;
    const layerId = made.layers![0]!.id;
    const tile = { theme: 'crypt', material: 'stone' };
    await edit(gm, [{ op: 'paint', layerId, cells: [{ gx: 0, gy: 0 }], tile }], made.id);
    await edit(gm, [{ op: 'light:add', light: { gx: 0, gy: 0, rangeFt: 20 } }], made.id);
    await edit(gm, [{ op: 'paint', layerId, cells: [{ gx: -2, gy: -1 }], tile }], made.id);
    expect(gm.refused).toEqual([]);
    const grown = gm.library.at(-1)!;
    expect(grown).toMatchObject({ width: 3, height: 2, shifted: { x: 2, y: 1 } });
    expect(Object.keys(grown.layers![0]!.tiles).sort()).toEqual(['0,0', '2,1']);
    expect(grown.pointLights).toEqual([{ gx: 2, gy: 1, rangeFt: 20 }]);
    await edit(gm, [{ op: 'light:remove', index: 0 } as ArenaOp, { op: 'erase', layerId, cells: [{ gx: 0, gy: 0 }] }], made.id);
    expect(gm.library.at(-1)).toMatchObject({ width: 1, height: 1, shifted: { x: 0, y: 0 } });
    expect(gm.refused).toEqual([]);
  });
});

describe('the arena library', () => {
  it('a new arena is the GM\'s to edit alone: saved on each edit, never sent to the players', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:arena:new', { name: 'Bone Pit' });
    await sleep(400);
    const made = gm.library.at(-1)!;
    expect(made).toMatchObject({ name: 'Bone Pit', width: 0, height: 0 });
    expect(made.layers).toHaveLength(1);
    await edit(gm, [{ op: 'paint', layerId: made.layers![0]!.id, cells: [{ gx: 0, gy: 0 }, { gx: 1, gy: 0 }], tile: { theme: 'crypt', material: 'stone' } }], made.id);
    expect(gm.library.at(-1)?.cells).toEqual([[1, 1]]);
    expect((await readLibraryArena(SLUG, made.id))?.cells[0]![1]).toBe(1);
    expect(playerMaps.some(d => d.id === made.id)).toBe(false);
    gm.s.emit('gm:arena:open', { arenaId: made.id });
    await sleep(300);
    expect(gm.library.at(-1)?.id).toBe(made.id);
    gm.s.emit('gm:arena:delete', { arenaId: made.id });
    await sleep(300);
    expect(await readLibraryArena(SLUG, made.id)).toBeNull();
    expect(gm.lists.at(-1)?.some(a => a.id === made.id)).toBe(false); // the GM's list, fresh
  });

  it('saves the live map into the library as a new arena', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'layer:add', id: 'x', name: 'x' }]);
    gm.s.emit('gm:arena:save', { mapId: dungeon.id, name: 'Hall Copy' });
    await sleep(400);
    const saved = (await listLibraryArenas(SLUG)).find(a => a.name === 'Hall Copy');
    expect(saved).toBeTruthy();
    expect(gm.lists.at(-1)?.some(a => a.id === saved!.id)).toBe(true);
    expect(saved!.id).not.toBe(dungeon.id);
    expect((await readLibraryArena(SLUG, saved!.id))?.layers).toHaveLength(2);
  });

  it('refuses a map that isn\'t this game\'s, and a size past 100 cells a side', async () => {
    const gm = await gmSeat();
    await edit(gm, [{ op: 'rename', name: 'x' }], 'no-such-map');
    expect(gm.refused.at(-1)).toMatch(/no such map/i);
    gm.s.emit('gm:arena:new', { name: 'Huge' });
    await sleep(300);
    const made = gm.library.at(-1)!;
    const paint = (gx: number) => edit(gm, [{ op: 'paint', layerId: made.layers![0]!.id, cells: [{ gx, gy: 0 }], tile: { theme: 'crypt', material: 'stone' } }], made.id);
    await paint(0); await paint(99);
    expect(gm.library.at(-1)?.width).toBe(100);
    await paint(100);
    expect(gm.refused.at(-1)).toMatch(/100/);
  });
});

it('is not something a player socket can do', async () => {
  aria.emit('gm:arena:edit' as never, { mapId: dungeon.id, ops: [{ op: 'erase', layerId: 'x', cells: [{ gx: 6, gy: 6 }] }] } as never);
  await sleep(400);
  expect(dungeon.cells[6]![6]).toBe(1);
  expect(dungeon.layers).toBeUndefined();
});
