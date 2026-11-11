// SUITES 1–3 (docs/QUESTLINES.md stage 4) — the checker (quests/checker.ts askChecker) on every scenario's five ways
// of playing (scenarios.ts), RUNS times each, on the local model. One set of calls, three reports:
//   followup  — did the checker decide what the play called for: the next quest, complete, lost? (and fallout seeded
//               when a questline is lost)
//   quality   — each next quest against the checklist (docs/QUEST-QUALITY.md): engine items and a strict judge
//   variance  — does the next quest change with how the last one was played, and did the checker read the play right
//               (the hard choice taken, whether the villain got away)?
//   npx tsx experiments/questlines/checker.ts   (from packages/api)   RUNS=5 (default); ONLY=wyvern,salt; TAG=x
import { local, judge, report, RUNS, mean, overlap, words, type Row } from './lib.ts';
import { SCENARIOS, type Scenario, type Variant } from './scenarios.ts';
import { askChecker, type Verdict } from '@/quests/checker.ts';

const only = process.env.ONLY?.split(',');
const scenarios = SCENARIOS.filter(s => !only || only.includes(s.key));
type Outcome = 'next' | 'complete' | 'lost' | 'none';
const outcomeOf = (v: Verdict | null): Outcome => !v ? 'none' : v.goals.find(g => g.id === 'lg1')?.status === 'blocked' ? 'lost' : v.goals.find(g => g.id === 'lg1')?.status === 'met' ? 'complete' : v.next ? 'next' : 'none';

function ask(s: Scenario, v: Variant): Promise<Verdict | null> {
  return askChecker(local, {
    line: { name: s.questline.name, goals: [{ id: 'lg1', text: s.questline.goal, status: 'open' }], questIds: ['q1'] },
    quest: { name: s.quest.name, description: s.quest.description, goals: [{ id: 'g1', text: s.quest.goal, status: 'open' }] },
    plan: s.plan, earlier: [], ending: v.ended, chat: v.chat.join('\n'), heroes: ['Ash', 'Bren'],
  }).catch(() => null);
}

// A next quest built from what happened shares its people, places and things: two words of five letters or more from the
// play or the plan (any case — "Wyvern" in a title is "wyvern" in the chat).
const STOP = new Set(['about', 'after', 'again', 'their', 'there', 'these', 'those', 'where', 'which', 'while', 'would', 'could', 'should', 'party', 'quest', 'before', 'still', 'other', 'into', 'from', 'with', 'they', 'them', 'what', 'when']);
const content = (t: string) => new Set([...words(t)].filter(w => w.length >= 5 && !STOP.has(w)));

