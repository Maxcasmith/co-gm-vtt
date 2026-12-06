// The arena editor's AI helpers (docs/CO-GM.md, chunk 2b): a whole arena from the GM's brief, a map dressed with props,
// and new prop art — each behind the GM's AI switches, each landing through the same checks as a hand edit.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const furnished = vi.hoisted(() => ({ seen: [] as { entities: { id: string; x: number; y: number }[]; description?: string }[] }));
vi.mock('@/dungeon/index.ts', async orig => ({
  ...(await orig<object>()),
  // The real ones draw tilesets and call the prop models: stood in for, so this checks the helper's own wiring.
  applyArenaTerrain: async (arena: Dungeon, terrain: { theme: string; material: { key: string } }) => {
    arena.theme = terrain.theme; arena.tilesetSlug = terrain.theme;
    for (const r of arena.rooms) r.material = terrain.material.key;
  },
  furnishArena: async (arena: Dungeon, terrain: { description?: string }) => {
    furnished.seen.push({ entities: arena.entities.map(e => ({ id: e.id, x: e.x, y: e.y })), ...(terrain.description ? { description: terrain.description } : {}) });
    arena.entities.push({ id: 'ai-crate', type: 'object', name: 'crate', discovered: true, x: 1, y: 1, width: 1, height: 1, cover: 'half', spriteSrc: '/api/props/fantasy/standard/crate/sprite_01.png' });
  },
}));
const art = vi.hoisted(() => ({ drawn: [] as string[] }));
vi.mock('@/dungeon/props.ts', async orig => ({ ...(await orig<object>()), generatePropSprites: async (specs: { noun: string }[]) => { art.drawn.push(...specs.map(s => s.noun)); } }));
vi.mock('@/dungeon/propCatalogue.ts', async orig => ({
  ...(await orig<object>()),
  readPropBucket: async () => ({ container: Object.fromEntries(art.drawn.map(n => [n, { description: n, sizeXY: [2, 1], cover: 'half' }])) }),
}));

import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, type Dungeon, type GmPaletteProp, type WorldMeta } from 'shared';
import { aria, bootFixture, dungeon, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { httpServer } from '@/state.ts';
import { listLibraryArenas, readLibraryArena } from '@/storageArenas.ts';
import { stubAdapter } from '@/providers/stub.ts';

let url = '';
let original: WorldMeta;
let snapshot: string;
const open: Socket[] = [];
type Seat = { s: Socket; refused: string[]; library: (Dungeon | null)[]; props: GmPaletteProp[] };
const gmSeat = () => new Promise<Seat>((resolve, reject) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
  open.push(s);
  const seat: Seat = { s, refused: [], library: [], props: [] };
  s.on('gm:refused', ({ reason }: { reason: string }) => seat.refused.push(reason));
  s.on('gm:arena', (d: Dungeon | null) => seat.library.push(d));
  s.on('gm:prop', (p: GmPaletteProp) => seat.props.push(p));
  s.on('connect', () => resolve(seat));
  s.on('connect_error', reject);
});
const playerMaps: Dungeon[] = [];
const switches = (on: Partial<typeof AI_GROUPS_OFF>) => writeWorldMeta(SLUG, { ...original, mode: 'co-gm', genre: { setting: 'fantasy', tone: 'standard' }, gm: { ai: { ...AI_GROUPS_OFF, ...on }, vdmTagged: false } });
const TERRAIN = JSON.stringify({ name: 'Flooded Mill', description: 'Millstones and sacks of grain stand in shallow water.', theme: 'river_mill', material: 'wet-planks', materialDescription: 'dark wet boards', materialCategory: 'wood', exposure: 'windowed', illumination: 0.4 });

beforeAll(async () => {
  await bootFixture('arena-ai');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
  aria.on('dungeon:loaded', (d: Dungeon) => playerMaps.push(d));
  snapshot = JSON.stringify(dungeon);
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await switches({});
  Object.assign(dungeon, JSON.parse(snapshot));
  delete dungeon.layers;
  dungeon.positions = { Aria: { gx: 2, gy: 5 } };
  playerMaps.length = 0; furnished.seen = []; art.drawn = [];
});
afterEach(() => { for (const s of open.splice(0)) s.close(); vi.restoreAllMocks(); });

