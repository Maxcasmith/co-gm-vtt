import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Own throwaway storage root, as routes/adminGate.test.ts does — campaigns made here never touch the real ones.
await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  process.env.STORAGE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'cogm-create-'));
  process.env.STORAGE_TEXT_BACKEND = 'local';
  process.env.STORAGE_MEDIA_BACKEND = 'local';
  delete process.env.DEPLOY_TARGET;
});

// The license/JWT gate is covered by routes/adminGate.test.ts; here every caller is past it.
vi.mock('@/presentation/middleware/AuthMiddleware/AuthMiddleware.ts', async orig => ({
  ...(await orig<object>()),
  licenseOrJwtMiddleware: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
// Who's signed in (SaaS): set per test.
const login = vi.hoisted(() => ({ user: null as string | null | 'expired' }));
vi.mock('@/gameOwner.ts', async orig => ({ ...(await orig<object>()), signedInUser: async () => login.user }));

import express from 'express';
import request from 'supertest';
import { AI_GROUPS } from 'shared';
import { campaignsRouter } from '@/routes/campaigns.ts';
import { getWorldMeta, readManifest } from '@/storage.ts';
import { stubAdapter } from '@/providers/stub.ts';

/** `from`: the caller's address as the API sees it (desktop: only the host machine may make a co-GM game). */
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', campaignsRouter);
  return app;
};
const host = appFrom('127.0.0.1');
const lan = appFrom('192.168.1.40');
const create = (body: object, app = host) => request(app).post('/api/campaigns/co-gm').send(body);

let stubCalls: () => number;
beforeEach(() => {
  const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete'), vi.spyOn(stubAdapter, 'stream')];
  stubCalls = () => spies.reduce((n, s) => n + s.mock.calls.length, 0);
  login.user = null;
});
afterEach(() => { vi.restoreAllMocks(); delete process.env.DEPLOY_TARGET; });

describe('POST /api/campaigns/co-gm (desktop)', () => {
  it('makes an empty co-GM world with every switch off and no model call', async () => {
    const res = await create({ name: 'Ashen Vale' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: 'ashen-vale', name: 'Ashen Vale' });
    const meta = await getWorldMeta('ashen-vale');
    expect(meta).toMatchObject({ name: 'Ashen Vale', campaignDir: 'ashen-vale', type: 'campaign', mode: 'co-gm' });
    expect(meta?.gm).toEqual({ ai: Object.fromEntries(AI_GROUPS.map(g => [g, false])), vdmTagged: false });
    expect(meta?.generating).toBeUndefined();
    expect(meta?.ownerUserId).toBeUndefined(); // desktop: the host machine is the GM, not an account
    expect((await readManifest('ashen-vale'))?.currentLocation).toBeNull();
    expect(stubCalls()).toBe(0);
  });

  it('keeps only real switches, and only true/false', async () => {
    const res = await create({ name: 'Switches', ai: { narration: true, images: 'yes', bogus: true, recaps: false } });
    expect(res.status).toBe(200);
    const ai = (await getWorldMeta(res.body.id))!.gm!.ai;
    expect(Object.keys(ai).sort()).toEqual([...AI_GROUPS].sort());
    expect(ai.narration).toBe(true);
    expect(ai.images).toBe(false);
    expect(ai.recaps).toBe(false);
  });

  it('keeps the areas switched off, and only real ones', async () => {
    const res = await create({ name: 'Areas', ai: { world: true }, aiOff: ['npcs', 'npcs', 'bogus', 7] });
    expect((await getWorldMeta(res.body.id))!.gm!.aiOff).toEqual(['npcs']);
  });

  it.each([[{}], [{ name: '' }], [{ name: '   ' }], [{ name: 42 }], [{ name: '!!!' }]])('refuses a missing or unusable name: %j', async body => {
    const res = await create(body);
    expect(res.status).toBe(400);
  });

  it('trims the name', async () => {
    const res = await create({ name: '  Trimmed Keep  ' });
    expect(res.body).toEqual({ id: 'trimmed-keep', name: 'Trimmed Keep' });
  });

  it('never overwrites a game with the same name', async () => {
    const a = await create({ name: 'Twin Peaks' });
    const b = await create({ name: 'Twin Peaks' });
    expect(a.body.id).toBe('twin-peaks');
    expect(b.body.id).toBe('twin-peaks-2');
  });

  it('refuses a caller that is not the host machine, and writes nothing', async () => {
    const res = await create({ name: 'Lan Party' }, lan);
    expect(res.status).toBe(403);
    expect(await getWorldMeta('lan-party')).toBeNull();
  });

  it('lists the game as ready and as co-GM; full-AI games carry no mode', async () => {
    await create({ name: 'Listed' });
    const list = (await request(host).get('/api/campaigns')).body as { id: string; mode?: string; worldStatus?: string }[];
    const listed = list.find(c => c.id === 'listed');
    expect(listed?.mode).toBe('co-gm');
    expect(['ready', undefined]).toContain(listed?.worldStatus);
  });

  it('serves its mode and switches on GET /:id', async () => {
    await create({ name: 'Readable', ai: { voices: true } });
    const res = await request(host).get('/api/campaigns/readable');
    expect(res.body.mode).toBe('co-gm');
    expect(res.body.gm.ai.voices).toBe(true);
  });
});

describe('POST /api/campaigns/co-gm (SaaS)', () => {
  beforeEach(() => { process.env.DEPLOY_TARGET = 'saas'; });

  it('stamps the signed-in account as owner (the GM)', async () => {
    login.user = 'user-123';
    const res = await create({ name: 'Owned' }, lan);
    expect(res.status).toBe(200);
    expect((await getWorldMeta(res.body.id))?.ownerUserId).toBe('user-123');
  });

  it('refuses a caller with no login: nobody could GM the game', async () => {
    const res = await create({ name: 'Orphan' }, lan);
    expect(res.status).toBe(401);
    expect(await getWorldMeta('orphan')).toBeNull();
  });

  it('asks an expired login to refresh', async () => {
    login.user = 'expired';
    const res = await create({ name: 'Stale' }, lan);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_EXPIRED');
  });
});
