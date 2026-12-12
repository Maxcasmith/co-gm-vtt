// At session end the bot hands the transcript in, trying again while the game is unreachable. A refusal (the game
// stopped waiting) isn't retried; the file stays on this machine either way.
import { describe, expect, it } from 'vitest';
import { uploadTranscript } from './upload.ts';

const LINES = [{ who: 'Aria', text: 'hi', at: 1 }];
const noWait = async () => {};

describe('handing in the transcript', () => {
  it('tries again until the game answers', async () => {
    let n = 0;
    const api = { transcript: async () => { if (++n < 3) throw new TypeError('fetch failed'); return { ok: true as const }; } };
    await expect(uploadTranscript(api, 's-1', LINES, { tries: 5, wait: noWait })).resolves.toBe('sent');
    expect(n).toBe(3);
  });

  it('gives up after the last try', async () => {
    const api = { transcript: async () => { throw new TypeError('fetch failed'); } };
    await expect(uploadTranscript(api, 's-1', LINES, { tries: 2, wait: noWait })).resolves.toBe('failed');
  });

  it("doesn't retry what the game refused", async () => {
    let n = 0;
    const api = { transcript: async () => { n++; throw new Error('No session is waiting for this transcript'); } };
    await expect(uploadTranscript(api, 's-1', LINES, { tries: 5, wait: noWait })).resolves.toBe('refused');
    expect(n).toBe(1);
  });
});
