// A player can sit down at a brand-new co-GM game: an empty world (no map, no scene, no dungeon), every AI switch off.
// Making their character, joining, and the first session opening must all work with no model call and no error.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF } from 'shared';
import { bootFixture, character, shutdownFixture, sleep } from '@/spells/fixture.ts';
import { deleteCampaign, emptyManifest, getCharacter, writeCharacterImage, writeManifest, writeWorldMeta } from '@/storage.ts';
import { httpServer } from '@/state.ts';
import { campaignsRouter } from '@/routes/campaigns.ts';
import { scopeCampaignRequest } from '@/requestScope.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { startSession } from '@/sessionStart.ts';
import { activeSessions } from '@/state.ts';

const EMPTY = '__test-cogm-empty__';
// Mounted as index.ts mounts it: every /api/campaigns/:id call runs tagged with its game (the AI gate reads that).
const app = express();
app.use(express.json());
app.use('/api/campaigns/:id', scopeCampaignRequest);
app.use('/api/campaigns', campaignsRouter);

let url = '';
const open: Socket[] = [];
let stubCalls: () => number;
let errors: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  await bootFixture('cogm-join');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});
afterAll(async () => { await deleteCampaign(EMPTY).catch(() => {}); await shutdownFixture(); });
beforeEach(async () => {
  await deleteCampaign(EMPTY);
  activeSessions.delete(EMPTY);
  // What POST /api/campaigns/co-gm writes (coGm/createRoute.ts): a meta and an empty manifest, nothing else.
  await writeWorldMeta(EMPTY, { id: EMPTY, name: 'Empty', campaignDir: EMPTY, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await writeManifest(EMPTY, emptyManifest());
  const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete'), vi.spyOn(stubAdapter, 'stream')];
  stubCalls = () => spies.reduce((n, s) => n + s.mock.calls.length, 0);
  errors = vi.spyOn(console, 'error');
});
afterEach(() => { for (const s of open.splice(0)) s.close(); activeSessions.delete(EMPTY); vi.restoreAllMocks(); });

const { id: _id, campaignId: _cid, createdAt: _at, ...wren } = character('Wren');
const makeWren = () => request(app).post(`/api/campaigns/${EMPTY}/party`).send({ ...wren, id: 'wren', password: 'pw' });

/** Joins as Wren and collects every event the join sends. */
async function join(token: string) {
  const seen = new Map<string, unknown[]>();
  const s = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false, auth: { campaignId: EMPTY, characterId: 'wren', token } });
  open.push(s);
  s.onAny((event: string, ...args: unknown[]) => seen.set(event, [...(seen.get(event) ?? []), args[0]]));
  await new Promise<void>((resolve, reject) => { s.on('connect', () => resolve()); s.on('connect_error', reject); });
  await sleep(1000);
  return { s, seen };
}

describe('a player at a new, empty co-GM game', () => {
  it('makes a character with no backstory, no model call and no error', async () => {
    const res = await makeWren();
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    await sleep(1000); // its lore sync and storyboard run after the reply
    expect((await getCharacter(EMPTY, 'wren'))?.name).toBe('Wren');
    expect(stubCalls()).toBe(0);
    expect(errors).not.toHaveBeenCalled();
  });

  it('joins the table and gets what a joining player always gets', async () => {
    const { token } = (await makeWren()).body as { token: string };
    const { seen } = await join(token);
    for (const event of ['players:update', 'chat:history', 'session:state', 'combat:state', 'gm:state']) expect(seen.has(event), event).toBe(true);
    expect(seen.get('gm:state')?.at(-1)).toEqual({ vdmTagged: false, ai: AI_GROUPS_OFF });
    expect(stubCalls()).toBe(0);
    expect(errors).not.toHaveBeenCalled();
  });

  it('opens the first session straight onto the table: the intro lifts, nobody waits on a DM', async () => {
    const { token } = (await makeWren()).body as { token: string };
    const { seen } = await join(token);
    await startSession(EMPTY);
    await sleep(1500);
    expect(seen.get('session:state')?.at(-1)).toBe(true);
    expect(seen.has('session:ready')).toBe(true);
    expect(seen.get('dm:thinking') ?? []).not.toContain(true); // a 'false' (clearing it) is harmless
    expect(stubCalls()).toBe(0);
    expect(errors).not.toHaveBeenCalled();
  });
  it('plays a hand-made storyboard at the first session, with every AI switch off (the storyboard builder, chunk 5b)', async () => {
    const { token } = (await makeWren()).body as { token: string };
    const film = { version: 2, kind: 'character', speaker: 'Wren', assets: [], shots: [] };
    await writeCharacterImage(EMPTY, 'wren', 'storyboard.json', Buffer.from(JSON.stringify({ characterId: 'wren', slides: [], film: { ...film, shots: [{ id: 's1' }] }, generatedAt: 'now' })));
    const { seen } = await join(token);
    await startSession(EMPTY);
    await sleep(1500);
    const queue = seen.get('storyboard:queue')?.at(-1) as { entries: { characterId: string }[] } | undefined;
    expect(queue?.entries.map(e => e.characterId)).toEqual(['wren']);
    expect(seen.has('session:ready')).toBe(false); // the board's end lifts the intro
    expect(stubCalls()).toBe(0);
  });
});
