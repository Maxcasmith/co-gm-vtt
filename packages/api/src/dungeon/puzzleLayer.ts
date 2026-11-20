// One puzzle layer, answer first (Max, 2026-10-29: "can we not just include the answer on input for clues?"). The model
// used to invent the answer and its clues in one breath, and they disagreed (an order two clues contradicted, a code no
// clue led to). Now:
//   1. MECHANISM — the model writes what it is and its options; no answer.
//   2. The ENGINE picks the answer, and the facts that together give it (deriveAnswer): the links of an order, the
//      options a choice rules out, the pairs of a match, a code's digits. The model never chooses the answer.
//   3. CLUES — the model writes one clue per fact, the answer and facts in hand, each carrying only its own.
//   4. SOLVE → REVISE — a player with only the clues must reach the answer; what they found goes back to the clue call
//      (up to three passes). The mechanism and answer never change.
// Nothing of a test case belongs in these prompts (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS").
import { PUZZLE_STAKES, shuffle, type PuzzleDifficulty, type PuzzleShape, type PuzzleStakes } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { focused } from '../utils/llmJson.ts';
import { logDebug } from '../logger.ts';
import type { Skeleton } from './manifestStages.ts';
import { NUMBER_WORDS } from './puzzleAnswer.ts';
import { wardHoles, SILVER_BULLETS_ON } from './puzzleBypass.ts';
import { listOf, puzzleContext, roomsOf, solveLayer, telling, type DraftClue, type DraftLayer, type DraftLink, type Frame, type PuzzleAsk } from './puzzleStage.ts';

const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const strs = (v: unknown): string[] => Array.isArray(v) ? v.flat(2).map(str).filter(Boolean) : [];
const NUMBER = `(?:\\d+|${Object.values(NUMBER_WORDS).flat().join('|')})`;
/** "set the second dial to five", "turn the wheel to 3", "the dial reads two" — and the code stated outright: "the
 * second number of the combination: 1", "the third digit is four". */
