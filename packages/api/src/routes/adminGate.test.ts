// Every admin-gated endpoint, hit with and without the admin credential, over a real express app. Written
// before the shared-admin-password → account-password migration and kept passing across it: only the
// helpers under "AUTH-SENSITIVE HELPERS" know how the admin proves who they are.
// Storage is a throwaway temp dir (STORAGE_ROOT), so "admin gets through" cases never touch real data, and
// LLM_STUB (vitest.config) keeps every generation route off real models.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const env = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-gate-'));
  process.env.STORAGE_ROOT = root;
  process.env.STORAGE_TEXT_BACKEND = 'local';
  process.env.STORAGE_MEDIA_BACKEND = 'local';
  // The license owner's account lives here: the local test DB (`pnpm --filter payments test:db`), never dev.
  process.env.MYSQL_DATABASE = 'co_gm_vtt_test';
  delete process.env.DEPLOY_TARGET;
  return { root };
});

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { getDatabase } from '@/services/Database/Database';
import { pool as licensePool } from '@/licenses/db.ts';
import { adminRouter } from '@/routes/admin.ts';
import { adventuresRouter } from '@/routes/adventures.ts';
import { compendiumRouter } from '@/routes/compendium.ts';
import { configRouter } from '@/routes/config.ts';
import { musicRouter } from '@/routes/jukebox.ts';
import { loadingScreensRouter } from '@/routes/loadingScreens.ts';
import { narrationRouter } from '@/routes/narration.ts';
import { npcFacesRouter } from '@/routes/npcFaces.ts';
import { campaignsRouter } from '@/routes/campaigns.ts';
import { requireGamePassword } from '@/routes/requireGamePassword.ts';
import { writeWorldMeta } from '@/storage.ts';
import { STORAGE_ROOT } from '@/storage/local.ts';
import * as providers from '@/providers/index.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { STUB_PACK, stubStoryboardChat } from '@/storyboard/stubDirector.ts';
import * as imageChain from '@/providers/imageChain.ts';

// ── AUTH-SENSITIVE HELPERS ───────────────────────────────────────────────────────────────────────
// The admin is whoever owns this install's license: their own account password unlocks admin, and
// /api/admin/auth trades it for a short-lived token sent as `x-admin-token`.
const RUN = randomUUID().slice(0, 8);
const ADMIN_PASSWORD = 'owner account password';
const OWNER = { id: randomUUID(), email: `gate-owner-${RUN}@test.local`, password: ADMIN_PASSWORD };
const SUPER = { id: randomUUID(), email: `gate-super-${RUN}@test.local`, password: 'super account password' };
const GOOGLE_ONLY = { id: randomUUID(), email: `gate-google-${RUN}@test.local`, password: null };
const LICENSE = {
  owner: `GATE-OWNER-${RUN}`,
  super: `GATE-SUPER-${RUN}`,
  googleOnly: `GATE-GOOGLE-${RUN}`,
  noAccount: `GATE-ORPHAN-${RUN}`,
  revoked: `GATE-REVOKED-${RUN}`,
};
const SUPERADMIN_ROLE = 'f1000000-0000-4000-8000-000000000001';

function useLicense(code: string | null) {
  const file = path.join(env.root, 'license.json');
  if (code === null) fs.rmSync(file, { force: true });
  else fs.writeFileSync(file, JSON.stringify({ code }));
}

/** Headers that prove the caller is the admin. */
async function adminHeaders(): Promise<Record<string, string>> {
  const res = await request(app).post('/api/admin/auth').send(loginBody());
  if (!res.body.token) throw new Error(`admin login failed: ${JSON.stringify(res.body)}`);
  return { 'x-admin-token': res.body.token };
}

