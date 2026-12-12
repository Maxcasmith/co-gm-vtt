import type { VoiceLine } from 'shared';

// Session-end triage waits on the Discord call's transcript (docs/CO-GM.md "Discord bot"). The bot says when it starts
// recording a session; endSession then waits for that session's transcript, or VOICE_WAIT_MS, before triage reads the log.
// shortcut: kept in memory, so an API restart mid-wait loses it (triage then never runs for that session's chat until the
// next session ends, which archives both logs together); persist it if restarts mid-wait show up (Laterbase).

export const VOICE_WAIT_MS = 30 * 60 * 1000;

const recording = new Map<string, string>();
const waits = new Map<string, { sessionId: string; done: (lines: VoiceLine[] | null) => void }>();

/** The bot is recording `sessionId` of game `cid`. */
export function markRecording(cid: string, sessionId: string): void {
  recording.set(cid, sessionId);
}

/** The recorded session's transcript, once the bot hands it in; null when the bot didn't record it or never came back. */
export function waitForVoice(cid: string): Promise<VoiceLine[] | null> {
  const sessionId = recording.get(cid);
  recording.delete(cid);
  if (!sessionId) return Promise.resolve(null);
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(null), VOICE_WAIT_MS);
    const finish = (lines: VoiceLine[] | null) => {
      clearTimeout(timer);
      if (waits.get(cid)?.done === finish) waits.delete(cid);
      resolve(lines);
    };
    waits.set(cid, { sessionId, done: finish });
  });
}

/** Hands `sessionId`'s transcript to the triage waiting on it. False when nothing waits for it. */
export function deliverTranscript(cid: string, sessionId: string, lines: VoiceLine[]): boolean {
  const wait = waits.get(cid);
  if (wait?.sessionId !== sessionId) return false;
  wait.done(lines);
  return true;
}

/** Tests: forget every recording and wait. */
export function clearVoiceWaits(): void {
  recording.clear();
  for (const wait of [...waits.values()]) wait.done(null);
}
