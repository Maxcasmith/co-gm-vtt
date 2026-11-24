// Scenario suite (docs/AUTOPLAY-PLAN.md, phase 4.6): runs scripted scenarios on the local model, each REPEAT times,
// and writes per-run reports plus a summary of every expectation's first broken link. From packages/api:
//   npx tsx experiments/autoplay/suite.ts board-read missive-take      (named scenarios)
//   npx tsx experiments/autoplay/suite.ts all
// Env: REPEAT (3) · KEEP (0) · END (0: scenarios skip session-end hydration) · JUDGE (0) · TURN_TIMEOUT · LLM_STUB=1 (dry run).
import fs from 'node:fs/promises';
import path from 'node:path';
import { crashed, shutdown, startGame } from './runner.ts';
import { AUTOPLAY_DIR } from './findings.ts';
import { SCENARIOS } from './scenarios/index.ts';
import type { Scenario, StepResult, View } from './scenarios/types.ts';

const REPEAT = Number(process.env.REPEAT ?? 3);
const KEEP = process.env.KEEP === '1';
const END = process.env.END === '1';
const JUDGE = process.env.JUDGE === '1';

const names = process.argv.slice(2);
const chosen = names.includes('all') ? Object.values(SCENARIOS) : names.map(n => SCENARIOS[n] ?? (() => { throw new Error(`no scenario "${n}" — one of ${Object.keys(SCENARIOS).join(', ')}`); })());
if (!chosen.length) { console.error(`usage: suite.ts <scenario…|all> — ${Object.keys(SCENARIOS).join(', ')}`); process.exit(1); }

/** Each expectation's chain, link by link: passes, or the first link that didn't hold. */
function judge(v: View, step: Scenario['steps'][number]): StepResult['expectations'] {
  return step.expect.map(e => {
    const broke = e.chain.find(l => { try { return !l.test(v); } catch { return true; } });
    return { name: e.name, pass: !broke, ...(broke ? { brokeAt: { stage: broke.stage, what: broke.what } } : {}) };
  });
}

async function runOnce(s: Scenario, run: number): Promise<{ steps: StepResult[]; report: string }> {
  const game = await startGame({ adventure: s.adventure, ...(s.fixture ? { fixture: true } : {}), char: s.char, persona: s.persona ?? 'helper', label: s.name, ...(s.setup ? { setup: s.setup } : {}) });
  const steps: StepResult[] = [];
  try {
    await game.start();
    for (const step of s.steps) {
      const from = { chat: game.chat.length, log: (await game.logLines()).length, me: (await game.view({ chat: game.chat.length, log: 0 })).me };
      let turns = 0, reached = false;
      if (step.act) {
        game.notes.push(`${step.goal}: ${await step.act(game, await game.view(from))}`);
        reached = step.done(await game.view(from));
      }
      while (!reached && turns < step.maxTurns) {
        const busy = await game.upkeep();
        if (busy === 'over') break;
        if (!busy) {
          const line = await game.botLine(step.goal);
          if (!line) break; // going round in circles: a harness finding, and the step is over
          await game.say(line);
          turns++;
        }
        reached = step.done(await game.view(from));
      }
      const v = await game.view(from);
      steps.push({ goal: step.goal, reached: reached || step.done(v), turns, expectations: judge(v, step) });
      if (!steps.at(-1)!.reached) break; // later steps stand on this one
    }
  } catch (err) {
    game.extra.push(crashed(game.slug, err));
    console.error(err);
  }
  for (const st of steps) for (const e of st.expectations) if (!e.pass) game.notes.push(`FAILED ${e.name} — broke at ${e.brokeAt!.stage}: ${e.brokeAt!.what}`);
  const out = await game.finish({ end: END, judge: JUDGE, keep: KEEP, dirName: `scenario-${s.name}-${run}-${game.slug.slice(-15)}`, key: `scenario-${s.name}`, headline: `scenario ${s.name} run ${run} as ${s.char}` });
  await fs.writeFile(path.join(out.dir, 'steps.json'), JSON.stringify(steps, null, 2));
  return { steps, report: path.join(out.dir, 'report.md') };
}

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const lines = [`# Autoplay suite ${stamp}`, '', `REPEAT ${REPEAT} · ${chosen.map(s => s.name).join(', ')}`, ''];
for (const s of chosen) {
  const runs: Awaited<ReturnType<typeof runOnce>>[] = [];
  for (let r = 1; r <= REPEAT; r++) { console.log(`[suite] ${s.name} run ${r}/${REPEAT}`); runs.push(await runOnce(s, r)); }
  const passes = runs.map(r => r.steps.length === s.steps.length && r.steps.every(st => st.reached && st.expectations.every(e => e.pass)));
  lines.push(`## ${s.name} — ${passes.filter(Boolean).length}/${REPEAT} passed`, '');
  s.steps.forEach((step, i) => {
    lines.push(`- **${step.goal}**`);
    for (const e of step.expect) {
      const marks = runs.map(r => { const got = r.steps[i]?.expectations.find(x => x.name === e.name); return !got ? '—' : got.pass ? 'pass' : `FAIL (${got.brokeAt!.stage}: ${got.brokeAt!.what})`; });
      lines.push(`  - ${e.name}: ${marks.join(' · ')}`);
    }
  });
  lines.push('', ...runs.map((r, i) => `- run ${i + 1}: ${r.report}`), '');
}
const dir = path.join(AUTOPLAY_DIR, `suite-${stamp}`);
await fs.mkdir(dir, { recursive: true });
await fs.writeFile(path.join(dir, 'summary.md'), lines.join('\n'));
console.log(`[suite] ${path.join(dir, 'summary.md')}`);
shutdown();
