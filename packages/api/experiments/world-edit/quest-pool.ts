// PROBE — the quest editor's AI job call (coGm/questAi.ts jobPrompt + checkJob) over a pool of GM ideas across settings,
// on the local model, one call at a time. The goals pass after it is the VDM's own (experiments/quest-plan).
// Tallies: replies usable first try, a giver picked from the listed people when one fits, gold inside the cap.
// (from packages/api)   npx tsx experiments/world-edit/quest-pool.ts   N=6 (first N)   DETAIL=1 (print every reply)
process.env.LLM_STUB = '1';
const { jobPrompt, checkJob } = await import('@/coGm/questAi.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 3000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};
const parse = (raw: string): unknown => { try { return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { return null; } };

// Neutral worlds, unlike any test fixture: [overview, people, places, level, idea].
const POOL: [string, string[], string[], number, string][] = [
  ['A desert of glass dunes where caravans follow singing stones.', ['Ilsa Venn', 'Old Marrow'], ['Salt Well'], 2, 'the singing stones have gone quiet'],
  ['A cold archipelago of whaling towns under long winter nights.', ['Harbourmaster Kell'], ['Gull Harbour', 'The Ice Shelf'], 5, 'something is cutting the whalers\' nets at night'],
  ['A city of canals and clockwork bridges ruled by merchant houses.', ['Dorrit Fane', 'Teodor Wilks'], ['Brass Quarter'], 3, 'a bridge keeps raising itself with no one at the crank'],
  ['A jungle valley of terraced temples and river spirits.', [], ['Reed Steps'], 1, 'a river spirit wants an offering nobody remembers'],
  ['A mountain kingdom of mines and avalanche bells.', ['Foreman Brask'], ['Bellreach', 'Deep Shaft'], 8, 'miners hear digging below the deepest shaft'],
  ['A haunted moorland of standing stones and drowned villages.', ['Sister Abra'], ['Fen Hollow'], 4, 'a drowned village rose out of the fen overnight'],
];

const n = Number(process.env.N ?? POOL.length);
let usable = 0, picked = 0, offered = 0;
for (const [i, [overview, people, places, level, idea]] of POOL.slice(0, n).entries()) {
  const cap = 75 * level;
  const raw = await post(jobPrompt(idea, level, overview, people, places, cap));
  const job = checkJob(parse(raw), cap);
  const ok = typeof job !== 'string';
  if (ok) usable++;
  if (ok && people.length) { offered++; if (people.includes(job.giver)) picked++; }
  console.log(`${i + 1}. ${ok ? `${job.name} — giver "${job.giver}", ${job.gold} gp (cap ${cap})` : `UNUSABLE: ${job}`}`);
  if (process.env.DETAIL || !ok) console.log(raw);
}
console.log(`\nusable first try ${usable}/${n}; giver from the listed people ${picked}/${offered}`);
