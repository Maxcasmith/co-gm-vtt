// CONSISTENCY PROBE — the two-pass action classifier and its backups, on the local model, over the lines autoplay
// caught going wrong (cases.ts). The game's own path: classifyAction (prompt, schema, fromClassifier with the backups),
// after the talk is ended for a line that takes leave (actions.ts partsFromTalk). Each case RUNS times; a case passes
// when every run holds its `want` commands and none of its `not`. Minutes a pass, where an autoplay round tries each
// line about once in 1h40 — run it after any classifier or backup change.
//
//   npx tsx experiments/classifier-probe/run.ts                  RUNS (5) · ONLY=gift,potion · STUB=1 (no model: backups alone)
// Local model only (experiments/autoplay/localOnly.ts — LOCAL_MODEL, default openai/gpt-oss-20b).
import type { ActionVerdict, ClassifierScene } from '@/session-processor/actionClassifier.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { classifyAction } from '@/session-processor/actionClassifier.ts';
import { partsFromTalk } from '@/actions.ts';
import { toSlug } from '@/combat/dice.ts';
import { localAdapter, LOCAL_MODEL } from '../autoplay/localOnly.ts';
import { baseScene, CASES, type Case, type Shape } from './cases.ts';

const RUNS = Number(process.env.RUNS ?? 5);
const ONLY = process.env.ONLY?.split(',');
const STUB = process.env.STUB === '1';

/** No model: the classifier answers "other" every time, so only the backups act. */
const stub = { chat: async () => '{"intent":"other","commands":[]}' } as unknown as StoryProviderAdapter;

function sceneFor(c: Case): ClassifierScene {
  const s = baseScene();
  // A line that takes leave ends the talk before it's classified, as twoPassAction does.
  const talking = c.talking && !partsFromTalk(c.said) ? c.talking : undefined;
  return { ...s, ...(talking ? { talkingWith: talking } : {}), ...(c.pending ? { pending: c.pending } : {}) };
}

// Who a talk or give is with, by name or id alike ("Mara Doss", "mara-doss") — the game reads either.
const same = (k: string, got: unknown, want: string) => got === want || (k === 'to' && typeof got === 'string' && toSlug(got) === toSlug(want));
const holds = (v: ActionVerdict, s: Shape) => v.act && v.commands.some(c => Object.entries(s).every(([k, want]) => same(k, (c as Record<string, unknown>)[k], want)));
const judge = (c: Case, v: ActionVerdict) => c.none ? !v.act : (c.want ?? []).every(s => holds(v, s)) && !(c.not ?? []).some(s => holds(v, s));
const show = (v: ActionVerdict) => v.act ? v.commands.map(c => [c.cmd, ...Object.entries(c).filter(([k]) => k !== 'cmd').map(([, x]) => x)].join(':')).join(',') || '-' : 'other';

async function main() {
  const llm = STUB ? stub : await localAdapter();
  const cases = CASES.filter(c => !ONLY || ONLY.includes(c.id));
  console.log(`classifier-probe — ${STUB ? 'stub (backups only)' : LOCAL_MODEL}, ${RUNS} runs, ${cases.length} cases\n`);
  let pass = 0, good = 0;
  for (const c of cases) {
    const got: ActionVerdict[] = [];
    for (let i = 0; i < RUNS; i++) got.push(await classifyAction(llm, sceneFor(c), c.recent ?? '', c.said));
    const n = got.filter(v => judge(c, v)).length;
    good += n; if (n === RUNS) pass++;
    const seen = [...new Set(got.map(show))].map(s => `${s}×${got.filter(v => show(v) === s).length}`).join(' ');
    console.log(`${n === RUNS ? 'PASS' : 'FAIL'} ${c.id.padEnd(18)} ${n}/${RUNS}  ${seen}`);
  }
  console.log(`\n${pass}/${cases.length} cases every run · ${good}/${cases.length * RUNS} runs right`);
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => process.exit());
