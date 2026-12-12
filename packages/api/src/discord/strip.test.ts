// The strip pass (docs/CO-GM.md "Discord bot"): the call's transcript cut down to what the session notes need before
// triage reads it. The model picks lines by number and may shorten one in the speaker's own words; it never writes any.
import { describe, expect, it } from 'vitest';
import type { VoiceLine } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { STRIP_BATCH, buildStripPrompt, parseStrip, stripTranscript } from '@/discord/strip.ts';

const LINES: VoiceLine[] = [
  { who: 'Game Master', text: 'The ferryman holds out his hand for the toll.', at: 10 },
  { who: 'Aria', text: 'Has anyone got the snacks? Anyway, I pay him two silver.', at: 20 },
  { who: 'Aria', text: 'ha ha ha', at: 30 },
];

const replying = (reply: (prompt: string) => string): StoryProviderAdapter & { prompts: string[] } => {
  const prompts: string[] = [];
  return {
    prompts,
    complete: async p => { prompts.push(p); return reply(p); },
    stream: async (p, cb) => { prompts.push(p); const r = reply(p); cb?.(r, false); return r; },
    chat: async () => '',
    validateKey: async () => true,
  } as StoryProviderAdapter & { prompts: string[] };
};

describe('the strip prompt', () => {
  it('numbers each line with who said it', () => {
    const prompt = buildStripPrompt(LINES);
    expect(prompt).toContain('1. [Game Master]: The ferryman holds out his hand for the toll.');
    expect(prompt).toContain('3. [Aria]: ha ha ha');
  });
});

describe('reading the reply', () => {
  it('keeps the lines picked, in order, with their speaker and time', () => {
    const kept = parseStrip('[{"n":2,"text":"I pay him two silver."},{"n":1}]', LINES);
    expect(kept).toEqual([LINES[0], { who: 'Aria', text: 'I pay him two silver.', at: 20 }]);
  });

  it("ignores numbers that aren't lines, and text that isn't from the line", () => {
    expect(parseStrip('```json\n[{"n":9},{"n":1,"text":"The ferryman demands gold."}]\n```', LINES)).toEqual([LINES[0]]);
  });

  it('gives null on a reply that is not a list, so the caller keeps everything', () => {
    expect(parseStrip('sure! here you go', LINES)).toBeNull();
  });
});

describe('stripping a transcript', () => {
  it('runs a batch at a time and joins them', async () => {
    const many = Array.from({ length: STRIP_BATCH + 1 }, (_, i) => ({ who: 'Aria', text: `line ${i}`, at: i }));
    const provider = replying(() => '[{"n":1}]');
    const kept = await stripTranscript('c1', many, provider);
    expect(provider.prompts).toHaveLength(2);
    expect(kept.map(l => l.text)).toEqual(['line 0', `line ${STRIP_BATCH}`]);
  });

  it('keeps a batch whole when the model fails or answers badly', async () => {
    expect(await stripTranscript('c1', LINES, replying(() => 'no'))).toEqual(LINES);
    const failing = replying(() => { throw new Error('down'); });
    expect(await stripTranscript('c1', LINES, failing)).toEqual(LINES);
  });
});
