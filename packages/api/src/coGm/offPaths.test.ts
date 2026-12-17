// A co-GM game with AI switched off still plays: chat, fights, session start and end all run on the engine alone,
// nothing reaches a model, and nothing logs an "AI is off" error. Reuses the spell suite's server + socket fixture.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_GROUPS_OFF, type AiArea, type AiGroup, type WorldMeta } from 'shared';
import { aria, bootFixture, idOf, chats, creatureHit, fight, shutdownFixture, sleep, swingAt, swings, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { withUsageTags } from '@/usage.ts';
import { endSession } from '@/session.ts';
import { tickWorldForRest } from '@/socketHandlers/rest.ts';
import { startSession } from '@/sessionStart.ts';
import { activeSessions, unregisterFight } from '@/state.ts';

const LOG = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../storage/logs', `${new Date().toISOString().slice(0, 10)}.log`);
const aiOffLogged = () => { try { return readFileSync(LOG(), 'utf-8').split('AI is off').length - 1; } catch { return 0; } };

let original: WorldMeta;
const setMode = async (meta: Partial<WorldMeta>) => {
  const { mode: _m, gm: _g, ...rest } = original;
  await writeWorldMeta(SLUG, { ...rest, ...meta });
};
const coGm = (ai: Partial<Record<AiGroup, boolean>> = {}, vdmTagged = false, aiOff: AiArea[] = []) =>
  setMode({ mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, ...ai }, aiOff, vdmTagged } });

const thinking: boolean[] = [];
/** DM replies reach the table as `session:recap` (the speech view), not as chat lines. */
const recaps: string[] = [];
let stubCalls: () => number;
let loggedBefore = 0;

beforeAll(async () => {
  await bootFixture('cogm-off');
  original = (await getWorldMeta(SLUG)) ?? { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' };
  aria.on('dm:thinking', (on: boolean) => thinking.push(on));
  aria.on('session:recap', ({ text }: { text: string }) => recaps.push(text));
});
afterAll(shutdownFixture);

beforeEach(() => {
  const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete'), vi.spyOn(stubAdapter, 'stream')];
  stubCalls = () => spies.reduce((n, s) => n + s.mock.calls.length, 0);
  chats.length = 0; thinking.length = 0; swings.length = 0; recaps.length = 0;
  loggedBefore = aiOffLogged();
  activeSessions.set(SLUG, 'fixture-session');
});
afterEach(() => vi.restoreAllMocks());

const dmReplies = () => recaps.filter(t => t.startsWith('[stub DM]'));
/** Says a line, then waits out the DM's 2s batch window and its turn: up to 8s for a reply, or the full 8s for none. */
const say = async (text: string) => {
  aria.emit('chat:message', { text });
  for (let t = 0; t < 8000 && !dmReplies().length; t += 250) await sleep(250);
};

describe('co-GM, every switch off', () => {
  beforeEach(() => coGm());

  it('posts a player line with no DM turn', async () => {
    await say('I look around the room.');
    expect(chats).toContain('I look around the room.');
    expect(dmReplies()).toEqual([]);
    expect(thinking).not.toContain(true);
    expect(stubCalls()).toBe(0);
    expect(aiOffLogged()).toBe(loggedBefore);
  });

  it('resolves a weapon attack on the engine, unnarrated', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    try {
      await swingAt('z1');
      expect(swings.length).toBeGreaterThan(0);
      expect(stubCalls()).toBe(0);
      expect(aiOffLogged()).toBe(loggedBefore);
    } finally { unregisterFight(SLUG, f.enc); }
  });

  it('resolves a creature attack on the engine, unnarrated', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    try {
      // In play a monster's turn runs inside the socket handler that ended the last turn — tagged with its game.
      await withUsageTags({ campaign: SLUG }, () => creatureHit(f, 'z1'));
      expect(swings.length).toBeGreaterThan(0);
      expect(stubCalls()).toBe(0);
      expect(aiOffLogged()).toBe(loggedBefore);
    } finally { unregisterFight(SLUG, f.enc); }
  });

  it('starts a session with no recap and leaves nobody waiting on the DM', async () => {
    activeSessions.delete(SLUG);
    await startSession(SLUG);
    await sleep(2500);
    expect(activeSessions.has(SLUG)).toBe(true);
    expect(recaps.some(t => t.startsWith('[stub'))).toBe(false);
    expect(thinking.at(-1) ?? false).toBe(false);
    expect(stubCalls()).toBe(0);
    expect(aiOffLogged()).toBe(loggedBefore);
  });

  it('ends a session without triage', async () => {
    endSession(SLUG);
    await sleep(2500);
    expect(activeSessions.has(SLUG)).toBe(false);
    expect(chats.some(t => t.startsWith('Session ended'))).toBe(true);
    expect(stubCalls()).toBe(0);
    expect(aiOffLogged()).toBe(loggedBefore);
  });

  it('rolls a skill check with no DM turn after it', async () => {
    const results: unknown[] = [];
    aria.on('roll:result', r => results.push(r));
    aria.emit('roll:check', { campaignId: SLUG, characterId: idOf('Aria'), stat: 'wis', skill: 'Perception' });
    await sleep(4000);
    aria.off('roll:result');
    expect(results.length).toBe(1);
    expect(dmReplies()).toEqual([]);
    expect(stubCalls()).toBe(0);
    expect(aiOffLogged()).toBe(loggedBefore);
  });

  it('rolls a saving throw with no DM turn after it', async () => {
    const results: unknown[] = [];
    aria.on('roll:result', r => results.push(r));
    aria.emit('roll:save', { campaignId: SLUG, characterId: idOf('Aria'), stat: 'dex' });
    await sleep(4000);
    aria.off('roll:result');
    expect(results.length).toBe(1);
    expect(dmReplies()).toEqual([]);
    expect(stubCalls()).toBe(0);
    expect(aiOffLogged()).toBe(loggedBefore);
  });

  it('advances the world clock on a rest without the world model', async () => {
    const said = await withUsageTags({ campaign: SLUG }, () => tickWorldForRest(SLUG, 8));
    expect(said).toBeUndefined();
    expect(stubCalls()).toBe(0);
    expect(aiOffLogged()).toBe(loggedBefore);
  });

  it('answers the Continue button with nothing', async () => {
    aria.emit('chat:continue');
    await sleep(4000);
    expect(dmReplies()).toEqual([]);
    expect(stubCalls()).toBe(0);
  });
});

