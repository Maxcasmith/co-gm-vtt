// Each session's lines go to a file on this machine as they're heard, so a crash or a failed upload loses nothing.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { transcriptFile } from './transcriptFile.ts';

let dir = '';
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

describe('the transcript file', () => {
  it('appends lines and reads them back in the order said', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'bot-'));
    const file = transcriptFile(dir, 'my game', 's-1');
    expect(file.path).toBe(path.join(dir, 'my game', 's-1.jsonl'));
    await file.append({ who: 'Aria', text: 'second', at: 2 });
    await file.append({ who: 'Game Master', text: 'first', at: 1 });
    expect(await file.read()).toEqual([{ who: 'Game Master', text: 'first', at: 1 }, { who: 'Aria', text: 'second', at: 2 }]);
  });

  it('reads an unwritten session as no lines', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'bot-'));
    expect(await transcriptFile(dir, 'g', 's-0').read()).toEqual([]);
  });
});
