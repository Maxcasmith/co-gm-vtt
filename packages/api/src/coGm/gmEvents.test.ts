// What the GM's seat can do: speak to the table, tag the VDM in and out, and flip AI switches — and what players see.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, type WorldMeta } from 'shared';
import { aria, bootFixture, idOf, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { appendChatLog, getWorldMeta, readChatLog, updateCharacter, writeWorldMeta } from '@/storage.ts';
import { httpServer } from '@/state.ts';
import { issueToken } from '@/characterAuth.ts';
import { buildChatMessages, isDmSender } from '@/session-processor/index.ts';

type GmState = { vdmTagged: boolean; ai: Record<string, boolean>; aiOff?: string[] };
let url = '';
let original: WorldMeta;
const open: Socket[] = [];
const recaps: { text: string; senderName: string }[] = [];
const playerStates: GmState[] = [];

const dial = (auth: Record<string, unknown>) => new Promise<Socket>((resolve, reject) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true, auth, reconnection: false });
  open.push(s);
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const gmSeat = () => dial({ campaignId: SLUG, gm: true });
const coGm = (ai: Partial<typeof AI_GROUPS_OFF> = {}, vdmTagged = false) =>
  writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, ...ai }, vdmTagged } });
const gmOf = async () => (await getWorldMeta(SLUG))!.gm!;

beforeAll(async () => {
  await bootFixture('gm-events');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
  aria.on('session:recap', (m: { text: string; senderName: string }) => recaps.push(m));
  aria.on('gm:state', (s: GmState) => playerStates.push(s));
});
afterAll(shutdownFixture);
beforeEach(async () => { recaps.length = 0; playerStates.length = 0; await coGm(); });
afterEach(() => { for (const s of open.splice(0)) s.close(); });

describe('gm:say', () => {
  it('reaches the players as the Game Master, and goes in the chat log', async () => {
    const gm = await gmSeat();
    gm.emit('gm:say', { text: '  The door creaks open.  ' });
    await sleep(600);
    expect(recaps).toContainEqual(expect.objectContaining({ text: 'The door creaks open.', senderName: 'Game Master' }));
    expect((await readChatLog(SLUG)).some(m => m.senderName === 'Game Master' && m.text === 'The door creaks open.')).toBe(true);
  });

  it('ignores an empty, blank or non-text line', async () => {
    const gm = await gmSeat();
    for (const text of ['', '   ', 42, null]) gm.emit('gm:say', { text } as never);
    await sleep(600);
    expect(recaps).toEqual([]);
  });

  it('cuts an overlong line to 4000 characters', async () => {
    const gm = await gmSeat();
    gm.emit('gm:say', { text: 'a'.repeat(5000) });
    await sleep(600);
    expect(recaps.at(-1)?.text.length).toBe(4000);
  });

  it('is not something a player socket can do', async () => {
    aria.emit('gm:say' as never, { text: 'I am the GM now' } as never);
    await sleep(600);
    expect(recaps).toEqual([]);
  });

  it('reads to the VDM as narration once it is tagged in', () => {
    expect(isDmSender('Game Master')).toBe(true);
    const msgs = buildChatMessages([
      { text: 'The door creaks open.', senderName: 'Game Master', timestamp: 1 },
      { text: 'I step inside.', senderName: 'Aria', timestamp: 2 },
    ]);
    expect(msgs[0]).toEqual({ role: 'assistant', content: 'The door creaks open.' });
  });
});

describe('gm:tag', () => {
  it('tags the VDM in and tells the whole table', async () => {
    const gm = await gmSeat();
    const gmStates: GmState[] = [];
    gm.on('gm:state', s => gmStates.push(s));
    gm.emit('gm:tag', { vdmTagged: true });
    await sleep(500);
    expect((await gmOf()).vdmTagged).toBe(true);
    expect(playerStates.at(-1)?.vdmTagged).toBe(true);
    expect(gmStates.at(-1)?.vdmTagged).toBe(true);
  });

  it('tags back out to exactly the switches the GM had', async () => {
    await coGm({ narration: true, images: true });
    const before = (await gmOf()).ai;
    const gm = await gmSeat();
    gm.emit('gm:tag', { vdmTagged: true });
    await sleep(400);
    gm.emit('gm:tag', { vdmTagged: false });
    await sleep(400);
    const after = await gmOf();
    expect(after.vdmTagged).toBe(false);
    expect(after.ai).toEqual(before);
  });

  it('hands live play to the VDM, and takes it back', async () => {
    const gm = await gmSeat();
    const stubReplies = () => recaps.filter(r => r.text.startsWith('[stub DM]')).length;
    const sayAndWait = async (text: string) => {
      const before = stubReplies();
      aria.emit('chat:message', { text });
      for (let t = 0; t < 8000 && stubReplies() === before; t += 250) await sleep(250);
      return stubReplies() - before;
    };
    gm.emit('gm:tag', { vdmTagged: true });
    await sleep(400);
    expect(await sayAndWait('Anyone here?')).toBeGreaterThan(0);
    gm.emit('gm:tag', { vdmTagged: false });
    await sleep(400);
    expect(await sayAndWait('Hello?')).toBe(0);
  });

  it('ignores a value that is not true/false', async () => {
    const gm = await gmSeat();
    gm.emit('gm:tag', { vdmTagged: 'yes' } as never);
    await sleep(400);
    expect((await gmOf()).vdmTagged).toBe(false);
  });

  it('is not something a player socket can do', async () => {
    aria.emit('gm:tag' as never, { vdmTagged: true } as never);
    await sleep(400);
    expect((await gmOf()).vdmTagged).toBe(false);
  });
});

