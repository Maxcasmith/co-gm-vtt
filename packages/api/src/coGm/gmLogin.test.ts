// The GM's lobby login (docs/CO-GM.md, "The GM's seat"): the owner's account password for a token kept as a hash in
// gm.json, and that token proving the seat over HTTP (x-gm-token) or a socket handshake (gmToken) from any machine.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcrypt';
import type { Request } from 'express';
import type { WorldMeta } from 'shared';
import { deleteCampaign, readCampaignFile, writeWorldMeta } from '@/storage.ts';
import { gmLogIn, gmTokenMatches } from './gmLogin.ts';
import { gmSeat } from './owner.ts';

const accounts: Record<string, { id: string; email: string; password: string | null }> = {};
vi.mock('@repositories/UserRepository/UserRepository', () => ({
  UserRepository: class {
    findById(id: string) { return Promise.resolve(Object.values(accounts).find(a => a.id === id) ?? null); }
    findByEmail(email: string) { return Promise.resolve(accounts[email] ?? null); }
  },
}));
vi.mock('@/licenses/licenseFile.ts', () => ({ storedLicenseEmail: () => Promise.resolve('host@example.test') }));

const SLUG = '__selfcheck-gm-login__';
const FULL_AI = '__selfcheck-gm-login-full__';
/** A call from another machine on the LAN: never the host, so only the token can seat it. */
const remote = (headers: Record<string, string> = {}) => ({ headers, socket: { remoteAddress: '192.168.1.20' } }) as unknown as Request;
const target = process.env.DEPLOY_TARGET;

beforeAll(async () => {
  const hash = await bcrypt.hash('owner-pass', 4);
  accounts['owner@example.test'] = { id: 'owner-1', email: 'owner@example.test', password: hash };
  accounts['host@example.test'] = { id: 'host-1', email: 'host@example.test', password: await bcrypt.hash('host-pass', 4) };
  await writeWorldMeta(SLUG, { name: 'GM login', mode: 'co-gm', ownerUserId: 'owner-1' } as WorldMeta);
  await writeWorldMeta(FULL_AI, { name: 'Full AI', ownerUserId: 'owner-1' } as WorldMeta);
});
afterEach(() => { process.env.DEPLOY_TARGET = target; });
afterAll(async () => { await deleteCampaign(SLUG); await deleteCampaign(FULL_AI); });

describe('desktop', () => {
  it("opens with the license owner's password, and the token seats a LAN machine", async () => {
    delete process.env.DEPLOY_TARGET;
    expect(await gmSeat(SLUG, remote())).toBe('refused');
    expect(await gmLogIn(SLUG, 'owner-pass')).toBeNull();
    const token = await gmLogIn(SLUG, 'host-pass');
    expect(token).toEqual(expect.any(String));
    expect(await readCampaignFile(SLUG, 'gm.json')).not.toContain(token!);
    expect(await gmSeat(SLUG, remote({ 'x-gm-token': token! }))).toBe('ok');
    expect(await gmSeat(SLUG, remote(), token)).toBe('ok');
    expect(await gmSeat(SLUG, remote({ 'x-gm-token': 'guess' }))).toBe('refused');
  });
});

describe('SaaS', () => {
  it("opens with the game owner's password; a new login ends the last one", async () => {
    process.env.DEPLOY_TARGET = 'saas';
    expect(await gmLogIn(SLUG, 'host-pass')).toBeNull();
    const first = await gmLogIn(SLUG, 'owner-pass');
    const second = await gmLogIn(SLUG, 'owner-pass');
    expect(await gmTokenMatches(SLUG, second)).toBe(true);
    expect(await gmTokenMatches(SLUG, first)).toBe(false);
    expect(await gmSeat(SLUG, remote({ 'x-gm-token': second! }))).toBe('ok');
  });

  it('refuses a full-AI game, an empty password and an account with no password', async () => {
    process.env.DEPLOY_TARGET = 'saas';
    expect(await gmLogIn(FULL_AI, 'owner-pass')).toBeNull();
    expect(await gmLogIn(SLUG, '')).toBeNull();
    expect(await gmLogIn(SLUG, 42)).toBeNull();
    accounts['owner@example.test']!.password = null;
    expect(await gmLogIn(SLUG, 'owner-pass')).toBeNull();
  });
});
