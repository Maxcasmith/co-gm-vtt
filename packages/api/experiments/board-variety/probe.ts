// PROBE — a missive board's notices are different jobs (2026-11-25, after a playtest review: three of a board's four
// notices were "something scratching underneath"). The real board prompt and readNotices on the local model, with a
// town quest about a creature under a floor; a yes/no judge reads each board for two notices of the same kind of trouble.
// Fixtures are neutral and made up for this probe — none from a campaign or a play log, none matching a prompt example.
//   npx tsx experiments/board-variety/probe.ts   (from packages/api)   RUNS (6), ADAPT_URL, ADAPT_MODEL
process.env.LLM_STUB = '1';
import { buildAdapter } from '@/providers/index.ts';
import { buildBoardPrompt, readNotices } from '@/missives.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://localhost:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 6);
const llm = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.6, reasoning_effort: 'low', max_tokens: 4000 });

const townMd = '# Ashby\nA river town of timber houses on stilts, a ferry landing, a granary and a rope-walk. Things that hunt by night burrow up out of the marsh mud, under floors and through drains; every house keeps a lamp lit below and the doors are barred after dark.';
const townQuests = [
  { id: 'under-the-granary', name: 'Under the Granary', description: 'The granary keeper wants whatever gnaws under the granary floor at night found and driven off.', giver: 'Bram Teller', at: 'The Granary' },
  { id: 'the-flooded-drain', name: 'The Flooded Drain', description: 'The ferry-keeper wants the drain under her landing house cleared of whatever has nested in it.', giver: 'Wenna Dray', at: 'The Ferry Landing' },
];
const JUDGE = { type: 'object', additionalProperties: false, required: ['same', 'which'], properties: { same: { type: 'boolean' }, which: { type: 'string' } } };

let good = 0;
for (let run = 1; run <= RUNS; run++) {
  const notices = readNotices(await llm.complete(buildBoardPrompt('Ashby', townMd, null, townQuests)), townQuests);
  // Two of the town's own troubles alike are the world's, not the board's: only a pair with a made-up notice counts.
  const town = notices.filter(n => n.quest).map(n => `- ${n.text}`).join('\n') || '(none)';
  const made = notices.filter(n => !n.quest).map((n, i) => `${String.fromCharCode(65 + i)}. ${n.text}`).join('\n');
  const raw = await llm.chat('You compare job notices from a fantasy town board. Judge strictly.', [{ role: 'user', content: `Already on the board:\n${town}\n\nNew notices:\n${made}\n\nIs any new notice the same kind of job as another new notice or as one already on the board — the same sort of trouble (say, both about creatures under or inside a building, or both about a missing animal)? Different places alone do not make them different.` }], { name: 'variety', schema: JUDGE });
  let same = true, which = 'judge unreadable';
  try { const v = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as { same: boolean; which: string }; same = v.same; which = v.which; } catch { /* counted a miss */ }
  if (!same && notices.length >= 3) good++;
  console.log(`${!same && notices.length >= 3 ? 'ok  ' : 'MISS'} board #${run}: ${notices.length} notices${same ? `  [${which}]` : ''}`);
  for (const n of notices) console.log(`     ${n.quest ? `[${n.quest}] ` : ''}${n.text.slice(0, 170)}`);
}
console.log(`passed ${good}/${RUNS}`);
