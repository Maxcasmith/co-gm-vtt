import { appendFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { VoiceLine } from 'shared';

// A session's lines, one JSON line each, in recordings/<game>/<session>.jsonl on this machine: written as they're
// heard, a backup while the parts are on their way to the game. Removed once the game accepts END OF SCRIPT (record.ts);
// kept when it doesn't, so nothing said is lost.

export function transcriptFile(root: string, gameId: string, sessionId: string) {
  const file = path.join(root, gameId, `${sessionId}.jsonl`);
  return {
    path: file,
    async append(line: VoiceLine): Promise<void> {
      await mkdir(path.dirname(file), { recursive: true });
      await appendFile(file, `${JSON.stringify(line)}\n`);
    },
    async remove(): Promise<void> {
      await rm(file, { force: true });
    },
  };
}
