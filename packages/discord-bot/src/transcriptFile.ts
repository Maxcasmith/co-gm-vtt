import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { VoiceLine } from 'shared';

// A session's lines, one JSON line each, in recordings/<game>/<session>.jsonl on this machine: written as they're
// heard, so a crash or a failed upload loses nothing. Kept after the upload; the owner deletes them when they like.

export function transcriptFile(root: string, gameId: string, sessionId: string) {
  const file = path.join(root, gameId, `${sessionId}.jsonl`);
  return {
    path: file,
    async append(line: VoiceLine): Promise<void> {
      await mkdir(path.dirname(file), { recursive: true });
      await appendFile(file, `${JSON.stringify(line)}\n`);
    },
    /** Every line, by when it was said: clips finish transcribing out of order. */
    async read(): Promise<VoiceLine[]> {
      const raw = await readFile(file, 'utf8').catch(() => '');
      return raw.split('\n').filter(Boolean).map(l => JSON.parse(l) as VoiceLine).sort((a, b) => a.at - b.at);
    },
  };
}
