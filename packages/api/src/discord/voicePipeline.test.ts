// A recorded session after its end (docs/CO-GM.md "Discord bot"): its triage waits for the bot's END OF SCRIPT mark,
// which runs aggregate, triage and cleanup in a row outside development. In development nothing runs by itself: each
// step is run by hand. Without an END mark, triage runs 30 minutes after the end on whatever parts came.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { campaignDir, deleteCampaign, writeCampaignFile, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { getTextStore } from '@/storage/index.ts';
import { character } from '@/spells/fixture.ts';
import { END_WAIT_MS, clearVoiceFallbacks, holdForVoice, onEndMark } from '@/discord/voicePipeline.ts';
import { isRecorded, markEnded, markStarted, savePart } from '@/discord/voiceStore.ts';

const SLUG = '__test-voice-pipeline__';
const env = process.env.NODE_ENV;
const archived = async () => {
  const dir = `${campaignDir(SLUG)}/sessions`;
  const files = await getTextStore().list(dir);
  return (await Promise.all(files.map(f => getTextStore().get(`${dir}/${f}`)))).join('\n');
};

beforeEach(async () => {
  await deleteCampaign(SLUG).catch(() => {});
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign' });
  await writeCharacter(SLUG, 'fixture-aria', character('Aria') as never);
  await writeCampaignFile(SLUG, 'chat.json', JSON.stringify([{ text: 'Welcome back.', senderName: 'System', timestamp: 1 }]));
  await markStarted(SLUG, 's-1');
  await savePart(SLUG, 's-1', 1, [{ who: 'Aria', text: 'I knock on the toll-house door.', at: 2 }]);
});
afterEach(() => { process.env.NODE_ENV = env; clearVoiceFallbacks(); vi.useRealTimers(); });
afterAll(async () => { await deleteCampaign(SLUG).catch(() => {}); });

describe('a recorded session after its end', () => {
  it("doesn't hold a session the bot didn't record", async () => {
    expect(await holdForVoice(SLUG, 's-other')).toBe(false);
  });

  it('runs aggregate, triage and cleanup on the END mark outside development', async () => {
    process.env.NODE_ENV = 'production';
    expect(await holdForVoice(SLUG, 's-1')).toBe(true);
    await markEnded(SLUG, 's-1', 1);
    await onEndMark(SLUG, 's-1');
    expect(await archived()).toContain('I knock on the toll-house door.');
    expect(await isRecorded(SLUG, 's-1')).toBe(false);
  });

  it('runs nothing by itself in development, and keeps the files', async () => {
    process.env.NODE_ENV = 'development';
    expect(await holdForVoice(SLUG, 's-1')).toBe(true);
    await markEnded(SLUG, 's-1', 1);
    await onEndMark(SLUG, 's-1');
    expect(await archived()).toBe('');
    expect(await isRecorded(SLUG, 's-1')).toBe(true);
  });

  it('runs on whatever parts came when no END mark arrives in time', async () => {
    process.env.NODE_ENV = 'production';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await holdForVoice(SLUG, 's-1');
    vi.advanceTimersByTime(END_WAIT_MS);
    vi.useRealTimers();
    await vi.waitFor(async () => expect(await isRecorded(SLUG, 's-1')).toBe(false), { timeout: 10_000 });
    expect(await archived()).toContain('I knock on the toll-house door.');
  });
});
