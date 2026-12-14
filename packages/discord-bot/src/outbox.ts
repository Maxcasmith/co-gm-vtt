// Everything the bot sends the game during a recording goes through one queue, in order: each part, then END OF SCRIPT
// last, so END never overtakes a part (api discord/routes.ts refuses an END with parts missing). An unreachable game is
// tried again; a refusal is logged and not. The local transcript file stays until END is accepted (record.ts).

export type SendResult = 'sent' | 'refused' | 'failed';

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export interface OutboxOptions {
  tries?: number;
  wait?: (attempt: number) => Promise<void>;
}

export function outbox({ tries = 8, wait = n => pause(Math.min(60_000, 2_000 * 2 ** n)) }: OutboxOptions = {}) {
  let tail: Promise<unknown> = Promise.resolve();

  async function attempt(label: string, job: () => Promise<unknown>): Promise<SendResult> {
    for (let n = 0; n < tries; n++) {
      try {
        await job();
        return 'sent';
      } catch (err) {
        // fetch throws a TypeError when it can't reach the game; the game's own refusals come back as plain Errors.
        if (!(err instanceof TypeError)) { console.warn(`[bot] The game refused ${label}: ${(err as Error).message}`); return 'refused'; }
        if (n < tries - 1) await wait(n);
      }
    }
    console.warn(`[bot] Could not reach the game to send ${label}.`);
    return 'failed';
  }

  return {
    /** Queues `job` after everything sent before it; resolves with how it went. */
    send(label: string, job: () => Promise<unknown>): Promise<SendResult> {
      const result = tail.then(() => attempt(label, job));
      tail = result;
      return result;
    },
  };
}
