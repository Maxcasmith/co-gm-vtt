import type { VoiceLine } from 'shared';
import type { GameApi } from './api.ts';

// At session end the transcript goes to the game, where triage is waiting for it (api discord/voiceWait.ts, 30 minutes).
// An unreachable game is tried again; a refusal (nothing waits for it any more) is not. The local file stays either way.

export type UploadResult = 'sent' | 'refused' | 'failed';

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export async function uploadTranscript(
  api: Pick<GameApi, 'transcript'>, sessionId: string, lines: VoiceLine[],
  { tries = 8, wait = (n: number) => pause(Math.min(60_000, 2_000 * 2 ** n)) }: { tries?: number; wait?: (attempt: number) => Promise<void> } = {},
): Promise<UploadResult> {
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      await api.transcript(sessionId, lines);
      return 'sent';
    } catch (err) {
      // fetch throws a TypeError when it can't reach the game; the game's own refusals come back as plain Errors.
      if (!(err instanceof TypeError)) return 'refused';
      if (attempt < tries - 1) await wait(attempt);
    }
  }
  return 'failed';
}
