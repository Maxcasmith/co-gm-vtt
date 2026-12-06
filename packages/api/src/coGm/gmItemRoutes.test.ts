// The GM's magic items (docs/CO-GM.md, chunk 3b): built from parts like the players' (shared types/magicItems.ts),
// kept in the game's library with no price and no point cap. Only the GM.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, POINT_CAP, designPoints, type ItemDesign } from 'shared';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';

const SLUG = '__test-gm-items__';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const gm = () => request(appFrom('127.0.0.1'));
const url = (rest = '') => `/api/campaigns/${SLUG}/gm/magic-items${rest}`;
export const WARD_RING: ItemDesign = { name: 'Ring of the Five Winds', base: { kind: 'wondrous', form: 'ring' }, parts: ['Fire', 'Cold', 'Lightning', 'Acid', 'Thunder'].map(damageType => ({ kind: 'resistance' as const, damageType })) };

beforeAll(() => writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } }));
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('the magic item library', () => {
  it('saves a design past the point cap, lists it with its points, opens it and deletes it', async () => {
    expect(designPoints(WARD_RING)).toBeGreaterThan(POINT_CAP);
    const saved = await gm().post(url()).send({ design: WARD_RING });
    expect(saved.status).toBe(200);
    const { id } = saved.body as { id: string };
    expect((await gm().get(url())).body).toEqual([{ id, name: 'Ring of the Five Winds', points: designPoints(WARD_RING) }]);
    expect((await gm().get(url(`/${id}`))).body).toEqual({ id, design: WARD_RING });
    const again = await gm().post(url()).send({ id, design: { ...WARD_RING, name: 'Ring of Four Winds' } });
    expect(again.body).toEqual({ id });
    expect((await gm().get(url())).body).toHaveLength(1);
    expect((await gm().delete(url(`/${id}`))).status).toBe(200);
    expect((await gm().get(url())).body).toEqual([]);
  });

  it("refuses a design with nothing to make, an unsafe id, and anyone but the GM", async () => {
    expect((await gm().post(url()).send({ design: { name: '', base: { kind: 'wondrous', form: 'ring' }, parts: [] } })).body.error).toBe('That design has nothing to make');
    expect((await gm().post(url()).send({ id: '../meta', design: WARD_RING })).status).toBe(400);
    expect((await gm().get(url('/nope'))).status).toBe(404);
    expect((await request(appFrom('192.168.1.40')).get(url())).status).toBe(403);
  });
});
