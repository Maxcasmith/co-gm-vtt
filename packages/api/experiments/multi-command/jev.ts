// The jev-intent lines (real turns from Castle Black, Morhollow, Crownbreaker…) through the game's classifier alone: does
// answering several commands a turn bring back the padding jev-intent saw at three (a board read plus an unasked
// travel)? On 2026-10-18: one a turn 106/125 runs right, five 102/125, and no answer at five held more than one
// command. Scored as compare.ts scores two pass (reduce: checks by skill, order ignored); a line the DM decides, or one
// with nothing for the game to do, passes when the classifier hands it over (no "act").
//
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/multi-command/jev.ts
//   Env: RUNS (5), TEMPERATURE (0.4), REASONING (low), TOWN (src prefixes played as in a town — the town classifier
//   rules on, e.g. cr,mh for Morhollow — played as the game builds a town scene: no exits, so a line that took one
//   wants leave), ONLY (src prefixes to run). Local servers only.
import { classifierPrompt, classifierSchema, fromClassifier, recentChat, type ActionCommand, type ClassifierScene } from '@/session-processor/actionClassifier.ts';
import { HELD_OUT, SCENARIOS, type Scenario } from '../jev-intent/scenarios.ts';
import { reduce } from '../jev-intent/compare.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 5);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const REASONING = process.env.REASONING ?? 'low';
// compare.ts TALKING: the lines said mid-conversation.
const TALKING: Record<string, string> = { 'vh#33': 'Obed Marsh', 'vh#19': 'Obed Marsh', 'vh#18': 'Obed Marsh', 'mh#8': 'Mira Hollows' };

const prefixes = (env?: string) => (env ?? '').split(',').filter(Boolean);
const TOWN = prefixes(process.env.TOWN), ONLY = prefixes(process.env.ONLY);
const under = (src: string, list: string[]) => list.some(p => src.startsWith(`${p}#`));

const sceneOf = (s: Scenario): ClassifierScene => ({
  speaker: s.speaker, place: s.place, here: under(s.src, TOWN) ? s.here.filter(t => t.kind !== 'exit') : s.here, carries: s.carries, usable: Object.keys(s.carries), ...(TALKING[s.src] ? { talkingWith: TALKING[s.src]! } : {}),
  ...(under(s.src, TOWN) ? { town: true as const } : {}),
});

async function classify(s: Scenario): Promise<string> {
  const scene = sceneOf(s);
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: REASONING,
      messages: [{ role: 'system', content: (classifierPrompt(scene)) },
        { role: 'user', content: `Recent chat:\n${recentChat(s.chat.map(line => ({ senderName: line.slice(0, line.indexOf(':')), text: line.slice(line.indexOf(':') + 1).trim(), timestamp: 0 })))}\n\nThe message to decide — ${s.speaker}: "${s.said}"` }],
      response_format: { type: 'json_schema', json_schema: { name: 'action', strict: true, schema: (classifierSchema(scene)) } },
    }),
  });
  if (!r.ok) return `error ${r.status}`;
  const raw = ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
  try {
    const v = fromClassifier(scene, JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { intent?: string; commands?: ActionCommand[] }, s.said);
    return v.act ? reduce(v.commands) : 'dm';
  } catch { return 'unparsed'; }
}

console.log(`jev-intent through the classifier — ${MODEL}, ${RUNS} runs, temperature ${TEMPERATURE}, reasoning ${REASONING}\n`);
let pass = 0, good = 0, total = 0, extra = 0;
const LINES = [...SCENARIOS, ...HELD_OUT].filter(s => !ONLY.length || under(s.src, ONLY));
for (const s of LINES) {
  const exits = new Set(s.here.filter(t => t.kind === 'exit').map(t => t.id));
  const expect = under(s.src, TOWN) ? s.expect.map(c => c.cmd === 'travel' && exits.has(c.to ?? '') ? { cmd: 'leave' } : c) : s.expect;
  const want = s.dmDecides || !expect.length ? 'dm' : reduce(expect);
  const got: string[] = [];
  for (let n = 0; n < RUNS; n++) got.push(await classify(s));
  const ok = got.filter(g => g === want).length;
  good += ok; total += RUNS; if (ok === RUNS) pass++;
  // A run with a command the line didn't ask for — the padding several commands a turn risks.
  const wanted = new Set(want === 'dm' ? [] : JSON.parse(want) as string[]);
  extra += got.filter(g => g !== 'dm' && !g.startsWith('error') && g !== 'unparsed' && (JSON.parse(g) as string[]).some(c => !wanted.has(c))).length;
  console.log(`${ok === RUNS ? 'PASS' : 'FAIL'} ${s.src.padEnd(8)} ${ok}/${RUNS} want ${want}\n       got ${[...new Set(got)].map(g => `${got.filter(x => x === g).length}× ${g}`).join(' | ')} — ${s.said.slice(0, 80)}`);
}
console.log(`\n${pass}/${LINES.length} lines all-runs right · ${good}/${total} runs right · runs with a command not asked for ${extra}`);
