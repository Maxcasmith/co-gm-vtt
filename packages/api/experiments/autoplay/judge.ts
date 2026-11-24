// The creative judge (docs/AUTOPLAY-PLAN.md, phase 2): the local model reads the session in overlapping windows and
// flags replies that don't work at the table. Noisy by nature — its findings are severity "judge", leads to read,
// never verdicts. General rubric only (the repo's "don't overtrain" rule): nothing from any campaign.
import type { ChatPayload } from 'shared';
import { stripDmTags } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { parseLlmJson } from '@/utils/llmJson.ts';
import type { Finding } from './findings.ts';

const KINDS = {
  non_answer: "the DM's reply doesn't respond to what the player just said or did",
  confusing: 'the reply relies on something the player was never shown, so they had to ask what it meant',
  contradiction: 'the reply contradicts something established earlier in the session',
  unearned_knowledge: 'an NPC or the narrator uses a name or fact the party was never told',
  dropped_thread: 'the player agreed to or set up something (a job, a meeting, a companion) and the reply ignores it',
  repetition: 'the reply mostly restates an earlier DM reply instead of moving the scene on',
  stalled: 'the player is waiting for something (a time, an arrival, a result) and the reply neither moves time on nor makes anything happen',
  tags_contradict: "the reply's [[TAGS]] do the opposite of its words (coin taken from a player who is being paid, an item handed over that the words keep, a quest opened that nobody offered)",
} as const;

const SYSTEM = `You review tabletop RPG sessions run by an AI game master (the "DM"). Read the numbered messages and
flag only clear problems in the DM's replies, of these kinds:
${Object.entries(KINDS).map(([k, v]) => `- ${k}: ${v}`).join('\n')}
DM messages keep their [[TAGS]]: those are the game effects the reply triggered (CURRENCY_REMOVE takes coin from that
character, QUEST_ADD opens a quest, and so on) — check them against the words. Compare each DM reply with the earlier
ones: two or more replies saying the same thing in other words is repetition, even when each reads fine alone.
A terse reply, dark tone, an NPC refusing, or a player's bad choice is not a problem. Flag a message only once, by its
number, and only the DM's messages inside the "Review" range. Reply as JSON: {"issues":[{"msg":<number>,"kind":"<kind>","why":"<one sentence>"}]} — {"issues":[]} when nothing is wrong.`;

const isDm = (m: ChatPayload) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');
// DM lines keep their tags (minus SPEAKING_AS, which only says who talks) so tags_contradict has something to read.
const show = (m: ChatPayload, i: number) => `[${i}] ${m.senderName.replace(/ \(Virtual DM\)$/, ' (DM)')}: ${(isDm(m) ? m.text.replace(/\[\[SPEAKING_AS:[^\]]*\]\]/g, '') : stripDmTags(m.text)).replace(/\s+/g, ' ').trim()}`;

/** Windows of `size` messages, each shown with `context` earlier messages for reference. */
export async function judgeSession(llm: StoryProviderAdapter, cid: string, chat: ChatPayload[], size = 8, context = 8): Promise<Finding[]> {
  const out: Finding[] = [];
  for (let start = 0; start < chat.length; start += size) {
    const end = Math.min(chat.length, start + size);
    if (!chat.slice(start, end).some(isDm)) continue;
    const earlier = chat.slice(Math.max(0, start - context), start).map((m, k) => show(m, start - Math.min(start, context) + k));
    const review = chat.slice(start, end).map((m, k) => show(m, start + k));
    let issues: { msg?: unknown; kind?: unknown; why?: unknown }[] = [];
    try {
      const raw = await llm.chat(SYSTEM, [{ role: 'user', content: `${earlier.length ? `Earlier (context only):\n${earlier.join('\n')}\n\n` : ''}Review (${start}–${end - 1}):\n${review.join('\n')}` }]);
      issues = parseLlmJson<{ issues?: typeof issues }>(raw).issues ?? [];
    } catch (err) {
      out.push({ detector: 'judge', severity: 'judge', signature: `judge:${cid}:unreadable:${start}`, summary: `judge reply unreadable for messages ${start}–${end - 1}: ${(err as Error).message.slice(0, 80)}` });
      continue;
    }
    for (const it of issues) {
      const i = Number(it.msg), kind = String(it.kind);
      if (!Number.isInteger(i) || i < start || i >= end || !isDm(chat[i]!) || !(kind in KINDS)) continue;
      out.push({ detector: `judge:${kind}`, severity: 'judge', msgIndex: i, signature: `judge:${cid}:${i}:${kind}`, summary: String(it.why ?? KINDS[kind as keyof typeof KINDS]).slice(0, 200), evidence: stripDmTags(chat[i]!.text).slice(0, 240) });
    }
  }
  return out;
}