describe('gm:ai', () => {
  it('flips one group and tells the table', async () => {
    const gm = await gmSeat();
    gm.emit('gm:ai', { group: 'recaps', on: true });
    await sleep(400);
    const { ai } = await gmOf();
    expect(ai.recaps).toBe(true);
    expect(Object.entries(ai).filter(([g]) => g !== 'recaps').every(([, v]) => v === false)).toBe(true);
    expect(playerStates.at(-1)?.ai.recaps).toBe(true);
  });

  it('ignores an unknown group or a value that is not true/false', async () => {
    const gm = await gmSeat();
    gm.emit('gm:ai', { group: 'everything', on: true } as never);
    gm.emit('gm:ai', { group: 'narration', on: 1 } as never);
    await sleep(400);
    expect(Object.values((await gmOf()).ai).every(v => v === false)).toBe(true);
  });

  it('is not something a player socket can do', async () => {
    aria.emit('gm:ai' as never, { group: 'narration', on: true } as never);
    await sleep(400);
    expect((await gmOf()).ai.narration).toBe(false);
  });
});

describe('gm:ai:area', () => {
  it('switches one area off and on, and tells the table', async () => {
    await coGm({ world: true });
    const gm = await gmSeat();
    gm.emit('gm:ai:area', { area: 'npcs', on: false });
    await sleep(400);
    expect((await gmOf()).aiOff).toEqual(['npcs']);
    expect(playerStates.at(-1)?.aiOff).toEqual(['npcs']);
    gm.emit('gm:ai:area', { area: 'npcs', on: true });
    await sleep(400);
    expect((await gmOf()).aiOff).toEqual([]);
  });

  it('is kept through its section going off and on, and the VDM tagged in and out', async () => {
    await coGm({ world: true });
    const gm = await gmSeat();
    gm.emit('gm:ai:area', { area: 'quests', on: false });
    await sleep(400);
    for (const on of [false, true]) { gm.emit('gm:ai', { group: 'world', on }); await sleep(400); }
    for (const vdmTagged of [true, false]) { gm.emit('gm:tag', { vdmTagged }); await sleep(400); }
    const after = await gmOf();
    expect(after.aiOff).toEqual(['quests']);
    expect(after.ai.world).toBe(true);
  });

  it('ignores an unknown area, a value that is not true/false, and a player', async () => {
    const gm = await gmSeat();
    gm.emit('gm:ai:area', { area: 'everything', on: false } as never);
    gm.emit('gm:ai:area', { area: 'npcs', on: 0 } as never);
    aria.emit('gm:ai:area' as never, { area: 'npcs', on: false } as never);
    await sleep(400);
    expect((await gmOf()).aiOff ?? []).toEqual([]);
  });
});

describe('gm:state on joining', () => {
  it('tells a player who joins a co-GM game who is running it', async () => {
    await coGm({ voices: true }, true);
    const { token, fields } = issueToken({}, 'x');
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, ...fields }));
    const seen: GmState[] = [];
    const bex = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, characterId: idOf('Bex'), token }, reconnection: false });
    open.push(bex);
    bex.on('gm:state', s => seen.push(s));
    await sleep(800);
    expect(seen.at(-1)).toEqual({ vdmTagged: true, ai: { ...AI_GROUPS_OFF, voices: true } });
  });

  it('tells the GM on sitting down', async () => {
    const seen: GmState[] = [];
    const gm = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
    open.push(gm);
    gm.on('gm:state', s => seen.push(s));
    await sleep(800);
    expect(seen.at(-1)).toEqual({ vdmTagged: false, ai: AI_GROUPS_OFF });
  });

  it('gives the GM the whole chat log so far, every track included, and whether a session is running', async () => {
    await appendChatLog(SLUG, { text: 'said while split', senderName: 'Aria', timestamp: 1, splitId: 's1', trackIds: ['red'] });
    const history: { text: string }[][] = [];
    const session: boolean[] = [];
    const gm = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
    open.push(gm);
    gm.on('chat:history', h => history.push(h));
    gm.on('session:state', on => session.push(on));
    await sleep(800);
    expect(history.at(-1)?.some(m => m.text === 'said while split')).toBe(true);
    expect(session.at(-1)).toBe(true);
  });

  it('says nothing to a player in a full-AI game', async () => {
    await writeWorldMeta(SLUG, original);
    const { token, fields } = issueToken({}, 'x');
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, ...fields }));
    const seen: GmState[] = [];
    const bex = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, characterId: idOf('Bex'), token }, reconnection: false });
    open.push(bex);
    bex.on('gm:state', s => seen.push(s));
    await sleep(800);
    expect(seen).toEqual([]);
  });
});
