// The quest editor's routes (docs/CO-GM.md, Quests): list, save, resolve, delete — the GM's seat only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, type GmQuestline } from 'shared';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';

const SLUG = '__test-gm-quest-routes__';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const host = () => request(appFrom('127.0.0.1'));
const base = `/api/campaigns/${SLUG}/gm/questlines`;
const draft = { line: { name: 'The Drowned Bell', goals: [] }, quests: [{ name: 'Raise the bell', description: '' }] };

beforeAll(() => writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } }));
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('/gm/questlines', () => {
  it('saves, lists, resolves and deletes', async () => {
    const saved = (await host().post(base).send(draft)).body as GmQuestline;
    expect(saved.line.id).toBeTruthy();
    expect(((await host().get(base)).body as GmQuestline[]).map(l => l.line.name)).toEqual(['The Drowned Bell']);
    expect((await host().delete(`${base}/${saved.line.id}`)).status).toBe(200);
    expect((await host().get(base)).body).toEqual([]);
    const again = (await host().post(base).send(draft)).body as GmQuestline;
    const done = await host().post(`${base}/${again.line.id}/resolve`);
    expect(done.status).toBe(200);
    expect(done.body.line.status).toBe('resolved');
    expect((await host().post(`${base}/${again.line.id}/resolve`)).status).toBe(400);
  });

  it('refuses a bad save, and anyone but the GM', async () => {
    expect((await host().post(base).send({ line: { name: '' }, quests: [] })).status).toBe(400);
    expect((await request(appFrom('192.168.1.40')).get(base)).status).toBe(403);
  });
});
