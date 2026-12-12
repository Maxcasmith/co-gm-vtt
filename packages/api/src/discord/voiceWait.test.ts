// Session-end triage waits for the Discord call's transcript when the bot recorded the session (docs/CO-GM.md "Discord
// bot"), silently: nobody at the table sees it wait. 30 minutes without one and triage runs on the chat alone.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VOICE_WAIT_MS, clearVoiceWaits, deliverTranscript, markRecording, waitForVoice } from '@/discord/voiceWait.ts';

const LINES = [{ who: 'Aria', text: 'I open the door.', at: 1 }];

afterEach(() => { clearVoiceWaits(); vi.useRealTimers(); });

describe('waiting for the voice transcript', () => {
  it("doesn't wait when the bot didn't record the session", async () => {
    await expect(waitForVoice('c1')).resolves.toBeNull();
  });

  it('waits for the transcript of the session the bot recorded', async () => {
    markRecording('c1', 's-1');
    const waiting = waitForVoice('c1');
    expect(deliverTranscript('c1', 's-2', LINES)).toBe(false); // another session's: not this wait's
    expect(deliverTranscript('c1', 's-1', LINES)).toBe(true);
    await expect(waiting).resolves.toEqual(LINES);
  });

  it('gives up after 30 minutes, and a transcript after that is refused', async () => {
    vi.useFakeTimers();
    markRecording('c1', 's-1');
    const waiting = waitForVoice('c1');
    vi.advanceTimersByTime(VOICE_WAIT_MS);
    await expect(waiting).resolves.toBeNull();
    expect(deliverTranscript('c1', 's-1', LINES)).toBe(false);
  });

  it('forgets the recording once the session is waited on', async () => {
    markRecording('c1', 's-1');
    const first = waitForVoice('c1');
    deliverTranscript('c1', 's-1', LINES);
    await first;
    await expect(waitForVoice('c1')).resolves.toBeNull();
  });
});
