// A session's recording: words go to the game in a part every 10 minutes there are any, and END OF SCRIPT goes last,
// after the words someone was still saying when the session ended. A failed start leaves the call. Discord, the Opus
// decoder and whisper are stand-ins.
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from 'discord.js';
import type { VoiceLine } from 'shared';
import type { GameApi } from './api.ts';
import type { Config } from './config.ts';
import { PART_MS, startRecording } from './record.ts';

const voice = vi.hoisted(() => ({ connection: null as unknown, ready: async () => {} }));

vi.mock('@discordjs/voice', () => ({
  EndBehaviorType: { AfterSilence: 1 },
  VoiceConnectionStatus: { Ready: 'ready' },
  joinVoiceChannel: () => voice.connection,
  entersState: () => voice.ready(),
}));
vi.mock('prism-media', () => ({ default: { opus: { Decoder: PassThrough } } }));
vi.mock('./audio.ts', () => ({ toWhisperPcm: (b: Buffer) => b, worthHearing: () => true, transcribe: async () => 'the words' }));

function fakeConnection() {
  const subscriptions = new Map<string, PassThrough>();
  return {
    destroy: vi.fn(),
    receiver: {
      speaking: new EventEmitter(),
      subscriptions,
      subscribe: (id: string) => {
        const s = new PassThrough();
        subscriptions.set(id, s);
        s.once('close', () => subscriptions.delete(id));
        return s;
      },
    },
  };
}

const client = { channels: { fetch: async () => ({ id: 'c', name: 'Table', isVoiceBased: () => true, guild: { id: 'g', voiceAdapterCreator: {} }, send: async () => {} }) } } as unknown as Client;
const cfg = { gameId: 'game', whisperCli: 'w', whisperModel: 'm' } as Config;

interface Sent { parts: [number, VoiceLine[]][]; end: number[] }
function fakeApi({ partsIn = 0, startVoice, endVoice }: { partsIn?: number; startVoice?: () => Promise<unknown>; endVoice?: () => Promise<unknown> } = {}) {
  const sent: Sent = { parts: [], end: [] };
  const api = {
    mapping: async () => ({ channelId: 'c', speakers: { u1: 'h1' } }),
    roster: async () => [{ id: 'h1', name: 'Aria' }],
    startVoice: startVoice ?? (async () => ({ ok: true, parts: partsIn })),
    sendPart: async (_s: string, n: number, lines: VoiceLine[]) => { sent.parts.push([n, lines]); return { ok: true }; },
    endVoice: endVoice ?? (async (_s: string, parts: number) => { sent.end.push(parts); return { ok: true }; }),
  } as unknown as GameApi;
  return { api, sent };
}

/** u1 says something and stops: the clip closes and is transcribed. */
async function say(conn: ReturnType<typeof fakeConnection>, sent: () => number) {
  const before = sent();
  conn.receiver.speaking.emit('start', 'u1');
  const s = conn.receiver.subscriptions.get('u1')!;
  s.write(Buffer.alloc(8));
  s.push(null);
  await vi.waitFor(() => expect(sent()).toBe(before + 1));
}

let dir = '';
let conn: ReturnType<typeof fakeConnection>;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'bot-'));
  conn = fakeConnection();
  voice.connection = conn;
  voice.ready = async () => {};
});
afterEach(async () => { vi.useRealTimers(); await rm(dir, { recursive: true, force: true }); });

describe('starting a recording', () => {
  it('leaves the call when the connection never gets ready', async () => {
    voice.ready = async () => { throw new Error('timed out'); };
    await expect(startRecording(client, cfg, fakeApi().api, dir, 's-1')).rejects.toThrow('timed out');
    expect(conn.destroy).toHaveBeenCalled();
  });

  it('leaves the call when the game refuses the recording', async () => {
    const { api } = fakeApi({ startVoice: async () => { throw new Error('That session is not running'); } });
    await expect(startRecording(client, cfg, api, dir, 's-1')).rejects.toThrow('not running');
    expect(conn.destroy).toHaveBeenCalled();
  });
});

describe('sending parts', () => {
  it('sends a part every 10 minutes there are words, and nothing when there are none', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { api, sent } = fakeApi();
    const rec = await startRecording(client, cfg, api, dir, 's-1');
    const heard = () => sent.parts.length;
    vi.advanceTimersByTime(PART_MS);
    expect(sent.parts).toEqual([]); // nothing said yet
    await say(conn, () => (existsSync(path.join(dir, 'game', 's-1.jsonl')) ? 1 : 0));
    vi.advanceTimersByTime(PART_MS);
    await vi.waitFor(() => expect(heard()).toBe(1));
    expect(sent.parts[0]).toEqual([1, [{ who: 'Aria', text: 'the words', at: expect.any(Number) }]]);
    vi.advanceTimersByTime(PART_MS);
    expect(heard()).toBe(1); // nothing new since
    await rec!.stop();
    expect(sent.end).toEqual([1]);
  });

  it('carries on numbering after the parts already in, for a bot restarted mid-session', async () => {
    const { api, sent } = fakeApi({ partsIn: 3 });
    const rec = await startRecording(client, cfg, api, dir, 's-1');
    await say(conn, () => (existsSync(path.join(dir, 'game', 's-1.jsonl')) ? 1 : 0));
    await rec!.stop();
    expect(sent.parts.map(([n]) => n)).toEqual([4]);
    expect(sent.end).toEqual([4]);
  });
});

describe('ending a recording', () => {
  it('sends what someone was still saying, then END OF SCRIPT last', async () => {
    const order: string[] = [];
    const { api, sent } = fakeApi({ endVoice: async () => { order.push('END'); return { ok: true }; } });
    const sendPart = api.sendPart;
    (api as { sendPart: GameApi['sendPart'] }).sendPart = async (s, n, lines) => { order.push(`part ${n}`); return sendPart(s, n, lines); };
    const rec = await startRecording(client, cfg, api, dir, 's-1');
    conn.receiver.speaking.emit('start', 'u1');
    conn.receiver.subscriptions.get('u1')!.write(Buffer.alloc(8));
    await rec!.stop();
    expect(sent.parts[0]?.[1].map(l => l.text)).toEqual(['the words']);
    expect(order).toEqual(['part 1', 'END']);
    expect(conn.destroy).toHaveBeenCalled();
  });

  it("doesn't start a clip once stopping, and sends END with no parts when nothing was said", async () => {
    const { api, sent } = fakeApi();
    const rec = await startRecording(client, cfg, api, dir, 's-1');
    const stopped = rec!.stop();
    conn.receiver.speaking.emit('start', 'u1');
    expect(conn.receiver.subscriptions.size).toBe(0);
    expect(await stopped).toBe('sent');
    expect(sent.parts).toEqual([]);
    expect(sent.end).toEqual([0]);
  });

  it('removes the local file once the game takes END, and keeps it when the game refuses', async () => {
    const file = path.join(dir, 'game', 's-1.jsonl');
    const taken = fakeApi();
    const rec = await startRecording(client, cfg, taken.api, dir, 's-1');
    await say(conn, () => taken.sent.parts.length + (existsSync(file) ? 1 : 0));
    await rec!.stop();
    expect(existsSync(file)).toBe(false);

    conn = fakeConnection();
    voice.connection = conn;
    const refused = fakeApi({ endVoice: async () => { throw new Error('Parts not in yet: 1'); } });
    const again = await startRecording(client, cfg, refused.api, dir, 's-1');
    await say(conn, () => (existsSync(file) ? 1 : 0));
    expect(await again!.stop()).toBe('refused');
    expect(existsSync(file)).toBe(true);
  });
});
