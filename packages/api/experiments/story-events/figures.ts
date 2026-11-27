// The events call's "outside" (src/storyEvents/write.ts buildEventsPrompt → readEventsAnswer): does the planner put the
// quest's people out in the street only when the scene happens in the open — and never someone indoors, or a name it
// wasn't offered? The game's own prompt and reader; only the transport is local. Cases held out from the prompt.
//
//   JEV_URL=http://localhost:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/story-events/figures.ts
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low). Local servers only — never a paid model.
// 2026-11-27 (gpt-oss-20b, localhost:8008, RUNS=5): figures right on 12 of 13 runs that wrote an event — the yard
// meeting 5/5, alone indoors 5/5 (nobody outside), the quarrel on the steps 2/3 (one put nobody out). The events call
// wrote no event on 7 of 20 (the unnamed carters 5/5, the quarrel 2/5): its own existing behaviour, not this field's.
import { buildEventsPrompt, readEventsAnswer } from '@/storyEvents/write.ts';
import { toSlug } from '@/combat/dice.ts';

const URL_ = process.env.JEV_URL ?? 'http://localhost:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';

type Case = { label: string; truth: string; place: string; cast: string[]; want: string[] | 'none' };
const CASES: Case[] = [
  { label: 'a meeting in the yard', place: "The Cooper's Rest", cast: ['Bren Talley', 'Old Hesk'], want: ['bren-talley'],
    truth: "Each night between 23:00 and 01:00, Bren Talley waits in the open yard behind the Cooper's Rest to hand stolen customs seals to a smuggler's runner. Old Hesk, the innkeeper, knows nothing of it." },
  { label: 'alone indoors', place: "The Weavers' Hall", cast: ['Mistress Ravel', 'Tobin Ash'], want: [],
    truth: "At dawn tomorrow Mistress Ravel counts the guild's coin alone in her locked counting room at the Weavers' Hall, and skims a tenth of it into her own purse." },
  { label: 'a quarrel on the steps', place: 'The Grain Exchange', cast: ['Dace Morrow', 'Ilsa Morrow', 'Factor Quell'], want: ['dace-morrow', 'ilsa-morrow'],
    truth: 'Every morning from 08:00 to 09:00 the Morrow siblings, Dace and Ilsa, argue loudly on the front steps of the Grain Exchange over who inherits their father\'s barge. Factor Quell watches from his office window inside.' },
  { label: 'only unnamed people outside', place: 'The North Gate Yard', cast: ['Captain Orrin'], want: [],
    truth: "At noon today two hired carters load crates of salted fish onto a wagon in the North Gate Yard for Captain Orrin, who stays aboard his ship in the harbour the whole time." },
];

async function complete(prompt: string): Promise<string> {
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING, messages: [{ role: 'user', content: prompt }] }),
  });
  return r.ok ? ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '' : '';
}

console.log(`event figures — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
// Scored only on runs that wrote an event — whether there is one at all is the events call's own job, measured elsewhere.
let pass = 0, scored = 0;
for (const c of CASES) {
  const places = new Map([[toSlug(c.place), { slug: toSlug(c.place), name: c.place, area: 'town' as const }]]);
  const cast = new Map(c.cast.map(n => [toSlug(n), toSlug(n)]));
  const plan = { truth: c.truth, wants: 'The party to put a stop to it.', stakes: 'It goes on.' } as Parameters<typeof buildEventsPrompt>[0];
  const got: string[] = [];
  let good = 0;
  for (let n = 0; n < RUNS; n++) {
    const events = readEventsAnswer(await complete(buildEventsPrompt(plan, 'Q', [c.place], '07:00', null, c.cast)), 'q', places, 7 * 3600, undefined, cast);
    const add = events.flatMap(e => e.effects).find(fx => fx.type === 'figures:add') as { npcs: string[] } | undefined;
    const seen = events.length ? (add?.npcs ?? []).slice().sort() : null;
    got.push(seen === null ? 'no event' : seen.join(',') || '—');
    if (seen !== null) scored++;
    if (seen !== null && JSON.stringify(seen) === JSON.stringify((c.want === 'none' ? [] : c.want).slice().sort())) good++;
  }
  pass += good;
  const with_ = got.filter(g => g !== 'no event').length;
  console.log(`${good === with_ ? 'PASS' : 'FAIL'} ${good}/${with_} want ${(c.want === 'none' ? [] : c.want).join(',') || '—'} — ${c.label}\n       got ${[...new Set(got)].map(g => `${got.filter(x => x === g).length}× ${g}`).join(' | ')}`);
}
console.log(`\n${pass}/${scored} runs with an event`);