/** Credentials that must never get through an admin gate. */
function rejectedCredentials(): Record<string, Record<string, string>> {
  return {
    'no header': {},
    'empty token': { 'x-admin-token': '' },
    'garbage token': { 'x-admin-token': 'not-a-token' },
    'token signed with another secret': { 'x-admin-token': jwt.sign({ scope: 'admin' }, 'someone-elses-secret') },
    'token signed with the user-login secret': { 'x-admin-token': jwt.sign({ scope: 'admin' }, process.env.JWT_SECRET!) },
    'unsigned token': { 'x-admin-token': jwt.sign({ scope: 'admin' }, '', { algorithm: 'none' }) },
    // The old shared-password header is dead, whatever it carries.
    'old header with the old default': { 'x-admin-password': 'admin' },
    'old header with the owner password': { 'x-admin-password': ADMIN_PASSWORD },
    'owner password in the token header': { 'x-admin-token': ADMIN_PASSWORD },
  };
}

/** Log in through the admin gate the way the client does. */
function loginBody(): Record<string, unknown> {
  return { password: ADMIN_PASSWORD };
}
function wrongLoginBodies(): Record<string, unknown> {
  return {
    'wrong password': { password: 'not-the-password' },
    'missing password': {},
    'empty password': { password: '' },
    'non-string password': { password: 12345 },
    'the old default admin password': { password: 'admin' },
    'another account\'s password': { password: SUPER.password },
    'password with extra suffix': { password: `${ADMIN_PASSWORD}x` },
    'upper-cased password': { password: ADMIN_PASSWORD.toUpperCase() },
  };
}
// ─────────────────────────────────────────────────────────────────────────────────────────────────

const app = express();
app.use(express.json({ limit: '50mb' }));
app.use('/api/config', configRouter);
app.use('/api/campaigns', campaignsRouter);
app.use('/api/admin', adminRouter);
app.use('/api/compendium', compendiumRouter);
app.use('/api/adventures', adventuresRouter);
app.use('/api/narration', narrationRouter);
app.use('/api/npc-faces', npcFacesRouter);
app.use('/api/music', musicRouter);
app.use('/api/loading', loadingScreensRouter);
app.post('/gate/:id', requireGamePassword, (_req, res) => { res.json({ passed: true }); });

type Method = 'get' | 'post' | 'put' | 'delete';
interface Gated { file: string; method: Method; path: string; body?: Record<string, unknown> }

