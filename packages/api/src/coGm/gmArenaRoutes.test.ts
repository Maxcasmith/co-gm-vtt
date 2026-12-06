// The arena editor's HTTP side (docs/CO-GM.md, chunk 2b): the prop palette, the arena library, and the upload folder.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { AI_GROUPS_OFF, type Dungeon } from 'shared';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import { saveLibraryArena } from '@/storageArenas.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';

const SLUG = '__test-gm-arena-routes__';
const HOST = '127.0.0.1', LAN = '192.168.1.40';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const png = () => sharp({ create: { width: 40, height: 20, channels: 4, background: { r: 200, g: 10, b: 10, alpha: 1 } } }).png().toBuffer();

beforeAll(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await saveLibraryArena(SLUG, { id: 'pit', name: 'The Pit', width: 5, height: 5, cells: [], rooms: [], entities: [], layers: [] } as Dungeon);
});
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('GET /gm/palette', () => {
  it('lists every stored prop with where it sits in the catalogue, its art, size and cover', async () => {
    const res = await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/palette`);
    expect(res.status).toBe(200);
    const props = res.body.props as { setting: string; tone: string; category: string; noun: string; url: string; sizeXY: [number, number] }[];
    expect(props.length).toBeGreaterThan(0);
    const one = props[0]!;
    expect(one.url).toBe(`/api/props/${one.setting}/${one.tone}/${one.noun}/sprite_01.png`);
    expect(one.category).toBeTruthy();
    expect(one.sizeXY).toHaveLength(2);
  });

  it('is the GM\'s only', async () => {
    expect((await request(appFrom(LAN)).get(`/api/campaigns/${SLUG}/gm/palette`)).status).toBe(403);
  });
});

describe('the arena library', () => {
  it('lists the saved arenas and hands one back whole', async () => {
    const list = await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/arenas`);
    expect(list.body).toEqual([{ id: 'pit', name: 'The Pit', width: 5, height: 5 }]);
    const one = await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/arenas/pit`);
    expect(one.body.name).toBe('The Pit');
    expect((await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/arenas/nope`)).status).toBe(404);
  });

  it('is the GM\'s only', async () => {
    expect((await request(appFrom(LAN)).get(`/api/campaigns/${SLUG}/gm/arenas`)).status).toBe(403);
    expect((await request(appFrom(LAN)).get(`/api/campaigns/${SLUG}/gm/arenas/pit`)).status).toBe(403);
  });
});

describe('uploads', () => {
  it('takes a PNG, keeps it as WebP in the game\'s folder, lists it, and serves it to anyone at the table', async () => {
    const up = await request(appFrom(HOST)).post(`/api/campaigns/${SLUG}/gm/uploads`).send({ base64image: (await png()).toString('base64') });
    expect(up.status).toBe(200);
    expect(up.body.file).toMatch(/^[\w-]+\.webp$/);
    expect(up.body.url).toBe(`/api/campaigns/${SLUG}/gm/uploads/${up.body.file}`);
    expect(up.body).toMatchObject({ width: 40, height: 20 });
    const list = await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/uploads`);
    expect(list.body).toContainEqual(expect.objectContaining({ file: up.body.file, url: up.body.url }));
    const served = await request(appFrom(LAN)).get(up.body.url as string); // a player's machine draws it too
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/webp');
  });

  it('refuses what is not a PNG, JPEG or WebP image', async () => {
    const res = await request(appFrom(HOST)).post(`/api/campaigns/${SLUG}/gm/uploads`).send({ base64image: Buffer.from('not an image').toString('base64') });
    expect(res.status).toBe(400);
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).gif().toBuffer();
    expect((await request(appFrom(HOST)).post(`/api/campaigns/${SLUG}/gm/uploads`).send({ base64image: gif.toString('base64') })).status).toBe(400);
  });

  it('refuses an image over 10 MB', async () => {
    const res = await request(appFrom(HOST)).post(`/api/campaigns/${SLUG}/gm/uploads`).send({ base64image: Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64') });
    expect(res.status).toBe(413);
  });

  it('takes uploads from the GM only, and serves only real files', async () => {
    expect((await request(appFrom(LAN)).post(`/api/campaigns/${SLUG}/gm/uploads`).send({ base64image: (await png()).toString('base64') })).status).toBe(403);
    expect((await request(appFrom(LAN)).get(`/api/campaigns/${SLUG}/gm/uploads`)).status).toBe(403);
    expect((await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/uploads/missing.webp`)).status).toBe(404);
  });
});
