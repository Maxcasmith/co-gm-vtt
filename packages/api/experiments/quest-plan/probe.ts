// PROBE — the quest planner's passes (src/quests/plan.ts: the goals pass, then writePasses — the truth, then the parts
// written from it) on the local model, over neutral seeds, with and without a twist. Each seed's `size` is what it was
// written to be; the goals pass now decides size from what its goals need, so the report shows both. Read the plans against
// experiments/quest-plan/benchmarks.md. The engine's checks run as in the game: each pass gets one retry naming its gaps.
// Seeds are made up for this probe and resemble neither benchmark.
//   npx tsx experiments/quest-plan/probe.ts [seed-index…]   (from packages/api)   RUNS=2 for repeats; EFFORT=low|medium; TAG=x names the report
process.env.LLM_STUB = '1';
import { writeFileSync } from 'node:fs';
import { buildAdapter } from '@/providers/index.ts';
import { writeGoals, writePasses } from '@/quests/plan.ts';

const URL_ = process.env.ADAPT_URL ?? 'http://192.168.0.118:8008/v1';
const MODEL = process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 1);
const base = buildAdapter({ provider: 'custom', model: MODEL, baseUrl: URL_ } as never, '', { temperature: 0.8, reasoning_effort: process.env.EFFORT ?? 'low', max_tokens: 6000 });
let calls = 0;
const llm = { ...base, stream: async (p: string, on: (t: string) => void) => { calls++; return base.stream(p, on); } };

import { SEEDS, SIZE } from './seeds.ts';

const pick = process.argv.slice(2).map(Number);
const out: string[] = [`# Quest plan probe — ${MODEL} (effort ${process.env.EFFORT ?? 'low'})\n`];
for (const [i, seed] of SEEDS.entries()) {
  if (pick.length && !pick.includes(i)) continue;
  for (let run = 1; run <= RUNS; run++) {
    const before = calls, started = Date.now();
    const goals = await writeGoals(llm, { quest: seed.quest, giver: seed.giver, town: seed.town }, { starting: true, heroes: ['Aria', 'Bex'] }).catch(() => null);
    const size = goals ? SIZE[goals.needs]! : seed.size;
    const got = goals && await writePasses(llm, { level: 3, ...seed, size, twist: seed.twist && size !== 'small', shape: goals.shape, goals: goals.goals, questlineGoals: goals.questline!.goals }).catch(err => { console.error(err); return null; });
    const head = `## ${i}. ${seed.quest.name} — ${goals?.shape ?? '?'}, ${size} (seed: ${seed.size})${seed.twist ? ' + twist' : ''} #${run} (${calls - before} calls, ${Math.round((Date.now() - started) / 1000)}s)`;
    if (!got) { out.push(`${head}\n**FAILED** — unusable after retries\n`); console.log(`${head} FAILED`); continue; }
    const { premise: p, phases: f } = got;
    const text = [head,
      `**Questline:** ${goals!.questline!.name} — done when: ${goals!.questline!.goals.join(' · ')}`, `**Quest goals:** ${goals!.goals.join(' · ')}`,
      `**Truth:** ${p.truth}`, p.giverBelieves && `**Giver believes:** ${p.giverBelieves}`, `**Stakes:** ${p.stakes}`, `**Wants:** ${p.wants}`, `**Offer:** ${p.offer.amount} ${p.offer.denom} (can pay ${p.canPay.amount} ${p.canPay.denom})`,
      p.site && `**Site:** ${p.site.name} — ${p.site.brief}`, p.villain && `**Villain:** ${p.villain.name} — ${p.villain.what}${p.villain.canFight ? '' : ' (won\'t fight)'}`,
      `**Hook:** ${f.hook}`,
      ...f.leads.map(l => `- **${l.kind}:** ${l.who}, at ${l.where}${l.inTown ? '' : ` (${l.hint})`} — ${l.tells}`),
      f.setback?.twist && `**Twist (${f.setback.twistWho}):** ${f.setback.twist}\n**Clue first:** ${f.setback.clue}`,
      f.setback && `**Choice:** ${f.setback.choice.question}\n${f.setback.choice.options.map(o => `  - ${o.choice} — costs: ${o.cost}`).join('\n')}`,
      `**Remembered:** ${f.resolution.remembered}`,
      `**Loose end:** ${f.resolution.looseEnd.name} — ${f.resolution.looseEnd.description}${f.resolution.looseEnd.needsVillainFree ? ' (if the villain goes free)' : ''}`,
    ].filter(Boolean).join('\n');
    out.push(`${text}\n`);
    console.log(`\n${text}`);
  }
}
const file = new URL(`./report.${MODEL.replace(/\W+/g, '_')}${process.env.TAG ? `.${process.env.TAG}` : ''}.md`, import.meta.url);
writeFileSync(file, out.join('\n'));
console.log(`\n→ ${file.pathname}`);