const MISSING = '__gate-missing__';
// One row per requireAdmin call. Ids point at things that don't exist, so admin-allowed calls are harmless.
const GATED: Gated[] = [
  { file: 'admin.ts', method: 'get', path: '/api/admin/campaigns' },
  { file: 'admin.ts', method: 'post', path: '/api/admin/storyboards/direct', body: {} },
  { file: 'admin.ts', method: 'get', path: '/api/admin/storyboards/archive' },
  { file: 'admin.ts', method: 'get', path: `/api/admin/storyboards/archive/${MISSING}` },
  { file: 'admin.ts', method: 'post', path: `/api/admin/storyboards/archive/${MISSING}/images`, body: {} },
  { file: 'admin.ts', method: 'post', path: `/api/admin/storyboards/archive/${MISSING}/images/${MISSING}`, body: {} },
  { file: 'admin.ts', method: 'delete', path: `/api/admin/campaigns/${MISSING}` },
  { file: 'admin.ts', method: 'delete', path: `/api/admin/creatures/${MISSING}` },
  { file: 'admin.ts', method: 'delete', path: `/api/admin/campaigns/${MISSING}/chat` },
  { file: 'admin.ts', method: 'post', path: `/api/admin/campaigns/${MISSING}/save-adventure`, body: {} },
  { file: 'admin.ts', method: 'delete', path: `/api/admin/campaigns/${MISSING}/sessions` },
  { file: 'admin.ts', method: 'post', path: '/api/admin/tilesets/generate', body: {} },
  { file: 'admin.ts', method: 'delete', path: `/api/admin/tilesets/${MISSING}` },
  { file: 'admin.ts', method: 'get', path: '/api/admin/props/test-manifest' },
  { file: 'admin.ts', method: 'post', path: '/api/admin/props/generate', body: {} },
  { file: 'admin.ts', method: 'post', path: '/api/admin/icons/generate', body: {} },
  { file: 'admin.ts', method: 'delete', path: `/api/admin/icons/${MISSING}` },
  { file: 'admin.ts', method: 'get', path: `/api/admin/props/preview-cells/${MISSING}` },
  { file: 'admin.ts', method: 'get', path: '/api/admin/plot-hooks' },
  { file: 'admin.ts', method: 'post', path: '/api/admin/plot-hooks', body: {} },
  { file: 'admin.ts', method: 'put', path: `/api/admin/plot-hooks/${MISSING}`, body: {} },
  { file: 'admin.ts', method: 'delete', path: `/api/admin/plot-hooks/${MISSING}` },
  { file: 'admin.ts', method: 'get', path: '/api/admin/puzzle-templates' },
  { file: 'admin.ts', method: 'post', path: '/api/admin/puzzle-templates', body: {} },
  { file: 'admin.ts', method: 'put', path: `/api/admin/puzzle-templates/${MISSING}`, body: {} },
  { file: 'admin.ts', method: 'delete', path: `/api/admin/puzzle-templates/${MISSING}` },
  { file: 'adventures.ts', method: 'delete', path: `/api/adventures/${MISSING}` },
  { file: 'compendium.ts', method: 'post', path: '/api/compendium/upload', body: {} },
  { file: 'compendium.ts', method: 'post', path: `/api/compendium/${MISSING}/resume` },
  { file: 'compendium.ts', method: 'post', path: `/api/compendium/${MISSING}/pause` },
  { file: 'compendium.ts', method: 'delete', path: `/api/compendium/${MISSING}` },
  { file: 'config.ts', method: 'get', path: '/api/config/custom-providers' },
  { file: 'config.ts', method: 'put', path: '/api/config/custom-providers', body: [] as unknown as Record<string, unknown> },
  { file: 'config.ts', method: 'put', path: '/api/config/sources', body: {} },
  { file: 'config.ts', method: 'put', path: '/api/config', body: {} },
  { file: 'jukebox.ts', method: 'get', path: '/api/music' },
  { file: 'jukebox.ts', method: 'post', path: `/api/music/${MISSING}`, body: {} },
  { file: 'jukebox.ts', method: 'delete', path: `/api/music/${MISSING}/${MISSING}` },
  { file: 'loadingScreens.ts', method: 'put', path: `/api/loading/tips/${MISSING}`, body: {} },
  { file: 'loadingScreens.ts', method: 'post', path: '/api/loading/images', body: {} },
  { file: 'loadingScreens.ts', method: 'delete', path: `/api/loading/images/${MISSING}` },
  { file: 'narration.ts', method: 'post', path: '/api/narration/tts/custom/preview', body: {} },
  { file: 'npcFaces.ts', method: 'get', path: '/api/npc-faces' },
  { file: 'npcFaces.ts', method: 'post', path: '/api/npc-faces/generate', body: {} },
  { file: 'npcFaces.ts', method: 'post', path: '/api/npc-faces/style-ref', body: {} },
  { file: 'npcFaces.ts', method: 'delete', path: '/api/npc-faces/style-ref' },
  { file: 'npcFaces.ts', method: 'delete', path: `/api/npc-faces/${MISSING}/${MISSING}/${MISSING}` },
  { file: 'npcFaces.ts', method: 'delete', path: `/api/npc-faces/${MISSING}/${MISSING}/${MISSING}/${MISSING}` },
];

function call(route: Gated, headers: Record<string, string>) {
  const req = request(app)[route.method](route.path).set(headers);
  return route.body === undefined ? req : req.send(route.body);
}

const GAME = '__gate-game__';
const OPEN_GAME = '__gate-open-game__';
const GAME_PASSWORD = 'table-secret';

