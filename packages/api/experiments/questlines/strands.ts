// SUITE 5 (docs/QUESTLINES.md stage 4) — a dungeon's strand goals, from the generator's skeleton stage only
// (dungeon/manifestStages.ts writeSkeleton, which writes each strand's goals and the creatures the story brings in), on
// the dungeon premises (scenarios.ts DUNGEONS), RUNS times each, on the local model. Each strand scores on: 1-3 goals;
// every goal a state by the engine's rules (quests/goalRules.ts); and a strict judge — each goal an end (what settles
// the strand), never a step on the way; none already true when the party arrives; each one checkable from play.
// The share of creatures the story brings in later, with what brings them, is reported beside it.
//   npx tsx experiments/questlines/strands.ts   (from packages/api)   RUNS=5 (default); ONLY=thorn-court; TAG=x
import { local, judge, report, RUNS, mean, type Row } from './lib.ts';
import { DUNGEONS } from './scenarios.ts';
import { writeSkeleton, type StageContext } from '@/dungeon/manifestStages.ts';
import { goalGaps } from '@/quests/goalRules.ts';

const only = process.env.ONLY?.split(',');

async function main() {
  const rows: Row[] = [];
  let creatures = 0, arriving = 0;
  for (const d of DUNGEONS.filter(x => !only || only.includes(x.key))) {
    const row: Row = { scenario: d.key, scores: [], notes: [] };
    const ctx: StageContext = { name: d.name, dungeonType: d.type, story: d.story, opening: [], partyLevel: 3, roomRange: [8, 12], crawl: true, timeBlock: '', genreBlock: '', themeFallback: 'use high_fantasy' };
    for (let run = 1; run <= RUNS; run++) {
      const sk = await writeSkeleton(ctx, local, () => {}, () => {}).catch(() => null);
      if (!sk) { row.scores.push(0); row.notes.push(`run ${run}: no skeleton`); continue; }
      creatures += sk.creatures.length;
      arriving += sk.creatures.filter(c => c.appears).length;
      for (const t of sk.threads) {
        const states = t.goals.map(g => g.description);
        const engine = [t.goals.length >= 1 && t.goals.length <= 3, goalGaps('goals', states, []).length === 0];
        const verdict = await judge(`A strand of a dungeon's story — "${d.name}": ${d.story}\nThe strand: ${t.name} — ${t.premise}\nIts goals (what must be true for it to be settled):\n${states.map(g => `- ${g}`).join('\n')}`, {
          ends: 'Is every goal what finally settles this strand — never just a step on the way to it (finding, reaching or picking up something)?',
          not_true_yet: 'Is every goal something that is NOT already true when the party first arrives?',
          checkable: 'Could someone reading what happened at the table say whether each goal is true?',
        });
        const items = [...engine, ...(verdict ? Object.values(verdict) : [])];
        row.scores.push(items.filter(Boolean).length / items.length);
        const failed = [...(engine[0] ? [] : [`${t.goals.length} goals`]), ...(engine[1] ? [] : ['not states']), ...Object.entries(verdict ?? {}).filter(([, ok]) => !ok).map(([k]) => k)];
        if (failed.length) row.notes.push(`run ${run}, "${t.name}": ${states.join(' · ')} — ${failed.join(', ')}`);
      }
    }
    rows.push(row);
    console.log(`${d.key}: ${Math.round(mean(row.scores) * 100)}%`);
  }
  process.exit(report('strands', 'Suite 5 — dungeon strand goals', rows, ['', `**Creatures the story brings in later:** ${arriving}/${creatures} (${creatures ? Math.round(arriving / creatures * 100) : 0}%)`]) ? 0 : 1);
}
void main();
