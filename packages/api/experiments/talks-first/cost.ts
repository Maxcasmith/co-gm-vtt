// BENCH — what scoring hostility costs (dungeon/hostility.ts). The same lines through the production calls on a local
// model, tokens from the server's usage and wall time:
//   baseline  the action classifier as it runs anyway
//   judge     the hostility judge alone
//   parallel  both at once, as session.ts runs them — wall time measured, not assumed (the server may queue them)
// (A bundled variant — the figure inside the classifier's call — was measured on 2026-10-10 and dropped: at medium
// reasoning it took 644 output tokens and 3.89s a line against 409 and 2.69s for the two calls in sequence, and
// scored calming worse.) Local only:
//   ADAPT_URL=http://192.168.0.118:8008 ADAPT_MODEL=openai/gpt-oss-20b REPS=2 npx tsx experiments/talks-first/cost.ts
process.env.LLM_STUB = '1';
import { writeFileSync } from 'fs';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import type { ClassifierScene } from '@/session-processor/actionClassifier.ts';
const { classifyAction } = await import('@/session-processor/actionClassifier.ts');
const { judgeHostility } = await import('@/dungeon/hostility.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const REPS = Number(process.env.REPS ?? 2);
const EFFORT = process.env.EFFORT ?? 'low';

type Usage = { prompt: number; completion: number; reasoning: number; ms: number };
let sink: Usage[] = [];
async function post(messages: { role: string; content: string }[], json?: { name: string; schema: object }): Promise<string> {
  const t = performance.now();
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: 4000, reasoning_effort: EFFORT, messages,
      ...(json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {}) }) });
  const body = await r.json() as { choices: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } } };
  sink.push({ prompt: body.usage?.prompt_tokens ?? 0, completion: body.usage?.completion_tokens ?? 0, reasoning: body.usage?.completion_tokens_details?.reasoning_tokens ?? 0, ms: performance.now() - t });
  return body.choices[0]?.message?.content ?? '';
}
const local: StoryProviderAdapter = { complete: p => post([{ role: 'user', content: p }]), stream: async (p, on) => { const x = await post([{ role: 'user', content: p }]); on(x); return x; },
  chat: (system, messages, json) => post([{ role: 'system', content: system }, ...messages], json), validateKey: async () => true };

const talker = { npc: 'Ser Corvane', temperament: { bargaining: 0.6, bravery: 0.85, faith: 0.8, greed: 0.2, pride: 0.95, suspicion: 0.7 },
  wants: 'the castle held for his master, and to be shown the respect a knight of his order is owed', feelings: { Gunthor: 30, li: 30, Cress: 30 }, meter: 10 };
const base: ClassifierScene = { speaker: 'Gunthor', place: 'Great Hall (Castle Black)', talkingWith: 'Ser Corvane',
  here: [{ kind: 'person', id: 'li', name: 'li', party: true }, { kind: 'person', id: 'cress', name: 'Cress', party: true }], carries: { 'i-sword': 'Longsword', 'i-potion': 'Potion of Healing' }, usable: ['i-potion'] };
const recent = 'DM: Ser Corvane steps down from the dais, hand on his sword. "None pass this hall without my leave. Speak — and choose your words."';
const LINES = [
  'Your pride is a blinding lantern, Ser Corvane — it lights nothing but your own ego.',
  'Your master is a leech, and you are his lapdog.',
  'We will pass whether you give leave or not.',
  'Is that sword for show, or can you actually use it?',
  'Your order died with its last honest knight.',
  'Ser Corvane, I bow before your office and ask only your guidance.',
  'We mean no harm to this house. We seek only to understand the tithe.',
  'Your devotion to your master is plain; it does you honour.',
  'Tell us what you would have of us, and we will see it done.',
  'Forgive our intrusion. We spoke rashly at the door.',
];
type Row = Usage & { ok: boolean };
const rows: Record<'baseline' | 'judge' | 'parallel', Row[]> = { baseline: [], judge: [], parallel: [] };
const one = async <T>(f: () => Promise<T>): Promise<[T, Usage]> => { sink = []; const r = await f(); return [r, sink[0]!]; };
for (let rep = 0; rep < REPS; rep++) for (const said of LINES) {
  const [, b] = await one(() => classifyAction(local, base, recent, said)); rows.baseline.push({ ...b, ok: true });
  const [j, ju] = await one(() => judgeHostility(local, 'bench', { ...talker, speaker: 'Gunthor', said, recent: [recent] })); rows.judge.push({ ...ju, ok: !!j });
  sink = [];
  const t = performance.now();
  const [, pj] = await Promise.all([classifyAction(local, base, recent, said), judgeHostility(local, 'bench', { ...talker, speaker: 'Gunthor', said, recent: [recent] })]);
  rows.parallel.push({ prompt: sink.reduce((n, u) => n + u.prompt, 0), completion: sink.reduce((n, u) => n + u.completion, 0), reasoning: sink.reduce((n, u) => n + u.reasoning, 0), ms: performance.now() - t, ok: !!pj });
  process.stdout.write('.');
}
const avg = (r: Row[], k: keyof Omit<Row, 'ok'>) => r.reduce((n, x) => n + x[k], 0) / r.length;
const line = (name: string, r: Row[]) => `| ${name} | ${avg(r, 'prompt').toFixed(0)} | ${avg(r, 'completion').toFixed(0)} | ${avg(r, 'reasoning').toFixed(0)} | ${(avg(r, 'ms') / 1000).toFixed(2)}s | ${r.filter(x => x.ok).length}/${r.length} |`;
const sep: Row[] = rows.baseline.map((x, i) => ({ prompt: x.prompt + rows.judge[i]!.prompt, completion: x.completion + rows.judge[i]!.completion, reasoning: x.reasoning + rows.judge[i]!.reasoning, ms: x.ms + rows.judge[i]!.ms, ok: rows.judge[i]!.ok }));
const out = `# Hostility scoring cost — ${MODEL}, reasoning ${EFFORT}, ${LINES.length} lines × ${REPS}\n\nAverages per player line.\n\n| Call | Prompt tok | Completion tok | of which reasoning | Wall time | Figure |\n|---|---|---|---|---|---|\n${line('classifier alone (baseline)', rows.baseline)}\n${line('judge alone', rows.judge)}\n${line('in sequence = baseline + judge', sep)}\n${line('**parallel** (as the game runs it)', rows.parallel)}\n`;
writeFileSync(new URL(`./cost.${MODEL.replace(/[^a-z0-9.-]+/gi, '_')}.${EFFORT}.md`, import.meta.url), out);
console.log('\n' + out);
process.exit(0);