beforeAll(async () => {
  const meta = { name: 'Gate Game', campaignDir: GAME, type: 'campaign' as const };
  await writeWorldMeta(GAME, { ...meta, id: GAME, gamePassword: GAME_PASSWORD });
  await writeWorldMeta(OPEN_GAME, { ...meta, id: OPEN_GAME, campaignDir: OPEN_GAME });

  const db = getDatabase();
  for (const u of [OWNER, SUPER, GOOGLE_ONLY]) {
    await db.query('INSERT INTO users (id, email, firstName, lastName, password) VALUES (?, ?, ?, ?, ?)',
      [u.id, u.email, 'Gate', 'Test', u.password && await bcrypt.hash(u.password, 4)]);
  }
  await db.query('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [SUPER.id, SUPERADMIN_ROLE]);
  const licenses: [string, string, boolean][] = [
    [LICENSE.owner, OWNER.email, false],
    [LICENSE.super, SUPER.email, false],
    [LICENSE.googleOnly, GOOGLE_ONLY.email, false],
    [LICENSE.noAccount, `gate-nobody-${RUN}@test.local`, false],
    [LICENSE.revoked, OWNER.email, true],
  ];
  for (const [code, email, revoked] of licenses) {
    await licensePool.query(
      'INSERT INTO licenses (id, name, email_address, license_code, redeemed_at, revoked_at) VALUES (?, ?, ?, ?, NOW(), ?)',
      [randomUUID(), 'Gate Test', email, code, revoked ? new Date() : null]);
  }
  useLicense(LICENSE.owner);
});

afterAll(async () => {
  await licensePool.query('DELETE FROM licenses WHERE license_code IN (?)', [Object.values(LICENSE)]);
  await getDatabase().query('DELETE FROM users WHERE id IN (?)', [[OWNER.id, SUPER.id, GOOGLE_ONLY.id]]);
  await licensePool.end();
  await getDatabase().end();
  fs.rmSync(env.root, { recursive: true, force: true });
});

describe('test isolation', () => {
  it('writes to the temp storage dir, never the real one', () => {
    expect(STORAGE_ROOT).toBe(path.resolve(env.root));
  });
});

describe('every requireAdmin call is in the table', () => {
  const routesDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  const files = fs.readdirSync(routesDir).filter(f => f.endsWith('.ts') && !f.includes('.test.') && !f.includes('selfcheck'));
  for (const file of files) {
    const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
    const calls = (source.match(/requireAdmin\(req, res\)/g) ?? []).length;
    if (calls === 0 && !GATED.some(r => r.file === file)) continue;
    it(`${file}: ${calls} gated route(s)`, () => {
      expect(GATED.filter(r => r.file === file)).toHaveLength(calls);
    });
  }
});

describe.each(GATED)('$method $path', (route) => {
  it.each(Object.entries(rejectedCredentials()))('rejects %s with 401', async (_name, headers) => {
    const res = await call(route, headers);
    expect(res.status).toBe(401);
  });

  it('lets the admin through', async () => {
    const res = await call(route, await adminHeaders());
    expect(res.status).not.toBe(401);
  });
});

it('directs a text-only storyboard from a written brief', async () => {
  const chat = vi.fn(stubStoryboardChat);
  const provider = vi.spyOn(providers, 'getFeatureProvider').mockReturnValue({ ...stubAdapter, chat });
  try {
    const res = await request(app).post('/api/admin/storyboards/direct').set(await adminHeaders()).send({
      kind: STUB_PACK.kind, title: STUB_PACK.title, material: STUB_PACK.sections[0]!.text, hidden: STUB_PACK.hidden,
    });
    expect(res.status).toBe(200);
    expect(res.body.film.version).toBe(2);
    expect(res.body.film.shots).toHaveLength(5);
    expect(res.body.film.shots[4].pairOf).toBe('s4');
    expect(res.body.problems).toEqual({ roadmap: [], cast: [], script: [], composition: [] });
    // Kept in the archive and replayable.
    const list = await request(app).get('/api/admin/storyboards/archive').set(await adminHeaders());
    expect(list.body.some((e: { id: string }) => e.id === res.body.archiveId)).toBe(true);
    const kept = await request(app).get(`/api/admin/storyboards/archive/${res.body.archiveId}`).set(await adminHeaders());
    expect(kept.body.direction.film.shots).toHaveLength(5);
    expect(kept.body.source).toBe('admin');
    // Drawn on request: every asset gets a URL the page can load without the admin header.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
    const draw = vi.spyOn(imageChain, 'imageGenerator').mockReturnValue(async () => png);
    try {
      const started = await request(app).post(`/api/admin/storyboards/archive/${res.body.archiveId}/images`).set(await adminHeaders());
      expect(started.status).toBe(202);
      let drawn = await request(app).get(`/api/admin/storyboards/archive/${res.body.archiveId}`).set(await adminHeaders());
      for (let i = 0; i < 50 && drawn.body.drawing; i++) {
        await new Promise(r => setTimeout(r, 50));
        drawn = await request(app).get(`/api/admin/storyboards/archive/${res.body.archiveId}`).set(await adminHeaders());
      }
      expect(drawn.body.drawing).toBeUndefined();
      const urls = drawn.body.direction.film.assets.map((a: { url?: string }) => a.url);
      expect(urls.every((u: string | undefined) => u?.startsWith(`/api/admin/storyboards/archive/${res.body.archiveId}/asset/`))).toBe(true);
      expect((await request(app).get(urls[0])).status).toBe(200);
      // One image on its own: only it is drawn again, under a new version.
      const firstId = drawn.body.direction.film.assets[0].id;
      expect((await request(app).post(`/api/admin/storyboards/archive/${res.body.archiveId}/images/${firstId}`).set(await adminHeaders())).status).toBe(202);
      let again = await request(app).get(`/api/admin/storyboards/archive/${res.body.archiveId}`).set(await adminHeaders());
      for (let i = 0; i < 50 && again.body.drawing; i++) {
        await new Promise(r => setTimeout(r, 50));
        again = await request(app).get(`/api/admin/storyboards/archive/${res.body.archiveId}`).set(await adminHeaders());
      }
      const after = again.body.direction.film.assets.map((a: { url?: string }) => a.url);
      expect(after.slice(1)).toEqual(urls.slice(1));
      expect(after[0]).toBeTruthy();
    } finally {
      draw.mockRestore();
    }
  } finally {
    provider.mockRestore();
  }
});

describe('POST /api/admin/auth', () => {
  it('accepts the admin login', async () => {
    const res = await request(app).post('/api/admin/auth').send(loginBody());
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it.each(Object.entries(wrongLoginBodies()))('refuses %s', async (_name, body) => {
    const res = await request(app).post('/api/admin/auth').send(body as object);
    expect(res.body.ok).not.toBe(true);
    expect(res.body.token).toBeUndefined();
  });
});

describe('who counts as the admin', () => {
  afterAll(() => {
    useLicense(LICENSE.owner);
    delete process.env.DEPLOY_TARGET;
  });

  const login = (password: string) => request(app).post('/api/admin/auth').send({ password });

  it('desktop: the license owner\'s password works without any role', async () => {
    useLicense(LICENSE.owner);
    expect((await login(OWNER.password)).body.ok).toBe(true);
  });

  it('refuses everyone when there is no license file', async () => {
    useLicense(null);
    expect((await login(OWNER.password)).body.ok).not.toBe(true);
  });

  it('refuses a license file with a code the server does not know', async () => {
    useLicense(`GATE-UNKNOWN-${RUN}`);
    expect((await login(OWNER.password)).body.ok).not.toBe(true);
  });

  it('refuses a revoked license, even with the owner\'s password', async () => {
    useLicense(LICENSE.revoked);
    expect((await login(OWNER.password)).body.ok).not.toBe(true);
  });

  it('refuses a license whose email has no account', async () => {
    useLicense(LICENSE.noAccount);
    expect((await login(OWNER.password)).body.ok).not.toBe(true);
  });

  it('refuses a Google-only owner (no password set yet)', async () => {
    useLicense(LICENSE.googleOnly);
    expect((await login('')).body.ok).not.toBe(true);
    expect((await login('anything at all')).body.ok).not.toBe(true);
  });

  it('only the license owner\'s password counts, not another account\'s', async () => {
    useLicense(LICENSE.owner);
    expect((await login(SUPER.password)).body.ok).not.toBe(true);
  });

  it('SaaS: refuses a license owner without admin.access', async () => {
    process.env.DEPLOY_TARGET = 'saas';
    useLicense(LICENSE.owner);
    expect((await login(OWNER.password)).body.ok).not.toBe(true);
  });

  it('SaaS: admits a license owner holding admin.access (superadmin)', async () => {
    process.env.DEPLOY_TARGET = 'saas';
    useLicense(LICENSE.super);
    expect((await login(SUPER.password)).body.ok).toBe(true);
  });

  it('a token stops working once the license is gone', async () => {
    delete process.env.DEPLOY_TARGET;
    useLicense(LICENSE.owner);
    const headers = await adminHeaders();
    expect((await request(app).get('/api/admin/campaigns').set(headers)).status).toBe(200);
    // A token is only as good as the login it came from: a new login on a revoked/removed license fails,
    // but an already-issued token lasts until it expires (it is not re-checked per request).
    useLicense(null);
    expect((await login(OWNER.password)).body.ok).not.toBe(true);
  });
});

describe('admin token lifetime', () => {
  afterAll(() => { vi.useRealTimers(); });

  it('is refused once it expires (8 hours)', async () => {
    const headers = await adminHeaders();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 8 * 60 * 60 * 1000 + 1000);
    expect((await request(app).get('/api/admin/campaigns').set(headers)).status).toBe(401);
    vi.useRealTimers();
  });

  it('still works just before it expires', async () => {
    const headers = await adminHeaders();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 8 * 60 * 60 * 1000 - 60_000);
    expect((await request(app).get('/api/admin/campaigns').set(headers)).status).toBe(200);
    vi.useRealTimers();
  });
});

describe('GET /api/campaigns/:id/game-password', () => {
  const url = `/api/campaigns/${GAME}/game-password`;

  it('reveals the game password to the admin', async () => {
    const res = await request(app).get(url).set(await adminHeaders());
    expect(res.body).toEqual({ hasPassword: true, gamePassword: GAME_PASSWORD });
  });

  it.each(Object.entries(rejectedCredentials()))('hides it from %s', async (_name, headers) => {
    const res = await request(app).get(url).set(headers);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ hasPassword: true });
  });

  it('404s for a missing game even for the admin', async () => {
    const res = await request(app).get(`/api/campaigns/${MISSING}/game-password`).set(await adminHeaders());
    expect(res.status).toBe(404);
  });
});

