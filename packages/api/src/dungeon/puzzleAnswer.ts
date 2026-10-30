// Is an answer right, by its puzzle's shape — shared by play (puzzle.ts, a player's answer) and generation
// (puzzleStage.ts, the solver's). Pure.
import type { PuzzleLayer } from 'shared';
import { sameItem } from './facts.ts';

// A number and its words are one: a riddle's answer "3" is in a clue that says "thrice" (20b, Camp Haven).
export const NUMBER_WORDS: Record<string, string[]> = { 1: ['one', 'once', 'first', 'single', 'lone', 'sole'], 2: ['two', 'twice', 'second', 'pair', 'couple', 'twin', 'both'], 3: ['three', 'thrice', 'third', 'trio', 'triple'], 4: ['four', 'fourth', 'quartet'], 5: ['five', 'fifth'], 6: ['six', 'sixth'], 7: ['seven', 'seventh'], 8: ['eight', 'eighth'], 9: ['nine', 'ninth'], 10: ['ten', 'tenth'] };
/** Number words to digits ("three" → "3", "thrice" → "3") — a spoken code matches its written one. */
export const numerals = (s: string) => s.toLowerCase().replace(/[a-z]+/g, w => Object.entries(NUMBER_WORDS).find(([, ws]) => ws.includes(w))?.[0] ?? w);
const norm = (s: string) => s.toLowerCase().replace(/^(a|an|the)\s+/, '').replace(/[^a-z0-9=]+/g, ' ').trim();

type Answerable = Pick<PuzzleLayer, 'shape' | 'options' | 'answer'>;

/** The option the player meant: exact first, then a loose match that fits only one. */
export function optionOf(layer: Answerable, said: string): string | undefined {
  return closest(layer.options, said);
}

/** The one of `among` meant by `said`: exact; then a loose match that fits only one; then the one sharing the most of
 * its telling words (those not common to every candidate) — "cargo hold blueprint" for "Blueprint of the cargo hold",
 * a solver's "Wave-Crest Slot" for "wave-crest symbol". Undefined when it's a tie. */
export function closest(among: string[], said: string): string | undefined {
  const s = norm(said);
  const exact = among.find(o => norm(o) === s);
  if (exact) return exact;
  const loose = among.filter(o => sameItem(o, said));
  if (loose.length === 1) return loose[0];
  const ws = (x: string) => new Set(norm(x).split(/[\s-]+/).filter(w => w.length > 2));
  const common = among.length > 1 ? among.map(ws).reduce((a, b) => new Set([...a].filter(w => b.has(w)))) : new Set<string>();
  const heard = ws(said);
  const scores = among.map(o => [...ws(o)].filter(w => !common.has(w) && heard.has(w)).length);
  const best = Math.max(0, ...scores);
  return best > 0 && scores.filter(x => x === best).length === 1 ? among[scores.indexOf(best)] : undefined;
}

/** Is this the answer? By the layer's shape. */
export function isRight(layer: Answerable, given: string[]): boolean {
  if (!given.length) return false;
  switch (layer.shape) {
    case 'choose-one': case 'place-item': return !!given[0] && optionOf(layer, given[0]) === layer.answer[0];
    case 'order': {
      const seq = given.length === 1 ? given[0]!.split(/,|\bthen\b/).map(x => x.trim()).filter(Boolean) : given;
      return seq.length === layer.answer.length && seq.every((g, i) => optionOf(layer, g) === layer.answer[i]);
    }
    case 'match': {
      if (given.length === 1) given = given[0]!.split(',');
      // Each side read as the option or partner it means, however it's worded.
      const sides = [...new Set([...layer.options, ...layer.answer.flatMap(p => p.split('=').map(x => x.trim()))])];
      const read = (p: string) => { const [l, r] = p.split('='); const a = closest(sides, l ?? ''), b = closest(sides, r ?? ''); return a && b ? [a, b].map(norm).sort().join('=') : ''; };
      const want = new Set(layer.answer.map(p => p.split('=').map(norm).sort().join('='))), got = new Set(given.map(read));
      return want.size === got.size && [...want].every(x => got.has(x));
    }
    case 'code': {
      const code = (xs: string[]) => numerals(norm(xs.join(' '))).replace(/\b(times?|rings?|strikes?)\b/g, '').replace(/ /g, '');
      return code(given) === code(layer.answer);
    }
    default: return false;
  }
}

