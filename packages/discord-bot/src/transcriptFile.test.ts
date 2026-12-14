// Each session's lines go to a file on this machine as they're heard, a backup until the game accepts END OF SCRIPT.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { transcriptFile } from './transcriptFile.ts';

let dir = '';
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

describe('the transcript file', () => {
  it('appends a line at a time under the game and session', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'bot-'));
    const file = transcriptFile(dir, 'my game', 's-1');
    expect(file.path).toBe(path.join(dir, 'my game', 's-1.jsonl'));
    await file.append({ who: 'Aria', text: 'second', at: 2 });
    await file.append({ who: 'Game Master', text: 'first', at: 1 });
    expect((await readFile(file.path, 'utf8')).trim().split('\n').map(l => JSON.parse(l).text)).toEqual(['second', 'first']);
  });

  it('removes itself, and removing one never written is fine', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'bot-'));
    const file = transcriptFile(dir, 'g', 's-1');
    await file.remove();
    await file.append({ who: 'Aria', text: 'hi', at: 1 });
    await file.remove();
    await expect(readFile(file.path, 'utf8')).rejects.toThrow();
  });
});