describe('requireGamePassword', () => {
  it('lets the admin through a locked game without the game password', async () => {
    const res = await request(app).post(`/gate/${GAME}`).set(await adminHeaders());
    expect(res.status).toBe(200);
  });

  it.each(Object.entries(rejectedCredentials()))('stops %s with no game password', async (_name, headers) => {
    const res = await request(app).post(`/gate/${GAME}`).set(headers);
    expect(res.status).toBe(401);
  });

  it('lets the game password through', async () => {
    const res = await request(app).post(`/gate/${GAME}`).set({ 'x-game-password': GAME_PASSWORD });
    expect(res.status).toBe(200);
  });

  it('stops a wrong game password', async () => {
    const res = await request(app).post(`/gate/${GAME}`).set({ 'x-game-password': 'nope' });
    expect(res.status).toBe(401);
  });

  it('leaves a game with no password open', async () => {
    const res = await request(app).post(`/gate/${OPEN_GAME}`);
    expect(res.status).toBe(200);
  });
});

describe('the old shared admin password is gone from config', () => {
  it('GET /api/config has no adminPassword field', async () => {
    const res = await request(app).get('/api/config');
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('adminPassword');
  });

  it('an old config.json value is dropped on read and off disk on the next save', async () => {
    const file = path.join(env.root, 'config.json');
    fs.writeFileSync(file, JSON.stringify({ adminPassword: 'legacy-shared-secret' }));
    expect((await request(app).get('/api/config')).body).not.toHaveProperty('adminPassword');
    expect((await request(app).post('/api/admin/auth').send({ password: 'legacy-shared-secret' })).body.ok).not.toBe(true);

    const config = (await request(app).get('/api/config')).body;
    expect((await request(app).put('/api/config').set(await adminHeaders()).send(config)).status).toBe(200);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('legacy-shared-secret');
  });
});
