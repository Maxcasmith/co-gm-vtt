// The GM's seat: a socket with no character, only for the owner of a co-GM game, that hears everything the table does.
import type { AddressInfo } from 'node:net';
import type { Request } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';

const login = vi.hoisted(() => ({ user: null as string | null | 'expired' }));
vi.mock('@/gameOwner.ts', async orig => ({ ...(await orig<object>()), signedInUser: async () => login.user }));

import { AI_GROUPS_OFF, type WorldMeta } from 'shared';
import { aria, bootFixture, chats, idOf, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { appendChatLog, deleteCampaign, getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { httpServer, io, playerSocketIds } from '@/state.ts';
import { issueToken } from '@/characterAuth.ts';
import { updateCharacter } from '@/storage.ts';
import { gmSeat } from '@/coGm/owner.ts';

const FULL_AI = '__test-gmseat-full__';
let url = '';
let original: WorldMeta;
const open: Socket[] = [];

/** Connects with `auth`; resolves 'ok' on connect, or the server's refusal message. */
const dial = (auth: Record<string, unknown>) => new Promise<{ socket: Socket; result: string }>(resolve => {
  const socket = connect(url, { transports: ['websocket'], forceNew: true, auth, reconnection: false });
  open.push(socket);
  socket.on('connect', () => resolve({ socket, result: 'ok' }));
  socket.on('connect_error', err => resolve({ socket, result: err.message }));
});
const coGm = (owner?: string) => writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false }, ...(owner ? { ownerUserId: owner } : {}) });
const fakeReq = (address: string) => ({ socket: { remoteAddress: address }, headers: {}, cookies: {} }) as unknown as Request;

beforeAll(async () => {
  await bootFixture('gm-seat');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG)) ?? { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' };
  await writeWorldMeta(FULL_AI, { id: FULL_AI, name: FULL_AI, campaignDir: FULL_AI, type: 'campaign' });
});
afterAll(async () => {
  await deleteCampaign(FULL_AI).catch(() => {});
  await shutdownFixture();
});
beforeEach(async () => { login.user = null; delete process.env.DEPLOY_TARGET; await coGm(); });
afterEach(() => { for (const s of open.splice(0)) s.close(); delete process.env.DEPLOY_TARGET; });

describe('gmSeat (who may sit as GM)', () => {
  it('desktop: the host machine, for a co-GM game', async () => {
    expect(await gmSeat(SLUG, fakeReq('127.0.0.1'))).toBe('ok');
    expect(await gmSeat(SLUG, fakeReq('::1'))).toBe('ok');
  });
  it('desktop: never a LAN player', async () => {
    expect(await gmSeat(SLUG, fakeReq('192.168.1.40'))).toBe('refused');
  });
  it('never a full-AI game, nor a game that does not exist', async () => {
    expect(await gmSeat(FULL_AI, fakeReq('127.0.0.1'))).toBe('refused');
    expect(await gmSeat('__no-such-game__', fakeReq('127.0.0.1'))).toBe('refused');
  });
  it('SaaS: only the owning account', async () => {
    process.env.DEPLOY_TARGET = 'saas';
    await coGm('owner-1');
    login.user = 'owner-1';
    expect(await gmSeat(SLUG, fakeReq('10.0.0.2'))).toBe('ok');
    login.user = 'someone-else';
    expect(await gmSeat(SLUG, fakeReq('10.0.0.2'))).toBe('refused');
    login.user = null;
    expect(await gmSeat(SLUG, fakeReq('127.0.0.1'))).toBe('refused'); // loopback means nothing on SaaS
  });
  it('SaaS: an expired login is told so (the client refreshes and retries)', async () => {
    process.env.DEPLOY_TARGET = 'saas';
    await coGm('owner-1');
    login.user = 'expired';
    expect(await gmSeat(SLUG, fakeReq('10.0.0.2'))).toBe('expired');
  });
  it('SaaS: a co-GM game with no owner has no GM', async () => {
    process.env.DEPLOY_TARGET = 'saas';
    login.user = 'owner-1';
    expect(await gmSeat(SLUG, fakeReq('10.0.0.2'))).toBe('refused');
  });
});