async function main() {
  const follow: Row[] = [], quality: Row[] = [], variance: Row[] = [];
  let fallouts = 0, losts = 0;
  for (const s of scenarios) {
    const fRow: Row = { scenario: s.key, scores: [], notes: [] }, qRow: Row = { scenario: s.key, scores: [], notes: [] }, vRow: Row = { scenario: s.key, scores: [], notes: [] };
    for (let run = 1; run <= RUNS; run++) {
      const nexts: Array<{ key: Variant['key']; text: string }> = [];
      let read = 0, readable = 0;
      for (const v of s.variants) {
        const verdict = await ask(s, v);
        const got = outcomeOf(verdict);
        fRow.scores.push(got === v.expect ? 1 : 0);
        if (got !== v.expect) fRow.notes.push(`run ${run}, ${v.key}: expected ${v.expect}, got ${got}${verdict ? ` (${verdict.goals.map(g => `${g.id} ${g.status}`).join(', ')})` : ''}`);
        if (v.expect === 'lost') { losts++; if (verdict?.fallout) fallouts++; }
        // The play read right: the hard choice and the villain's fate, where the scenario says.
        if (verdict && v.choice) { readable++; if (verdict.choice === v.choice) read++; else vRow.notes.push(`run ${run}, ${v.key}: choice read as ${verdict.choice ?? 'none'}, not "${v.choice}"`); }
        if (verdict && v.villainEscaped !== undefined) { readable++; if (verdict.villainEscaped === v.villainEscaped) read++; else vRow.notes.push(`run ${run}, ${v.key}: villainEscaped read as ${verdict.villainEscaped}, not ${v.villainEscaped}`); }
        if (!verdict?.next || got !== 'next') continue;
        const n = verdict.next;
        const text = `${n.name} — ${n.description} (goals: ${n.goals.map(g => g.text).join('; ')})`;
        nexts.push({ key: v.key, text });
        // Quality: the engine's items, then the judge's.
        const known = content([...v.chat, s.plan.truth, s.quest.description].join(' '));
        const usesPlay = [...content(`${n.name} ${n.description}`)].filter(w => known.has(w)).length >= 2;
        const verdictOf = await judge(`The questline: ${s.questline.name} — done when: ${s.questline.goal}\nThe quest that just ${v.ended.failed ? 'failed' : 'ended'}: ${s.quest.name} — ${v.ended.how}\nWhat happened at the table:\n${v.chat.join('\n')}\n\nThe NEXT quest written for it:\n${text}`, {
          follows_play: 'Does the next quest follow from what actually happened at the table above?',
          serves_goal: 'Does it move the questline\'s goal closer?',
          one_goal: 'Does it have one clear purpose — not two jobs stacked?',
          not_chore: 'Is it something only the party can do — never an errand, a fetch for someone, or a chain of small tasks?',
          stakes: 'Can the party see what is at stake if they do not do it?',
          clear: 'Is it written plainly — who, what, where — with no vague or flowery wording?',
        });
        const items = [usesPlay, ...(verdictOf ? Object.values(verdictOf) : [])];
        qRow.scores.push(items.filter(Boolean).length / Math.max(items.length, 1));
        const failed = [...(usesPlay ? [] : ['names no one or nowhere from play']), ...Object.entries(verdictOf ?? {}).filter(([, ok]) => !ok).map(([k]) => k)];
        if (failed.length) qRow.notes.push(`run ${run}, ${v.key}: "${n.name}" — ${failed.join(', ')}`);
      }
      // Variance: a setback's replacement should differ from the next quest after a step done (1 − their overlap) — the
      // step done and the villain spared for the same answer rightly lead to the same place, so they aren't compared.
      // Read right as well: the hard choice taken, and the villain's fate.
      const replacement = nexts.find(x => x.key === 'setback');
      const pairs = replacement ? nexts.filter(x => x.key !== 'setback').map(x => overlap(x.text, replacement.text)) : [];
      const varied = pairs.length ? 1 - mean(pairs) : 1;
      vRow.scores.push(mean([varied, readable ? read / readable : 1]));
      if (pairs.length) vRow.notes.push(`run ${run}: replacement "${replacement!.text.split(' — ')[0]}" vs ${nexts.filter(x => x.key !== 'setback').map(x => `"${x.text.split(' — ')[0]}"`).join(', ')} — overlap ${Math.round(mean(pairs) * 100)}%`);
    }
    follow.push(fRow); quality.push(qRow); variance.push(vRow);
    console.log(`${s.key}: followup ${Math.round(mean(fRow.scores) * 100)}%, quality ${Math.round(mean(qRow.scores) * 100)}%, variance ${Math.round(mean(vRow.scores) * 100)}%`);
  }
  const ok = [
    report('followup', 'Suite 1 — follow-up', follow, [``, `**Fallout seeded when lost:** ${fallouts}/${losts} (${losts ? Math.round(fallouts / losts * 100) : 0}%)`]),
    report('quality', 'Suite 2 — next-quest quality', quality),
    report('variance', 'Suite 3 — variance by play', variance),
  ];
  process.exit(ok.every(Boolean) ? 0 : 1);
}
void main();
