// The world editors' HTTP side (docs/CO-GM.md, chunk 3): the GM lists, opens, saves and deletes people, places and
// factions, and writes the lore's sections. Only the GM.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, type GmNpcForm } from 'shared';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';

const SLUG = '__test-gm-world-routes__';
const HOST = '127.0.0.1', LAN = '192.168.1.40';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const gm = () => request(appFrom(HOST));
const url = (rest: string) => `/api/campaigns/${SLUG}/gm/world/${rest}`;
const npc: GmNpcForm = {
  name: 'Odile Varn', role: 'Ferry keeper', race: 'Human', gender: 'Female', occupation: 'Ferrywoman', foundAt: '',
  personality: 'Careful.', motivation: 'Keep the ferry.', secret: 'Smuggles letters.', faction: 'Independent', crossFactionTie: '', extra: '',
};

beforeAll(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: 'The Fens', campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
});
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('people, places and factions', () => {
  it('saves, lists, opens and deletes', async () => {
    const saved = await gm().post(url('npc')).send({ form: npc, notes: 'Hums.' });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ slug: 'odile-varn' });
    expect((await gm().get(url('npc'))).body).toMatchObject([{ kind: 'npc', slug: 'odile-varn', name: 'Odile Varn', role: 'Ferry keeper' }]);
    expect((await gm().get(url('npc/odile-varn'))).body).toMatchObject({ form: { secret: 'Smuggles letters.' }, notes: 'Hums.' });
    expect((await gm().delete(url('npc/odile-varn'))).status).toBe(200);
    expect((await gm().get(url('npc/odile-varn'))).status).toBe(404);
  });

  it('refuses a bad kind, a bad form, a missing entry, and anyone but the GM', async () => {
    expect((await gm().get(url('dragon'))).status).toBe(400);
    expect((await gm().post(url('npc')).send({ form: { ...npc, name: '' } })).body.error).toBe('Give it a name');
    expect((await gm().delete(url('npc/nobody'))).status).toBe(400);
    expect((await gm().get(url('npc/..%2F..%2Fmeta'))).status).toBe(404);
    expect((await request(appFrom(LAN)).get(url('npc'))).status).toBe(403);
    expect((await request(appFrom(LAN)).post(url('npc')).send({ form: npc })).status).toBe(403);
  });
});

describe('codex', () => {
  it("shows the GM who knows what", async () => {
    const { writeCampaignFile } = await import('@/storage.ts');
    await writeCampaignFile(SLUG, 'codex.json', JSON.stringify({ 'lore/History': ['Aria'] }));
    expect((await gm().get(`/api/campaigns/${SLUG}/gm/codex`)).body).toEqual({ 'lore/History': ['Aria'] });
    expect((await request(appFrom(LAN)).get(`/api/campaigns/${SLUG}/gm/codex`)).status).toBe(403);
  });
});

describe('lore', () => {
  it('writes and reads a section', async () => {
    expect((await gm().put(url('lore')).send({ section: 'History', text: 'The river rose.' })).status).toBe(200);
    expect((await gm().get(url('lore'))).body).toMatchObject({ History: 'The river rose.', Overview: '' });
    expect((await gm().put(url('lore')).send({ section: 'Nope', text: 'x' })).status).toBe(400);
    expect((await request(appFrom(LAN)).get(url('lore'))).status).toBe(403);
  });
});

describe('the folder tree', () => {
  it('lists the tree and changes it, for the GM only', async () => {
    const tree = `/api/campaigns/${SLUG}/gm/tree`;
    const made = await gm().post(tree).send({ op: 'mkdir', path: 'Act 1' });
    expect(made.status).toBe(200);
    expect(made.body.folders).toContain('Act 1');
    expect((await gm().get(tree)).body.folders).toEqual(['Act 1', 'Encounters', 'Factions', 'NPCs', 'Nemeses', 'Points of Interest', 'Quests', 'Scenes', 'Sessions', 'Settlements']);
    expect((await gm().post(tree).send({ op: 'mkdir', path: 'Act 1' })).body).toEqual({ error: 'There is a folder by that name here already' });
    expect((await request(appFrom(LAN)).get(tree)).status).toBe(403);
    expect((await request(appFrom(LAN)).post(tree).send({ op: 'mkdir', path: 'Act 2' })).status).toBe(403);
  });
});
