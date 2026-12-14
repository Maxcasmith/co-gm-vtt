// A recorded session's files (docs/CO-GM.md "Discord bot"): the bot's parts as it sends them, its END OF SCRIPT mark,
// and the aggregated lines, kept on disk so a restart between the session's end and its triage loses nothing.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteCampaign, writeWorldMeta } from '@/storage.ts';
import {
  SESSION_ID, endOf, isRecorded, listSessions, markEnded, markStarted, missingParts, readAggregated, readLines, removeSession,
  saveAggregated, savePart,
} from '@/discord/voiceStore.ts';

const SLUG = '__test-voice-store__';

beforeEach(async () => {
  await deleteCampaign(SLUG).catch(() => {});
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' });
});
afterAll(async () => { await deleteCampaign(SLUG).catch(() => {}); });

describe('a recorded session on disk', () => {
  it('knows a session was recorded once the bot starts it', async () => {
    expect(await isRecorded(SLUG, 's-1')).toBe(false);
    await markStarted(SLUG, 's-1');
    expect(await isRecorded(SLUG, 's-1')).toBe(true);
  });

  it('reads every part back by when each line was said', async () => {
    await savePart(SLUG, 's-1', 2, [{ who: 'Aria', text: 'third', at: 30 }]);
    await savePart(SLUG, 's-1', 1, [{ who: 'Aria', text: 'second', at: 20 }, { who: 'Game Master', text: 'first', at: 10 }]);
    expect((await readLines(SLUG, 's-1')).map(l => l.text)).toEqual(['first', 'second', 'third']);
  });

  it('writes a part sent twice over itself', async () => {
    await savePart(SLUG, 's-1', 1, [{ who: 'Aria', text: 'hi', at: 1 }]);
    await savePart(SLUG, 's-1', 1, [{ who: 'Aria', text: 'hi', at: 1 }]);
    expect(await readLines(SLUG, 's-1')).toHaveLength(1);
  });

  it('says which parts the END mark counts that never came', async () => {
    await savePart(SLUG, 's-1', 1, []);
    await savePart(SLUG, 's-1', 3, []);
    expect(await missingParts(SLUG, 's-1', 4)).toEqual([2, 4]);
    await markEnded(SLUG, 's-1', 4);
    expect((await endOf(SLUG, 's-1'))?.parts).toBe(4);
  });

  it('lists each session and how far it got, and removes one whole', async () => {
    await markStarted(SLUG, 's-1');
    await savePart(SLUG, 's-1', 1, []);
    await markEnded(SLUG, 's-1', 1);
    await saveAggregated(SLUG, 's-1', [{ text: 'hi', senderName: 'Aria', timestamp: 1 }]);
    await markStarted(SLUG, 's-2');
    expect((await listSessions(SLUG)).sort((a, b) => a.sessionId.localeCompare(b.sessionId))).toEqual([
      { sessionId: 's-1', parts: 1, ended: true, aggregated: true },
      { sessionId: 's-2', parts: 0, ended: false, aggregated: false },
    ]);
    await removeSession(SLUG, 's-1');
    expect(await readAggregated(SLUG, 's-1')).toBeNull();
    expect((await listSessions(SLUG)).map(s => s.sessionId)).toEqual(['s-2']);
  });

  it('takes only a session id that is safe in a path', () => {
    expect(SESSION_ID.test('3f2a9c1e-7b1d-4c5e-9f00-1234567890ab')).toBe(true);
    for (const bad of ['..', '../x', 'a/b', 'a\\b', '']) expect(SESSION_ID.test(bad)).toBe(false);
  });
});
