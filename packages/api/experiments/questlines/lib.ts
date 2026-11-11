// What the questline suites share (docs/QUESTLINES.md stage 4): the local model (never a paid one — LM Studio's
// gpt-oss-20b), a strict yes/no judge on it, the stats every suite reports (pass rate, worst run, spread — consistency,
// not just an average), the report each writes, and the pass lines in thresholds.json (agreed with Max 2026-11-11: a suite fails when its mean falls below its line;
// worst is 0 because one bad run always reads 0%).
process.env.LLM_STUB = '1';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { buildAdapter, type StoryProviderAdapter } from '@/providers/index.ts';
import { focused } from '@/utils/llmJson.ts';

export const URL_ = process.env.ADAPT_URL ?? 'http://192.168.0.118:8008/v1';
export const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
/** How many times each scenario runs. */
export const RUNS = Number(process.env.RUNS ?? 5);

let calls = 0;
export const callCount = () => calls;
const base = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.8, reasoning_effort: process.env.EFFORT ?? 'low', max_tokens: 6000 });
/** The local model, counted. */
export const local: StoryProviderAdapter = { ...base, stream: async (p: string, on: (t: string) => void) => { calls++; return base.stream(p, on); } };

/** Strict yes/no answers to `questions` about `subject`, on the local model. Null when it never answers usably. */
export async function judge(subject: string, questions: Record<string, string>): Promise<Record<string, boolean> | null> {
  const keys = Object.keys(questions);
  const prompt = `You check one piece of a tabletop RPG's quest design. Answer each question strictly — when it only half holds, the answer is false.

${subject}

Questions:
${keys.map(k => `- ${k}: ${questions[k]}`).join('\n')}

Return ONLY JSON: { ${keys.map(k => `"${k}": true`).join(', ')} }`;
  return focused('suite judge', local, () => {}, prompt, raw => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const missing = keys.filter(k => typeof r[k] !== 'boolean');
    return missing.length ? `Answer every question true or false: ${missing.join(', ')}.` : Object.fromEntries(keys.map(k => [k, r[k] as boolean]));
  }, 2);
}

/** One scenario's runs, each scored 0..1. */
export interface Row { scenario: string; scores: number[]; notes: string[] }
export const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const spread = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map(x => (x - m) ** 2))); };
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The suite's report: per scenario its mean, worst and spread, the whole suite's, and how it stands against its line.
 * Returns whether it passed (always true with no line agreed yet). */
export function report(suite: string, title: string, rows: Row[], extra: string[] = []): boolean {
  const all = rows.flatMap(r => r.scores);
  const lines = readThresholds()[suite];
  const overall = mean(all), worst = Math.min(...all, 1);
  const passed = !lines || (overall >= lines.mean && worst >= lines.worst);
  const md = [
    `# ${title} — ${MODEL}, ${RUNS} run(s) each, ${callCount()} calls`, '',
    `**Overall:** mean ${pct(overall)} · worst run ${pct(worst)} · spread ±${pct(spread(all))}${lines ? ` · line: mean ≥ ${pct(lines.mean)}, worst ≥ ${pct(lines.worst)} → **${passed ? 'PASS' : 'FAIL'}**` : ' · no pass line agreed yet'}`, '',
    '| Scenario | Mean | Worst | Spread |', '|---|---|---|---|',
    ...rows.map(r => `| ${r.scenario} | ${pct(mean(r.scores))} | ${pct(Math.min(...r.scores, 1))} | ±${pct(spread(r.scores))} |`),
    ...extra, '', '## Notes', ...rows.flatMap(r => r.notes.map(n => `- ${r.scenario}: ${n}`)),
  ].join('\n');
  const dir = new URL('./reports/', import.meta.url);
  if (!existsSync(dir)) mkdirSync(dir);
  const file = new URL(`./${suite}${process.env.TAG ? `.${process.env.TAG}` : ''}.md`, dir);
  writeFileSync(file, md);
  console.log(`${title}: mean ${pct(overall)}, worst ${pct(worst)} → ${file.pathname}`);
  return passed;
}

/** The agreed pass lines, by suite. */
function readThresholds(): Record<string, { mean: number; worst: number }> {
  try { return JSON.parse(readFileSync(new URL('./thresholds.json', import.meta.url), 'utf8')); } catch { return {}; }
}

/** Words of a text, for comparing two of them. */
export const words = (t: string) => new Set(t.toLowerCase().match(/[a-z']{4,}/g) ?? []);
/** How alike two texts are, 0..1 (shared words over all words). */
export const overlap = (a: string, b: string) => { const x = words(a), y = words(b); const both = [...x].filter(w => y.has(w)).length; return x.size + y.size ? both / (x.size + y.size - both) : 0; };