describe('co-GM, switches on', () => {
  it('replies when Narration is on', async () => {
    await coGm({ narration: true });
    await say('I wave at the barkeep.');
    expect(dmReplies().length).toBeGreaterThan(0);
  });

  it('replies when the VDM is tagged in, even with every switch off', async () => {
    await coGm({}, true);
    await say('I check the door.');
    expect(dmReplies().length).toBeGreaterThan(0);
  });

  it('stops replying once the VDM tags back out', async () => {
    await coGm({}, true);
    await coGm({}, false);
    await say('I sit down.');
    expect(dmReplies()).toEqual([]);
  });
});

describe('co-GM, one area off in a section that is on', () => {
  it('opens no DM turn with Answering Players off', async () => {
    await coGm({ narration: true }, false, ['answering']);
    await say('I look around the room.');
    expect(dmReplies()).toEqual([]);
    expect(thinking).not.toContain(true);
    expect(stubCalls()).toBe(0);
  });

  it.each([[['blows'], false], [['bossMoments', 'aftermath'], true]] as const)('tells a blow only with Blows and Spells on (off: %j)', async (aiOff, told) => {
    await coGm({ combatNarration: true }, false, [...aiOff]);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    try {
      await withUsageTags({ campaign: SLUG }, () => creatureHit(f, 'z1'));
      expect(swings.length).toBeGreaterThan(0);
      expect(stubCalls() > 0).toBe(told);
    } finally { unregisterFight(SLUG, f.enc); }
  });
});

describe('full-AI game (regression)', () => {
  it('still gets a DM reply', async () => {
    await setMode({});
    await say('Hello there.');
    expect(dmReplies().length).toBeGreaterThan(0);
  });
});
