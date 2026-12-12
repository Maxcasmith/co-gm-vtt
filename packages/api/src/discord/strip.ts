import type { VoiceLine } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { planningStream } from '../planningProgress.ts';
import { logError } from '../logger.ts';

// The strip pass (docs/CO-GM.md "Discord bot"): a Discord call's transcript cut down to what the session notes need,
// before triage reads it. The model only picks lines by number, and may shorten one to the part that matters in the
// speaker's own words — it never writes any. A batch it fails on is kept whole: triage reads more, loses nothing.

/** Lines per call: a few thousand tokens in, short JSON out. */
export const STRIP_BATCH = 300;

export function buildStripPrompt(lines: VoiceLine[]): string {
  const numbered = lines.map((l, i) => `${i + 1}. [${l.who}]: ${l.text}`).join('\n');
  return `You are tidying the transcript of a tabletop roleplaying session recorded on a voice call, before a note-taker reads it. Each line is numbered and says who spoke: a player speaking as their hero, or the Game Master.

Keep every line the game's notes need: what the characters say and do in the story, what the Game Master describes or rules, names of people, places and things, decisions, plans, promises, deals, discoveries, rewards, and rules calls.
Drop the rest: talk about life outside the game, banter and jokes that change nothing in the game, food and drinks at the real table, scheduling, technical trouble, false starts and repeated words.
Judge a line only by whether the game's notes need it, never by its tone or its topic. Something a hero says in character that the story keeps, stays.
When a line mixes both, keep only the part that matters, in the speaker's own words. Never add or reword anything.

Transcript:
${numbered}

Return ONLY a JSON array, in order: [{"n": <line number>, "text": "<the words kept>"}]. Leave "text" out to keep a line whole.`;
}

const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/** The lines the reply keeps; null when it isn't a list, so the caller keeps the batch whole. */
export function parseStrip(raw: string, lines: VoiceLine[]): VoiceLine[] | null {
  let picks: unknown;
  try {
    picks = JSON.parse(raw.replace(/^\s*```(?:json)?\s*/, '').replace(/\s*```\s*$/, ''));
  } catch { return null; }
  if (!Array.isArray(picks)) return null;
  const kept = new Map<number, VoiceLine>();
  for (const p of picks as Array<{ n?: unknown; text?: unknown }>) {
    const line = typeof p?.n === 'number' ? lines[p.n - 1] : undefined;
    if (!line || kept.has(p.n as number)) continue;
    // A shortened line must be the speaker's own words: any word not in the line and it stays whole.
    const said = new Set(wordsOf(line.text));
    const cut = typeof p.text === 'string' && p.text.trim() && wordsOf(p.text).every(w => said.has(w)) ? p.text.trim() : line.text;
    kept.set(p.n as number, { ...line, text: cut });
  }
  return [...kept.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
}

export async function stripTranscript(cid: string, lines: VoiceLine[], provider: StoryProviderAdapter): Promise<VoiceLine[]> {
  const out: VoiceLine[] = [];
  for (let i = 0; i < lines.length; i += STRIP_BATCH) {
    const batch = lines.slice(i, i + STRIP_BATCH);
    try {
      const raw = await planningStream(cid, 'transcriptStrip', 'Tidying the call transcript', provider, buildStripPrompt(batch));
      out.push(...(parseStrip(raw, batch) ?? batch));
    } catch (err) {
      logError('discord/strip', err);
      out.push(...batch);
    }
  }
  return out;
}
