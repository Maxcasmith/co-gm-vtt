// SUITE 4 (docs/QUESTLINES.md stage 4) — how often a quest the party takes starts a working questline: its goals (the
// goals pass and its judge, quests/plan.ts writeGoals), then its truth and every part of its plan (writePasses), on the
// quest-plan seeds (experiments/quest-plan/seeds.ts), RUNS times each, on the local model. A run scores 1 only when
// everything is built; the notes say where the rest stopped. (Whether a lost questline seeds its fallout is in the
// follow-up report, from the same checker runs.)
//   npx tsx experiments/questlines/start.ts   (from packages/api)   RUNS=5 (default); ONLY=0,3; TAG=x
import { local, report, RUNS, type Row } from './lib.ts';
import { SEEDS, SIZE } from '../quest-plan/seeds.ts';
import { writeGoals, writePasses } from '@/quests/plan.ts';

const only = process.env.ONLY?.split(',').map(Number);

async function main() {
  const rows: Row[] = [];
  for (const [i, seed] of SEEDS.entries()) {
    if (only && !only.includes(i)) continue;
    const row: Row = { scenario: seed.quest.name, scores: [], notes: [] };
    for (let run = 1; run <= RUNS; run++) {
      const goals = await writeGoals(local, { quest: seed.quest, giver: seed.giver, town: seed.town }, { starting: true, heroes: ['Ash', 'Bren'] }).catch(() => null);
      if (!goals) { row.scores.push(0); row.notes.push(`run ${run}: no goals`); continue; }
      const size = SIZE[goals.needs]!;
      const passes = await writePasses(local, { level: 3, ...seed, size, twist: seed.twist && size !== 'small', shape: goals.shape, goals: goals.goals, questlineGoals: goals.questline!.goals }).catch(() => null);
      row.scores.push(passes ? 1 : 0);
      row.notes.push(`run ${run}: ${passes ? 'built' : 'goals, then the plan failed'} — ${goals.shape}, ${size}; questline "${goals.questline!.name}": ${goals.questline!.goals.join(' · ')}`);
    }
    rows.push(row);
    console.log(`${seed.quest.name}: ${row.scores.filter(Boolean).length}/${row.scores.length}`);
  }
  process.exit(report('start', 'Suite 4 — questline start', rows) ? 0 : 1);
}
void main();