describe('GM socket', () => {
  it('connects as GM from the host machine', async () => {
    expect((await dial({ campaignId: SLUG, gm: true })).result).toBe('ok');
  });
  it('is refused for a full-AI game', async () => {
    expect((await dial({ campaignId: FULL_AI, gm: true })).result).toBe('unauthorized');
  });
  it('is refused with no campaign, or a gm flag that is not exactly true', async () => {
    expect((await dial({ gm: true })).result).toBe('unauthorized');
    expect((await dial({ campaignId: SLUG, gm: 'yes' })).result).toBe('unauthorized');
  });
  it('tells an expired SaaS login to refresh', async () => {
    process.env.DEPLOY_TARGET = 'saas';
    await coGm('owner-1');
    login.user = 'expired';
    expect((await dial({ campaignId: SLUG, gm: true })).result).toBe('TOKEN_EXPIRED');
  });

  it('reads the whole table so far on sitting down, minus the DM-only context lines players never see either', async () => {
    const now = Date.now();
    await appendChatLog(SLUG, { text: 'Said before the GM sat down.', senderName: 'Aria', timestamp: now });
    await appendChatLog(SLUG, { text: '[Combat over — party victorious.]', senderName: 'System', timestamp: now + 1 });
    const history = new Promise<{ text: string }[]>(resolve => {
      const socket = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
      open.push(socket);
      socket.on('chat:history', resolve);
    });
    const texts = (await history).map(m => m.text);
    expect(texts).toContain('Said before the GM sat down.');
    expect(texts).not.toContain('[Combat over — party victorious.]');
  });

  it('hears a player\'s chat line', async () => {
    const { socket: gm } = await dial({ campaignId: SLUG, gm: true });
    const heard: string[] = [];
    gm.on('chat:message', (m: { text: string }) => heard.push(m.text));
    aria.emit('chat:message', { text: 'Can the GM hear me?' });
    await sleep(800);
    expect(heard).toContain('Can the GM hear me?');
  });

  it('hears what is sent to one player alone', async () => {
    const { socket: gm } = await dial({ campaignId: SLUG, gm: true });
    const heard: string[] = [];
    gm.on('combat:attack:blocked', ({ reason }: { reason: string }) => heard.push(reason));
    io.to(playerSocketIds.get(idOf('Aria'))!).emit('combat:attack:blocked', { reason: 'private to Aria' });
    await sleep(300);
    expect(heard).toEqual(['private to Aria']);
  });

  it('hears a player who joins after the GM sat down', async () => {
    const { socket: gm } = await dial({ campaignId: SLUG, gm: true });
    const { token, fields } = issueToken({}, 'x');
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, ...fields }));
    const { socket: bex, result } = await dial({ campaignId: SLUG, characterId: idOf('Bex'), token });
    expect(result).toBe('ok');
    await sleep(300);
    const heard: string[] = [];
    gm.on('combat:attack:blocked', ({ reason }: { reason: string }) => heard.push(reason));
    io.to(bex.id!).emit('combat:attack:blocked', { reason: 'private to Bex' });
    await sleep(300);
    expect(heard).toEqual(['private to Bex']);
  });

  it('gets each line once, though it sits in the campaign room and every player\'s room', async () => {
    const { socket: gm } = await dial({ campaignId: SLUG, gm: true });
    const heard: string[] = [];
    gm.on('combat:attack:blocked', ({ reason }: { reason: string }) => heard.push(reason));
    io.to([playerSocketIds.get(idOf('Aria'))!, `campaign:${SLUG}`]).emit('combat:attack:blocked', { reason: 'once' });
    await sleep(300);
    expect(heard).toEqual(['once']);
  });

  it('has no character: player events from it do nothing', async () => {
    const { socket: gm } = await dial({ campaignId: SLUG, gm: true });
    chats.length = 0;
    gm.emit('chat:message', { text: 'GM pretending to be a player' });
    gm.emit('roll:check', { campaignId: SLUG, characterId: idOf('Aria'), stat: 'wis', skill: 'Perception' });
    await sleep(800);
    expect(chats).not.toContain('GM pretending to be a player');
    expect(gm.connected).toBe(true);
  });

  it('leaves the player registry alone, and players still connect as before', async () => {
    const before = new Map(playerSocketIds);
    const { socket: gm } = await dial({ campaignId: SLUG, gm: true });
    await sleep(200);
    expect([...playerSocketIds.values()]).not.toContain(gm.id);
    expect(playerSocketIds.get(idOf('Aria'))).toBe(before.get(idOf('Aria')));
    expect(aria.connected).toBe(true);
  });
});

describe('the browser can reach the seat', () => {
  // The GM's socket sends its login cookie (withCredentials). A browser drops a credentialed reply that says
  // `Access-Control-Allow-Origin: *`, so our own sites must be named back, like the HTTP API does.
  const handshake = (origin: string) => fetch(`${url}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: origin } });

  it('names our own site back, with credentials allowed', async () => {
    const res = await handshake('http://localhost:5173');
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('keeps open, cookie-less CORS for any other origin (players on a LAN host)', async () => {
    const res = await handshake('http://192.168.1.20:5173');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
  });
});