const INSTRUCTION = new RegExp(`\\b(?:set|turn|spin|move|put|dial|wheel)\\b[^.;:]{0,40}?\\b(?:to|at|on|reads?)\\s+${NUMBER}\\b|\\b(?:digit|combination|code|keypad|number of the)\\b[^.;]{0,40}?(?:\\bis\\b|:|—|-)\\s*${NUMBER}\\b`, 'i');
const ACTION = /^(?:to\s+)?(?:read|examine|inspect|search|cast|speak|say|force|break|open|pull|push|turn|use|try|take|touch|strike|ring|light|pour|drink|place|insert|look|listen|ask|call|wait|leave|climb|smash)\b/i;
// Plain refusals only — "lies", "empty" or "useless" read as a negative but rarely rule anything out ("the key that lies
// beneath this stone").
const NEGATION = /\b(?:not|never|no|none|isn't|doesn't|won't|cannot|can't|nor|neither|false|wrong|elsewhere|decoy)\b/i;
const ENDS = /\b(?:first|firstly|last|lastly|final|finally|begin|begins|beginning|start|starts|end|ends)\b/i;
const leaks = (m: Mechanism) => !!m.telegraph && (/\b(?:correct|right|true|safe|wrong|incorrect)\b/i.test(m.telegraph) || m.options.some(o => tagsOf(o, m.options).some(w => m.telegraph.toLowerCase().includes(w))));
/** Does an option name the guarded thing ("Red keycard with faint scratches" for "a scratched red keycard")? */
const guardedIn = (o: string, guarded: string) => { const g = guarded.toLowerCase().match(/[a-z]{4,}/g) ?? []; const t = o.toLowerCase(); return g.length > 0 && g.filter(w => t.includes(w.replace(/(ed|s)$/, ''))).length >= Math.min(2, g.length); };
const RELATION = /\b(?:before|after|precedes?|preceding|follows?|following|ahead|behind|then|next|comes?|until|once)\b/i;
const BARE = new RegExp(`^[a-z]+\\s*[-#]?\\s*(?:\\d+|[a-z]|${Object.values(NUMBER_WORDS).flat().join('|')})$`, 'i');
const scrap = (x: string) => /^[[{]|":|\]$|\}$/.test(x);

/** What the mechanism call writes — no answer. `partners` is a match's other side; `parts` a code's digits, each what it
 * stands for. */
export interface Mechanism {
  object: string; spotlight: string;
  options: string[]; partners: string[]; parts: string[];
  optionsAreItems: boolean;
  stakes: PuzzleStakes; penalty: string; telegraph: string;
  effect: 'open' | 'transport';
  key?: { item: string; holder: string };
  yields?: string;
  /** The core only: how it resists the easy ways past — picking, forcing, opening magic — in the fiction (Max: no silver
   * bullets). Told with what the party sees, so the narrator and the Director can hold to it. */
  ward?: string;
}

/** One thing the party must learn; together they give the answer. `tags`: for each thing it's about, the words that
 * name it — a clue must use at least one word of each. */
export interface Fact { text: string; tags: string[][] }

const SHAPE_FIELDS: Record<PuzzleShape, string> = {
  'choose-one': '"options": ["3-5 things to choose among, each named so it can\'t be mistaken for another"],',
  'place-item': '"options": ["3-5 things, one of which belongs in its place, each named so it can\'t be mistaken for another"],',
  order: '"options": ["3-5 things to put in an order, each named so it can\'t be mistaken for another — things with no order of their own (never numbers, months, days, sizes or anything that already runs in a sequence): the order is the builder\'s secret, and the spotlight never hints at it"],',
  match: '"options": ["3-4 things"], "partners": ["as many other things, each to be paired with one of them — different things, never the same names"],',
  code: '"parts": ["3-4 dials, wheels or marks, each written as its name in describing words, a colon, then what its number counts in this place"],',
  'use-key': '',
};

function mechanismPrompt(k: PuzzleAsk, frame: Frame, i: number, before: DraftLayer[]): string {
  const plan = frame.layers[i]!, last = i === frame.layers.length - 1, room = roomsOf(k)[i]!;
  const prev = before.at(-1), next = frame.layers[i + 1];
  const guards = last
    ? k.site.anchor.kind === 'room' ? `It is the mechanism on the door into "${k.site.anchor.room}" ("${frame.seal}"): solving it opens that door.` : `It is a locked container, and inside it lies the guarded thing: ${k.site.anchor.item}.`
    : `It is a locked container; inside it lies what layer ${i + 2} (in "${roomsOf(k)[i + 1]}": ${next!.job}) needs — ${next!.shape === 'use-key' ? 'its key' : next!.shape === 'place-item' ? 'the object it wants set in place' : 'a page, note or other readable thing that helps solve it'}. Name it in "yields". Never the guarded thing itself.`;
  const needs = !prev ? (plan.shape === 'use-key' ? `It opens with a key held by one of these, elsewhere: ${k.site.holders.map(x => `${x.id} (${x.name})`).join(', ')}.` : '')
    : `The party will carry "${prev.yields?.item}" from layer ${i} — ${plan.shape === 'use-key' ? 'it is this layer\'s key' : plan.shape === 'place-item' ? 'it is the object this layer wants set in place: make it one of the options' : 'it will carry one of this layer\'s clues'}.`;
  return `${puzzleContext(k)}
The frame, as the team wrote it: "${frame.title}", made by ${frame.builder}. ${frame.why}
${frame.layers.map((l, x) => `${x + 1}. (${roomsOf(k)[x]}) ${l.role}, ${l.shape}: ${l.job}`).join('\n')}

YOUR JOB: the MECHANISM of layer ${i + 1} — ${plan.role}, ${plan.shape}, in "${room}": ${plan.job}
${guards}
${needs}
Write what it is and what is in front of the party. Do NOT decide the answer or write clues: the game picks the answer, and the next member writes the clues.

Return ONLY JSON:
{
  "object": "what it is, a few words",
  "spotlight": "one sentence: what the party sees at a glance, and what it seems to want — name every option${plan.shape === 'match' ? ' and partner' : ''}",
  ${SHAPE_FIELDS[plan.shape]}
  "optionsAreItems": "true if the options are things the party picks up, false if they are parts of the place (levers, dials, tiles set in the floor)",
  ${last && k.site.anchor.kind === 'room' ? '"effect": "open|transport — opens the door, or carries whoever solves it through",' : ''}
  "stakes": "${PUZZLE_STAKES.join('|')}",
  "penalty": "what a wrong answer does, one sentence",
  "telegraph": "how the danger is shown first, naming no option — required for lethal, '' otherwise",
  ${plan.shape === 'use-key' && !prev ? '"key": {"item": "the key, a few words", "holder": "one id from the list"},' : ''}
  ${!last ? `"yields": "what lies inside for layer ${i + 2}, a few words",` : ''}
  ${plan.role === 'core' && SILVER_BULLETS_ON ? '"ward": "one sentence: what about it, in this place\'s terms, stops it being picked, forced open or opened by magic — so only the answer opens it",' : ''}
}`;
}

export function checkMechanism(plan: Frame['layers'][number], s: Skeleton, link?: DraftLink, next?: PuzzleShape, guarded?: string) {
  const holderId = (v: string) => s.creatures.find(x => x.id === v || x.name?.toLowerCase() === v.toLowerCase())?.id ?? '';
  return (raw: unknown): Mechanism | string => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const key = r.key && typeof r.key === 'object' ? { item: str((r.key as Record<string, unknown>).item), holder: holderId(str((r.key as Record<string, unknown>).holder)) } : undefined;
    const m: Mechanism = {
      object: str(r.object), spotlight: str(r.spotlight),
      options: listOf(r.options, plan.shape), partners: listOf(r.partners, plan.shape), parts: listOf(r.parts, plan.shape),
      optionsAreItems: r.optionsAreItems === true || r.optionsAreItems === 'true',
      stakes: (PUZZLE_STAKES as readonly string[]).includes(str(r.stakes)) ? str(r.stakes) as PuzzleStakes : 'none',
      penalty: str(r.penalty), telegraph: str(r.telegraph),
      effect: str(r.effect) === 'transport' ? 'transport' : 'open',
      ...(plan.shape === 'use-key' && !link && key?.item ? { key } : {}),
      ...(next && str(r.yields) ? { yields: str(r.yields) } : {}),
      ...(plan.role === 'core' && str(r.ward) ? { ward: str(r.ward) } : {}),
    };
    // A warning shows the danger — never which one is safe ("the correct one has no scorch"), nor when they're right
    // ("glows when the correct one is placed": trial and error). Only a deadly puzzle needs one: elsewhere a leaking one
    // is simply dropped.
    if (m.stakes !== 'lethal' && leaks(m)) m.telegraph = '';
    // A handed-on object is one of the options, whatever the model wrote.
    if (link && plan.shape === 'place-item' && !m.options.includes(link.item)) m.options = [...m.options, link.item];
    const n = (xs: string[]) => new Set(xs.map(x => x.toLowerCase())).size;
    const gaps = [
      (!m.object || !m.spotlight) && 'Write its "object" and "spotlight".',
      [...m.options, ...m.partners, ...m.parts].some(scrap) && 'Write every option as plain words — no brackets or quotes inside.',
      // A name, not a sentence: short enough for a clue to say ("Bound by oath\" etched near the spiraling glyph").
      [...m.options, ...m.partners].some(o => o.length > 60 || /["“”]/.test(o)) && 'Each option and partner is a short name — a few words, no quotes.',
      // What the party sees names every option — "three slabs" over five, or a combination lock over an order, is a
      // description of some other puzzle.
      m.options.length > 0 && m.options.some(o => !tagsOf(o, m.options).some(w => m.spotlight.toLowerCase().includes(w))) && 'The "spotlight" names every option, as what they are.',
      // Options told apart by what they are, not by a letter or number tacked on ("Stone tile with rune A / B / C" leaves a
      // clue nothing to name).
      m.options.length > 1 && m.options.some(o => !/[a-z]{3,}/.test(telling(o, m.options))) && 'The options must differ by what they are — never only by a letter or number.',
      // The guarded thing lies inside the last lock — never one of the choices in front of the party.
      guarded && m.options.some(o => guardedIn(o, guarded)) && `The guarded thing (${guarded}) lies inside — it is never one of the options.`,
      // Things in front of the party, never what they might do ("cast a spell", "force the lid" — 20b made a menu of actions).
      m.options.some(o => ACTION.test(o)) && 'Each option is a thing in front of the party — never something they might do.',
      // Named in words a clue can use — never a bare label ("slot 2", "rune A") or a symbol on its own.
      [...m.options, ...m.partners, ...m.parts.map(p => p.split(':')[0]!)].some(o => !/[a-z]{3,}/i.test(o) || BARE.test(o.trim())) && 'Name every option, partner and part in words that describe it — never a bare label, number or symbol.',
      ['choose-one', 'place-item', 'order'].includes(plan.shape) && (m.options.length < 3 || m.options.length > 5 || n(m.options) !== m.options.length) && 'Give 3-5 different "options".',
      plan.shape === 'match' && (m.options.length < 3 || m.options.length > 4 || m.partners.length !== m.options.length || n([...m.options, ...m.partners]) !== m.options.length * 2) && 'Give 3-4 "options" and as many different "partners".',
      plan.shape === 'match' && m.options.some(o => m.partners.some(p => telling(o, m.options) && telling(o, m.options) === telling(p, m.partners))) && 'Each partner is a different thing from the options, not the same name.',
      // No pairing of its own: the game picks the pairs, so an option and a partner that share a mark ("barrel-marked
      // token" and "bench marked with a barrel") make the fiction contradict the answer (deepseek-flash, 2026-10-29).
      plan.shape === 'match' && m.options.some(o => m.partners.some(p => tagsOf(o, m.options).some(w => tagsOf(p, m.partners).includes(w)))) && 'No option may share a mark or word with a partner — which goes with which is the builder\'s secret, never obvious from the names.',
      plan.shape === 'code' && (m.parts.length < 3 || m.parts.length > 4) && 'Give 3-4 "parts", each saying what its number stands for.',
      plan.shape === 'use-key' && !link && (!m.key?.item || !m.key.holder) && 'Its "key" needs an "item" and a "holder" from the list.',
      // What the party sees at a glance never says who holds the key — that's the hint ladder's last rung, and a lock
      // seen in one room named a holder standing in another as if they were there.
      m.key?.holder && (() => { const who = s.creatures.find(x => x.id === m.key!.holder)?.name?.toLowerCase(); return !!who && who.split(/\s+/).some(w => w.length > 2 && new RegExp(`\\b${w}\\b`).test(m.spotlight.toLowerCase())); })() && 'The "spotlight" is only what is in front of the party — never who holds the key or where it is.',
      // Its key is never the guarded thing — that lies in the last lock (20b gave the vault key to the first gate).
      guarded && m.key?.item && guardedIn(m.key.item, guarded) && `Its key can't be ${guarded} — that lies in the last lock only. Name a different key.`,
      m.stakes === 'lethal' && !m.telegraph && 'It is lethal: write its "telegraph".',
      m.stakes === 'lethal' && leaks(m) && 'The "telegraph" shows only the danger — never which option is safe, nor a sign of when a choice is right or wrong.',
      next && !m.yields && 'Name what it "yields" for the next layer.',
      // No silver bullet (Max): the core says how it holds against picking, forcing and opening magic. Orphaned for the
      // trial (SILVER_BULLETS_ON, puzzleBypass.ts).
      SILVER_BULLETS_ON && plan.role === 'core' && !m.ward && 'Write its "ward": how it resists being picked, forced or opened by magic.',
      guarded && m.yields && (m.yields.toLowerCase().includes(guarded.toLowerCase().replace(/^(a|an|the)\s+/, '')) || guarded.toLowerCase().includes(m.yields.toLowerCase().replace(/^(a|an|the)\s+/, ''))) && `It can't yield ${guarded} — that lies in the last lock only.`,
    ].filter((x): x is string => !!x);
    return gaps.length ? gaps.join(' ') : m;
  };
}

/** The words that tell a thing from its siblings — what a clue about it must name. */
const FILLER = new Set(['with', 'and', 'from', 'into', 'that', 'this', 'for', 'its', 'the', 'one', 'set', 'made', 'bearing', 'marked']);
const tagsOf = (x: string, among: string[]) => {
  const pick = (s: string) => s.split(/\s+/).filter(w => w.length > 2 && !FILLER.has(w));
  const own = pick(telling(x, among));
  return own.length ? own : pick(x.toLowerCase()).length ? pick(x.toLowerCase()) : [x.toLowerCase()];
};

/** The answer, and the facts that together give it — the engine's, never the model's. Each fact alone gives only part. */
export function deriveAnswer(shape: PuzzleShape, m: Mechanism, link: DraftLink | undefined, roll: () => number = Math.random): { answer: string[]; facts: Fact[] } {
  switch (shape) {
    case 'choose-one': case 'place-item': {
      // A handed-on object is the answer; otherwise any one. Each wrong one is ruled out by its own fact.
      const right = shape === 'place-item' && link ? link.item : m.options[Math.floor(roll() * m.options.length)]!;
      return { answer: [right], facts: m.options.filter(o => o !== right).map(o => ({ text: `"${o}" is not the one`, tags: [tagsOf(o, m.options)] })) };
    }
    case 'order': {
      const seq = shuffle(m.options, roll);
      return { answer: seq, facts: seq.slice(1).map((o, i) => ({ text: `"${seq[i]}" comes directly before "${o}"`, tags: [tagsOf(seq[i]!, m.options), tagsOf(o, m.options)] })) };
    }
    case 'match': {
      const partners = shuffle(m.partners, roll);
      const answer = m.options.map((o, i) => `${o}=${partners[i]}`);
      return { answer, facts: m.options.map((o, i) => ({ text: `"${o}" goes with "${partners[i]}"`, tags: [tagsOf(o, m.options), tagsOf(partners[i]!, m.partners)] })) };
    }
    case 'code': {
      const digits = m.parts.map(() => 1 + Math.floor(roll() * 9));
      // Each digit's clue names its mark as well as its number, or a player can't tell which dial it is for.
      const marks = m.parts.map(p => p.split(':')[0]!.trim());
      return { answer: [digits.join(' ')], facts: m.parts.map((p, i) => ({ text: `${p}: ${digits[i]}`, tags: [tagsOf(marks[i]!, marks), [String(digits[i])]] })) };
    }
    default: return { answer: [], facts: [] };
  }
}

const HOW: Record<PuzzleDifficulty, string> = {
  easy: 'plainly — a player sees what it means at once',
  medium: 'in the writer\'s own terms — a player has to see which option or part it is about, and what it says about it',
  hard: 'slant — a player has to make one step of their own (a name for a name, a count to take, a date to read) to see what it says',
};

/** One clue: a single fact in the voice of whoever wrote it — its own small call, so it can't leak another fact or
 * skip one (20b at low reasoning, asked for every clue at once, dropped facts and folded them together most tries). */
function factCluePrompt(k: PuzzleAsk, frame: Frame, i: number, m: Mechanism, fact: Fact, carried: boolean, feedback = '', hideRoom = ''): string {
  const room = roomsOf(k)[i]!;
  return `${puzzleContext(k)}
The frame: "${frame.title}", made by ${frame.builder}. ${frame.why}
The puzzle: ${m.object}, in "${room}" — ${m.spotlight}

YOUR JOB: ONE clue. It carries exactly this, and nothing else about the puzzle: ${fact.text}.
Add nothing beyond it: nothing about the other ${frame.layers[i]!.shape === 'code' ? 'marks or numbers' : 'options'}, no order or pairing of your own, and never which one is right — other clues carry the rest, and anything you add may contradict them.
Tell it ${HOW[k.difficulty]}. It is a readable thing of this place — a note, a page, an inscription, a ledger line, a carving copied out — in the voice of whoever wrote it, and it names what it is about.${k.c && frame.layers[i]!.shape === 'code' ? ' The number comes only through the thing it counts, dates or measures ("<how many of something there are>"), never as an instruction ("set <a dial> to <a number>"), and no other number is in it.' : ''}${carried ? ' It is a page the party finds in another puzzle\'s container and carries here.' : ` It is hidden in "${hideRoom}", away from the puzzle — "hidden" says where in that room, and names no other room.`}${feedback}

A text that runs to more than one page (a journal, a book, a letter of several sheets) marks each page turn in "text" with a line of just "---"; a short one has none.

Return ONLY JSON: {"title": "what it is, a few words", "text": "its full text"${carried ? '' : ', "hidden": "where it is tucked, a short phrase"'}}`;
}

/** One clue, held to its fact: it names what the fact is about, and a code's number is never an instruction. (It can't
 * carry another fact: its call is only ever told its own.) */
export function checkFactClue(shape: PuzzleShape, fact: Fact, difficulty: PuzzleDifficulty) {
  const says = (t: string, tag: string) => t.includes(tag) || (/^\d+$/.test(tag) && (NUMBER_WORDS[tag] ?? []).some(w => t.includes(w)));
  const has = (text: string, groups: string[][]) => { const t = text.toLowerCase(); return groups.every(g => g.some(tag => says(t, tag))); };
  return (raw: unknown): { title: string; text: string; hidden: string } | string => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const c = { title: str(r.title), text: str(r.text), hidden: str(r.hidden) };
    const gaps = [
      (!c.title || !c.text) && 'Write its "title" and "text".',
      // Hard clues may make the player take a step (a count to take): a code's digit needn't be written out.
      c.text && !(difficulty === 'hard' && shape === 'code') && !has(c.text, fact.tags) && `It must name what it's about (${fact.tags.map(g => g.join(' / ')).join(' and ')}).`,
      // A code's number comes only through what it counts — never "set the dial to five".
      shape === 'code' && INSTRUCTION.test(c.text) && 'Never say what to set — give the number only through the thing it counts.',
      // Ruling one out has to rule it out (20b wrote one that only praised what it was meant to rule out).
      (shape === 'choose-one' || shape === 'place-item') && !NEGATION.test(c.text) && 'It must plainly rule that one out — say it is not the one.',
      // A link is only "this comes right before that" — "first the gear" read as where the whole order starts.
      shape === 'order' && ENDS.test(c.text) && 'Say only that one comes right before the other — never "first", "last" or where the order starts or ends.',
      // A link says how the two stand — two names one after the other is no order (20b listed them).
      shape === 'order' && !RELATION.test(c.text) && 'Say how the two stand: that one comes right before (or after) the other.',
    ].filter((x): x is string => !!x);
    return gaps.length ? gaps.join(' ') : c;
  };
}

/** What lies with the puzzle: what the mechanism wants, by its shape — the engine's, so it never carries the answer. */
function puzzleNote(shape: PuzzleShape, m: Mechanism): DraftClue {
  const want: Record<PuzzleShape, string> = {
    'choose-one': 'Only one of these is true. Choose it, and it opens.',
    'place-item': 'Set the one that belongs in its place, and it opens.',
    order: 'Set them in their right order, and it opens.',
    match: 'Pair each with its own, and it opens.',
    code: 'Bring each mark to its number, and it opens.',
    'use-key': 'It opens to its own key.',
  };
  return { title: `Inscription on the ${m.object.replace(/^(a|an|the)\s+/i, '')}`, text: `${want[shape]}${m.stakes === 'lethal' && m.telegraph ? ` ${m.telegraph}` : ''}`, hidden: '', withPuzzle: true };
}

/** The hint ladder, from the facts — the engine's (Max: a clue at a time, increasingly direct, the answer last). */
function hintsFor(facts: Fact[], answer: string[], holder?: string): string[] {
  if (!facts.length) return ['It wants a particular key.', 'Someone in this place carries it.', holder ? `${holder} keeps it.` : 'Search the rooms nearby.'];
  return ['Every clue around this place tells one part of it — put them together.', ...facts.slice(0, 2).map(f => `One part: ${f.text}.`), `The answer: ${answer.join(', ')}.`];
}

/** Writes one layer answer-first, then solves and revises its clues. Null when it can't be made to work. The layer
 * before gets the carried page's text (its "yields"). */
export async function writeLayer(k: PuzzleAsk, frame: Frame, i: number, before: DraftLayer[], s: Skeleton, a: StoryProviderAdapter, solver: StoryProviderAdapter, onToken: (t: string) => void, guarded?: string, clueWriter: StoryProviderAdapter = a): Promise<DraftLayer | null> {
  const plan = frame.layers[i]!, prev = before.at(-1), link = prev?.yields;
  // The core's ward is checked against the party's own silver bullets (puzzleBypass.ts); one that lets any through is
  // written again, told which. Orphaned for the trial (SILVER_BULLETS_ON): no ward is asked for, so this breaks at once. ponytail: one rewrite — a second hole is left to the Director, who logs it as silver.
  let m: Mechanism | null = null, holes: string[] = [];
  for (let pass = 1; pass <= 2; pass++) {
    const told = holes.length ? `\n\nYour last "ward" let these straight through — write one that stops each of them: ${holes.join('; ')}` : '';
    m = await focused(`manifest puzzle layer ${i + 1} mechanism`, a, onToken, mechanismPrompt(k, frame, i, before) + told, checkMechanism(plan, s, link, frame.layers[i + 1]?.shape, guarded), 3);
    if (!SILVER_BULLETS_ON || !m?.ward) break;
    holes = await wardHoles(m.spotlight, m.ward, k.threats, solver);
    if (!holes.length) break;
    logDebug(`[puzzle] layer ${i + 1} ward lets through: ${holes.join('; ')}`);
  }
  if (!m) return null;
  const { answer, facts } = deriveAnswer(plan.shape, m, link);
  const holder = m.key ? s.creatures.find(x => x.id === m.key!.holder)?.name : undefined;
  const base = (clues: DraftClue[]): DraftLayer => ({
    role: plan.role, shape: plan.shape, room: roomsOf(k)[i]!, object: m.object, spotlight: m.ward ? `${m.spotlight} ${m.ward}` : m.spotlight,
    options: m.options, optionsAreItems: m.optionsAreItems, answer: plan.shape === 'use-key' ? [link?.item ?? m.key?.item ?? ''] : answer,
    effect: m.effect, stakes: m.stakes, penalty: m.penalty, telegraph: m.telegraph, hints: hintsFor(facts, answer, holder),
    ...(m.key ? { key: m.key } : {}), ...(m.yields ? { yields: { item: m.yields } } : {}), clues: [puzzleNote(plan.shape, m), ...clues],
  });
  if (!facts.length) return base([]);
  // Where each hidden clue lies, chosen before it's written: rooms reached first, none a puzzle's own, spread across them.
  const puzzleRooms = new Set(roomsOf(k));
  const away = k.site.near.filter(r => !puzzleRooms.has(r));
  const hideIn = away.length ? away : k.site.near;
  const hideAt = (x: number) => hideIn[(i + x) % hideIn.length]!;
  // The page the party carries from the puzzle before carries the first fact (when it's a page, not a key or object).
  const page = !!link?.item && !['use-key', 'place-item'].includes(plan.shape);
  let feedback = '';
  for (let pass = 1; pass <= 3; pass++) {
    const written = await Promise.all(facts.map((f, x) => focused(`manifest puzzle layer ${i + 1} clue ${x + 1}`, clueWriter, onToken,
      factCluePrompt(k, frame, i, m, f, page && x === 0, feedback, hideAt(x)), checkFactClue(plan.shape, f, k.difficulty), 3)));
    if (written.some(w => !w)) { logDebug(`[puzzle] layer ${i + 1}: a clue couldn't be written`); return null; }
    const clues: DraftClue[] = written.map((w, x) => ({ title: w!.title, text: w!.text, hidden: w!.hidden, withPuzzle: false, room: hideAt(x) }));
    const carried = page ? clues.shift()!.text : undefined;
    const layer = base(clues);
    const verdict = await solveLayer(solver, layer, carried && link ? { item: link.item, text: carried } : link, k.difficulty);
    if (verdict.ok) {
      if (carried && prev?.yields) prev.yields.text = carried;
      return layer;
    }
    logDebug(`[puzzle] layer ${i + 1} pass ${pass} failed the solver: ${verdict.why}${verdict.suggestions.length ? ` | suggestions: ${verdict.suggestions.join(' / ')}` : ''}`);
    feedback = `\n\nA player who tried the whole puzzle found: ${verdict.why}${verdict.suggestions.length ? ` Suggestions: ${verdict.suggestions.join(' ')}` : ''} Write this one clue so it plays its part clearly.`;
  }
  return null;
}