describe('an arena from the GM\'s brief', () => {
  it('is refused, with no model call, while Dungeons is switched off', async () => {
    const complete = vi.spyOn(stubAdapter, 'complete');
    const gm = await gmSeat();
    gm.s.emit('gm:arena:ai:build', { brief: 'a mill by a river', width: 12, height: 10 });
    await sleep(400);
    expect(gm.refused.at(-1)).toMatch(/off for dungeons/i);
    expect(complete).not.toHaveBeenCalled();
  });

  it('asks the model for the ground from the brief, floors the whole size with it, furnishes it, and saves it', async () => {
    await switches({ dungeons: true });
    const complete = vi.spyOn(stubAdapter, 'complete').mockResolvedValue(TERRAIN);
    const gm = await gmSeat();
    gm.s.emit('gm:arena:ai:build', { brief: 'a mill by a river', width: 12, height: 10 });
    await sleep(800);
    expect(gm.refused).toEqual([]);
    expect(String(complete.mock.calls[0]![0])).toContain('a mill by a river');
    const made = gm.library.at(-1)!;
    expect(made).toMatchObject({ name: 'Flooded Mill', width: 12, height: 10, tilesetSlug: 'river_mill' });
    expect(made.cells.every(row => row.every(c => c === 1))).toBe(true);
    expect(Object.keys(made.layers![0]!.tiles)).toHaveLength(120);
    expect(made.rooms[0]!.material).toBe('wet-planks');
    expect(furnished.seen[0]!.description).toBe('Millstones and sacks of grain stand in shallow water.');
    expect(made.entities.find(e => e.id === 'ai-crate')?.layerId).toBe('base');
    expect((await readLibraryArena(SLUG, made.id))?.name).toBe('Flooded Mill');
    expect((await listLibraryArenas(SLUG)).some(a => a.id === made.id)).toBe(true);
    expect(playerMaps.some(d => d.id === made.id)).toBe(false); // the GM's alone
  });

  it('a reply with no usable ground makes nothing', async () => {
    await switches({ dungeons: true });
    vi.spyOn(stubAdapter, 'complete').mockResolvedValue('{"name": "x"}');
    const gm = await gmSeat();
    const before = (await listLibraryArenas(SLUG)).length;
    gm.s.emit('gm:arena:ai:build', { brief: 'somewhere', width: 8, height: 8 });
    await sleep(500);
    expect(gm.refused.at(-1)).toMatch(/ground/i);
    expect(await listLibraryArenas(SLUG)).toHaveLength(before);
  });

  it('refuses a blank brief and a size past the limit', async () => {
    await switches({ dungeons: true });
    const complete = vi.spyOn(stubAdapter, 'complete');
    const gm = await gmSeat();
    gm.s.emit('gm:arena:ai:build', { brief: '  ', width: 8, height: 8 });
    gm.s.emit('gm:arena:ai:build', { brief: 'a field', width: 500, height: 8 });
    await sleep(400);
    expect(gm.refused).toHaveLength(2);
    expect(complete).not.toHaveBeenCalled();
  });
});

describe('dressing a map with props', () => {
  it('furnishes the live map around the tokens on it, as one edit the players see', async () => {
    await switches({ dungeons: true });
    const gm = await gmSeat();
    gm.s.emit('gm:arena:ai:dress', { mapId: dungeon.id, brief: 'a cluttered storeroom' });
    await sleep(600);
    expect(gm.refused).toEqual([]);
    expect(furnished.seen[0]!.description).toBe('a cluttered storeroom');
    expect(furnished.seen[0]!.entities).toContainEqual(expect.objectContaining({ x: 2, y: 5 })); // Aria's cell is taken
    expect(dungeon.entities.find(e => e.id === 'ai-crate')).toBeTruthy();
    expect(dungeon.entities.some(e => e.name.startsWith('token-'))).toBe(false); // the stand-ins never stay
    expect(playerMaps.at(-1)?.entities.some(e => e.id === 'ai-crate')).toBe(true);
  });

  it('is refused while Dungeons is off', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:arena:ai:dress', { mapId: dungeon.id, brief: 'a storeroom' });
    await sleep(400);
    expect(gm.refused.at(-1)).toMatch(/off for dungeons/i);
    expect(furnished.seen).toEqual([]);
  });
});

describe('new prop art', () => {
  it('draws the prop into the game\'s setting and hands the GM its palette entry', async () => {
    await switches({ images: true });
    const gm = await gmSeat();
    gm.s.emit('gm:arena:ai:prop', { noun: 'Grain Sack', description: 'a bulging hessian sack', category: 'container', width: 2, height: 1 });
    await sleep(500);
    expect(gm.refused).toEqual([]);
    expect(art.drawn).toEqual(['grain-sack']);
    expect(gm.props.at(-1)).toMatchObject({ noun: 'grain-sack', category: 'container', url: '/api/props/fantasy/standard/grain-sack/sprite_01.png', sizeXY: [2, 1] });
  });

  it('is refused while Images is off, and when no art came of it', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:arena:ai:prop', { noun: 'sack', description: 'a sack', category: 'container', width: 1, height: 1 });
    await sleep(300);
    expect(gm.refused.at(-1)).toMatch(/off for images/i);
    await switches({ images: true });
    gm.s.emit('gm:arena:ai:prop', { noun: 'sack', description: 'a sack', category: 'not-a-category', width: 1, height: 1 });
    await sleep(300);
    expect(gm.refused).toHaveLength(2);
    expect(art.drawn).toEqual([]);
  });
});
