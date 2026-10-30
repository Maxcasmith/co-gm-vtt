// EXPERIMENTS ONLY — local model. Scores a written puzzle: every clue out of 10 and the puzzle out of 10, ten yes/no
// checks each (Max, 2026-10-29). The engine answers what it can count; a local judge (3 votes, majority) the rest; the
// solver (puzzleStage.ts solveLayer) answers "solvable". General questions — nothing of any test case in them.
import type { ManifestRoom } from '@/dungeon/manifest.ts';
import type { Skeleton } from '@/dungeon/manifestStages.ts';
import type { WrittenPuzzle } from '@/dungeon/puzzleStage.ts';
import { solveLayer } from '@/dungeon/puzzleStage.ts';
import { placePuzzle } from '@/dungeon/puzzlePlace.ts';
import { placeAsObject } from '@/clearProse.ts';
import { parseLlmJson } from '@/utils/llmJson.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';

export const CLUE_CHECKS = [
  'readable — a note, inscription, ledger or the like, with someone who wrote it',
  "in its writer's voice",
  'fits the place and the puzzle\'s builder',
  'every sentence can be pictured happening — no thing does what it physically can\'t',
  'no place made the object of a verb ("hunts the hall")',
  'points toward its puzzle\'s answer',
  'does not state the answer outright',
  'consistent — every number, name and object it mentions exists in the puzzle and adds up',
  'placed right — found-first clues outside the puzzle\'s room, the one with the puzzle beside it',
  'its hiding place makes sense in the room it is in',
] as const;
export const PUZZLE_CHECKS = [
  'guards a story key, thing or room',
  'the builder fits the place and story, and is not the one it is kept from',
  'the "why" is about what it guards',
  'solvable — a player with only the clues reaches every answer',
  'not trivial — no clue hands a layer\'s answer over in plain words (the hints may, by design: they build up to it)',
  'the layers link — what each hands on is needed by the next (true when there is only one layer)',
  'clear before clever — each mechanism is plain at a glance and can be pictured',
  'the stakes fit — each warning warns of what really happens, and lethal ones are warned',
  'each answer fits its shape',
  'the hints build up, and the last lands on the real answer',
] as const;

/** Majority of three judge votes, field by field. */
async function judge(post: (p: string) => Promise<string>, prompt: string, n: number): Promise<boolean[]> {
  const votes = await Promise.all([0, 1, 2].map(async () => {
    try { const r = parseLlmJson<{ answers?: unknown[] }>((await post(prompt)).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); return Array.from({ length: n }, (_, i) => r.answers?.[i] === true || r.answers?.[i] === 'true'); }
    catch { return Array.from({ length: n }, () => false); }
  }));
  return Array.from({ length: n }, (_, i) => votes.filter(v => v[i]).length >= 2);
}

const ask = (what: string, qs: readonly string[]) => `${what}

Answer each question true or false, strictly — a careful game master reviewing this before players see it. Return ONLY JSON: {"answers": [${qs.length} booleans, in order]}
${qs.map((q, i) => `${i + 1}. ${q}`).join('\n')}`;

export interface Score { score: number; failed: string[] }
export interface PuzzleScore { puzzle: Score; clues: { title: string; layer: number; score: Score }[] }

/** Scores one written puzzle. `rooms` are the sample's rooms (placed into, a copy). */
export async function scorePuzzle(w: WrittenPuzzle, s: Skeleton, rooms: ManifestRoom[], post: (p: string) => Promise<string>, solver: StoryProviderAdapter): Promise<PuzzleScore> {
  const { draft, site } = w;
  const placed = structuredClone(rooms);
  const plan = placePuzzle(w, s, placed);
  const lootRoom = (title: string) => placed.find(r => (r.loot ?? []).some(l => (l.contents ?? []).includes(title.trim().replace(/^./, c => c.toUpperCase()))))?.name;
  const layerText = draft.layers.map((l, i) => `Layer ${i + 1} (${l.role}, ${l.shape}) in ${l.room} — ${l.object}: ${l.spotlight}${l.options.length ? `\n  Options: ${l.options.join('; ')}` : ''}\n  Answer: ${l.answer.join(', ')}${l.yields ? `\n  Hands on: ${l.yields.item}${l.yields.text ? ` — "${l.yields.text}"` : ''}` : ''}\n  Wrong answer: ${l.penalty} | Warning: ${l.telegraph || '(none)'}\n  Hints: ${l.hints.join(' / ')}\n  Clues: ${l.clues.map(c => `"${c.title}" (${c.withPuzzle ? 'with the puzzle' : `hidden: ${c.hidden}`}): ${c.text}`).join(' | ')}`).join('\n');
  const whole = `A dungeon puzzle. It guards: ${plan.guards}. Built by ${draft.builder}. Why: ${draft.why}.\nThe one it keeps the party from: ${site.kept.join(', ') || '(no one)'}.\n${layerText}`;

  // The puzzle.
  const solved = await Promise.all(draft.layers.map((l, i) => solveLayer(solver, l, draft.layers[i - 1]?.yields)));
  const lastBox = plan.layers.at(-1)!.container;
  const engine: Record<number, boolean> = {
    0: plan.seal ? true : placed.some(r => (r.loot ?? []).some(l => l.name === lastBox && (l.contents ?? []).length > 0)),
    3: solved.every(v => v.ok),
    8: draft.layers.every(l => l.shape !== 'code' || (l.answer.length === 1 && !l.answer[0]!.includes('='))),
  };
  const judged = await judge(post, ask(whole, PUZZLE_CHECKS.filter((_, i) => !(i in engine))), PUZZLE_CHECKS.length - Object.keys(engine).length);
  let j = 0;
  const pBools = PUZZLE_CHECKS.map((_, i) => i in engine ? engine[i]! : judged[j++]!);

  // Each clue.
  const clues: PuzzleScore['clues'] = [];
  for (const [li, l] of draft.layers.entries()) {
    for (const c of l.clues) {
      const where = lootRoom(c.title);
      const ce: Record<number, boolean> = {
        4: placeAsObject(c.text).length === 0,
        8: c.withPuzzle ? where === l.room : !!where && where !== l.room,
      };
      const cj = await judge(post, ask(`${whole}\n\nTHE CLUE to review — for layer ${li + 1} (answer: ${l.answer.join(', ')}): "${c.title}", ${c.withPuzzle ? 'lying with the puzzle' : `hidden ${c.hidden} in ${where}`}: ${c.text}`, CLUE_CHECKS.filter((_, i) => !(i in ce))), CLUE_CHECKS.length - Object.keys(ce).length);
      let k = 0;
      const b = CLUE_CHECKS.map((_, i) => i in ce ? ce[i]! : cj[k++]!);
      clues.push({ title: c.title, layer: li + 1, score: { score: b.filter(Boolean).length, failed: CLUE_CHECKS.filter((_, i) => !b[i]) } });
    }
  }
  return { puzzle: { score: pBools.filter(Boolean).length, failed: PUZZLE_CHECKS.filter((_, i) => !pBools[i]) }, clues };
}
