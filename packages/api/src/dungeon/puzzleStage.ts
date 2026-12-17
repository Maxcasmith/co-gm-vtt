// The dungeon's puzzles (Max, 2026-10-29) — Planning VDM, after placement, when the rooms and who's in them are known.
// A puzzle is here because it stands between the party and something a story thread needs (the anchor —
// puzzleAnchor.ts), and someone of this place put it there to keep that thing from intruders. Layered the Silent Hill
// way: up to three puzzles in different rooms, all there at once; solving one gives what another needs (a key, an
// object to set in place, a page that explains it), and the last guards the anchor.
// Written as a frame call (who made it, why, the plan of its layers), then one call per layer in solve order, each
// checked on its own — a retry redoes one layer, never the rest. puzzlePlace.ts puts them into the rooms.
// Nothing of a test case belongs in these prompts (CLAUDE.md, "DON'T OVERTRAIN THE PROMPTS").
import { PUZZLE_DIFFICULTY, PUZZLE_SHAPES, type PuzzleDifficulty, type PuzzleShape, type PuzzleStakes, type PuzzleTemplate } from 'shared';
import { getFeatureProviderOr, type StoryProviderAdapter } from '../providers/index.ts';
import { getConfig, listCharacters, readPuzzleTemplates } from '../storage.ts';
import { partyKit, partySilverBullets, silverBulletLog, SILVER_BULLETS_ON } from './puzzleBypass.ts';
import { focused, parseLlmJson } from '../utils/llmJson.ts';
import { aiOnFor } from '../coGm/gate.ts';
import { logDebug } from '../logger.ts';
import { stageContext, type DoorPlan, type Placement, type PlanRoom, type Skeleton, type StageContext, type PhaseDesign } from './manifestStages.ts';
import { gamePuzzles, markPuzzleUsed } from './puzzlePool.ts';
import { NUMBER_WORDS, isRight } from './puzzleAnswer.ts';
import { anchorLine, pickAnchor, puzzleSite, type PuzzleSite } from './puzzleAnchor.ts';
import { writeLayer } from './puzzleLayer.ts';

/** `room`: where a hidden clue lies — the engine's choice, made before the clue is written so its text names the right
 * place (a clue said "in the chapel" and was placed in the hall). */
export interface DraftClue { title: string; text: string; hidden: string; withPuzzle: boolean; room?: string }
/** What one puzzle hands on to the next: a key, an object to set in place, or a page the next one is read by. */
export interface DraftLink { item: string; text?: string }
export interface DraftLayer {
  role: 'core' | 'gate'; shape: PuzzleShape;
  /** The room it stands in (the engine's choice, puzzleAnchor.ts). */
  room: string;
  /** What the party sees: a locked container, or (a sealed room's last puzzle) the mechanism on its door. */
  object: string;
  spotlight: string;
  options: string[];
  /** Options the party picks up and uses (vials, tiles), or parts of the place (levers, dials). */
  optionsAreItems: boolean;
  answer: string[];
  effect: 'open' | 'transport';
  stakes: PuzzleStakes; penalty: string; telegraph: string;
  hints: string[];
  /** A first-puzzle use-key's key and who holds it. */
  key?: { item: string; holder: string };
  /** Every puzzle but the last: what lies inside for the next one. */
  yields?: DraftLink;
  clues: DraftClue[];
}
export interface PuzzleDraft { templateId?: string; title: string; builder: string; why: string; seal: string; layers: DraftLayer[] }

const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const strs = (v: unknown): string[] => Array.isArray(v) ? v.flat(2).map(str).filter(Boolean) : [];
/** A layer's options or answer, however the model shaped them: a plain list; an object keyed by shape
 * ({"order": [...], "code": "..."} — the layer's own shape wins); {"type": ..., "items": [...]}; or a list with a shape
 * name or "shape:" prefix in it (["code", "3"], "place-item: Curtain"). Seen on 20b's riddle layers, 2026-10-29. */
export function listOf(v: unknown, shape: PuzzleShape): string[] {
  const unwrap = (x: unknown): unknown[] => {
    if (Array.isArray(x)) return x.flatMap(unwrap);
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      return unwrap(o[shape] ?? o.items ?? o.answer ?? o.options ?? Object.values(o).find(y => Array.isArray(y)) ?? Object.values(o).filter(y => typeof y === 'string' && !(PUZZLE_SHAPES as readonly string[]).includes(y)));
    }
    return [x];
  };
  return unwrap(v).map(str)
    .map(x => x.replace(new RegExp(`^(${PUZZLE_SHAPES.join('|')})\\s*:\\s*`, 'i'), '').replace(/^['"]|['"]$/g, '').trim())
    .filter(x => x && !(PUZZLE_SHAPES as readonly string[]).includes(x.toLowerCase()));
}

const words = (s: string) => new Set((s.toLowerCase().match(/[a-z]{3,}|\d+/g) ?? []).flatMap(w => [w, ...NUMBER_WORDS[w] ?? [], ...Object.entries(NUMBER_WORDS).filter(([, ws]) => ws.includes(w)).map(([n]) => n)]).filter(w => w.length > 3 || /\d/.test(w) || Object.values(NUMBER_WORDS).some(ws => ws.includes(w))));
const overlaps = (a: string, b: string) => { const w = words(b); return [...words(a)].some(x => w.has(x)); };
/** What tells one option from the rest: its words, less the ones every option shares ("Plaque of Dawn" → "dawn"). */
export function telling(text: string, options: string[]): string {
  // Hyphens split words too: "Plaque-Water" tells by "water".
  const shared = options.length > 1 ? options.map(o => new Set(o.toLowerCase().match(/[a-z0-9']+/g) ?? [])).reduce((a, b) => new Set([...a].filter(x => b.has(x)))) : new Set<string>();
  return (text.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter(w => !shared.has(w) && !['a', 'an', 'the', 'of'].includes(w)).join(' ');
}

/** How many layers, weighted by difficulty. */
export function layerCount(d: PuzzleDifficulty, roll = Math.random()): number {
  const w = PUZZLE_DIFFICULTY[d].layerWeights, total = w.reduce((a, b) => a + b, 0);
  let at = roll * total;
  for (let i = 0; i < w.length; i++) { at -= w[i]!; if (at < 0) return i + 1; }
  return w.length;
}

/** What every puzzle call is told — the same bytes for the frame and each layer, so they cache. */
export interface PuzzleAsk { c: StageContext; s: Skeleton; phase?: PhaseDesign; site: PuzzleSite; n: number; difficulty: PuzzleDifficulty; template?: PuzzleTemplate; threats: string[]; silver: string[]; plan?: PlannedLayer[] }

/** A layer's role and shape — the template's, or the engine's (planLayers): the model writes what it is, not which. */
export interface PlannedLayer { role: 'core' | 'gate'; shape: PuzzleShape }
/** Shapes that make the party think — the core is always one. */
const THINKING: PuzzleShape[] = ['choose-one', 'order', 'match', 'code'];

/** An invented puzzle's layers, chosen by the engine (20b, left to choose, made a key-fetch or "set down what you were
 * handed" the core in most frames): the last is the core, a thinking shape; a first gate fetches a guarded key half the
 * time when someone can hold it; every shape differs from its neighbour's. */
export function planLayers(n: number, holders: boolean, roll: () => number = Math.random): PlannedLayer[] {
  const pick = (from: PuzzleShape[], not?: PuzzleShape) => { const xs = from.filter(x => x !== not); return xs[Math.floor(roll() * xs.length)]!; };
  const out: PlannedLayer[] = [];
  for (let i = 0; i < n; i++) {
    const last = i === n - 1, prev = out[i - 1]?.shape;
    if (last) out.push({ role: 'core', shape: pick(THINKING, prev) });
    else if (i === 0 && holders && roll() < 0.5) out.push({ role: 'gate', shape: 'use-key' });
    else out.push({ role: 'gate', shape: pick([...THINKING, 'place-item'], prev) });
  }
  return out;
}

/** The rooms each layer stands in, in solve order. */
export const roomsOf = (k: Pick<PuzzleAsk, 'site' | 'n'>) => [...k.site.nodeRooms.slice(0, k.n - 1), k.site.finalRoom];

export function puzzleContext(k: PuzzleAsk): string {
  const { site, difficulty } = k;
  const rooms = roomsOf(k);
  return `${stageContext(k.c)}
The story beneath this place:
${k.s.threads.map(t => `- ${t.name}: ${t.premise}`).join('\n')}
${k.phase ? `The puzzle-or-roleplay phase, as designed: ${k.phase.concept} ${k.phase.plays}\n` : ''}
The team is writing this place's puzzle. It exists to keep this from whoever comes: ${anchorLine(site.anchor)}
It has ${k.n} layer${k.n > 1 ? 's' : ''} — ${k.n > 1 ? `separate puzzles in different rooms (${rooms.map((r, i) => `${i + 1}: "${r}"`).join(', ')}), all there from the start. Solving each one gives what the next needs; the last` : `one puzzle in "${rooms[0]}"; it`} guards ${site.anchor.kind === 'room' ? 'that door' : 'the thing itself, locked inside it'}.
Difficulty: ${difficulty} — ${difficulty === 'easy' ? 'a short chain of reasoning, clues that all but say it' : difficulty === 'hard' ? 'clues that must be put together, no single one gives it away' : 'two or three clues to put together'}.

What makes it good:
- Why is it here, and who put it here? Someone of this place and its story set it to keep the guarded thing from intruders, and it is the kind of thing they would make. Nothing out of place.
- It is an obstacle to the goal: the party can't simply walk from where they are to what they need.
- It starts before it starts: most clues are found in other rooms before anyone knows what they mean. Each clue is something readable (a note, a page, a ledger, an inscription copied out) — its text written in full, in the voice of whoever wrote it.
- Clear before clever: the moment the party looks at it, the mechanism is plain. One clue lies with the puzzle itself, so they know at once what the others they find mean.
${SILVER_BULLETS_ON ? `- No silver bullet: the core cannot be got past by one easy ability or spell — answer that in the fiction (a ward, a seal that only answers to the right thing).${k.threats.length ? ` This party's own easy ways past, which it must hold against: ${k.threats.join('; ')}.` : ''}${k.silver.length ? ` Past puzzles in this campaign were bypassed like this — make sure this one can't be: ${k.silver.join('; ')}.` : ''}\n` : ''}- Stakes: a wrong answer costs something. "lethal" only with a "telegraph" — how the danger is shown plainly before anyone risks it (a warning written on it, a body that tried, a clue that says what the wrong ones do).
- Solvable: somewhere in a layer's clues, name its answer or what sets it apart, in the same words the answer uses.
- Help: 3-4 hints, each more direct than the last; the last all but gives the answer.
`;
}

export interface Frame { title: string; builder: string; why: string; seal: string; layers: { role: 'core' | 'gate'; shape: PuzzleShape; job: string }[] }

function framePrompt(k: PuzzleAsk): string {
  const plan = k.template
    ? `Dress THIS puzzle (keep each layer's role, shape and job; change only what it looks like, so it belongs here):\nWho would build it: ${k.template.builderRole}\n${k.template.layers.slice(0, k.n).map((l, i) => `${i + 1}. ${l.role}, ${l.shape}: ${l.function}`).join('\n')}`
    : `Invent it, to this plan (the role and shape of each layer are set; you write what each one asks):\n${(k.plan ?? []).map((l, i) => `${i + 1}. ${l.role}, ${l.shape}`).join('\n')}`;
  return `${puzzleContext(k)}
YOUR JOB: the puzzle's frame — who made it, why, and the plan of its layers. The next members write each layer in full.
${plan}

Return ONLY JSON:
{
  "title": "2-5 words",
  "builder": "who made it, in this place's terms — whoever wants the guarded thing kept from intruders${k.site.kept.length ? `; never ${k.site.kept.join(' or ')}, who it is kept from` : ''}",
  "why": "one sentence: why they set it here to guard ${k.site.anchor.kind === 'room' ? `the way into ${k.site.anchor.room}` : k.site.anchor.item} — that thing, by name, nothing else",
  ${k.site.anchor.kind === 'room' ? '"seal": "what holds that door shut — 2-5 words",' : ''}
  "layers": [{ "role": "core|gate", "shape": "${PUZZLE_SHAPES.join('|')}", "job": "one sentence: what this layer asks of the party, in this place's terms" }]
}`;
}

export function checkFrame(k: Pick<PuzzleAsk, 'n' | 'site' | 'template' | 'plan'>) {
  return (raw: unknown): Frame | string => {
    const r = (raw ?? {}) as Record<string, unknown>;
    let layers = (Array.isArray(r.layers) ? r.layers as Record<string, unknown>[] : []).map((l, i) => {
      const t = k.template?.layers[i] ?? k.plan?.[i];
      return {
        role: (t?.role ?? (str(l.role) === 'core' ? 'core' : 'gate')) as 'core' | 'gate',
        shape: t?.shape ?? ((PUZZLE_SHAPES as readonly string[]).includes(str(l.shape)) ? str(l.shape) as PuzzleShape : 'choose-one'),
        job: str(l.job) || (t && 'function' in t ? String(t.function) : ''),
      };
    });
    // Too many (20b wrote 2-3 when asked for 1, three times running): keep the core and the gates nearest before it.
    const core = layers.findIndex(l => l.role === 'core');
    if (layers.length > k.n && core >= 0) layers = layers.slice(Math.max(0, core - k.n + 1), core + 1).slice(-k.n);
    const gaps = [
      layers.length !== k.n && `Write exactly ${k.n} layer${k.n > 1 ? 's' : ''}.`,
      layers.filter(l => l.role === 'core').length !== 1 && 'Exactly one layer is the "core".',
      // The core is the thinking; fetching a key is a gate's job.
      !k.template && layers.some(l => l.role === 'core' && l.shape === 'use-key') && 'The core is never "use-key" — it is the real thinking; a key is a gate.',
      // Setting in place what the layer before handed over is no thinking at all (20b's sample runs).
      !k.template && layers.some((l, i) => i > 0 && l.role === 'core' && l.shape === 'place-item') && 'A core after the first layer is never "place-item" — setting down what was handed over is no puzzle.',
      !k.site.holders.length && layers[0]?.shape === 'use-key' && 'The first layer can\'t be "use-key": nobody here can hold its key.',
      layers.some(l => !l.job) && 'Give every layer its "job".',
      !str(r.builder) && 'Say who built it ("builder").',
      !str(r.why) && 'Say why they set it here ("why").',
      // Who built it is whoever wants it kept — never who it's kept from (20b made the captive the builder).
      k.site.kept.some(n => str(r.builder).toLowerCase().includes(n.toLowerCase().replace(/^(the|a|an)\s+/, ''))) && `The builder is never ${k.site.kept.join(' or ')} — the puzzle keeps the party from them.`,
      // Why is about what it guards, not another strand of the story (20b's whys named a different thread's relic).
      str(r.why) && !overlaps(k.site.anchor.kind === 'room' ? k.site.anchor.room : k.site.anchor.item, str(r.why)) && `The "why" is about what it guards — ${k.site.anchor.kind === 'room' ? `the way into ${k.site.anchor.room}` : k.site.anchor.item} — by name.`,
      k.site.anchor.kind === 'room' && !str(r.seal) && 'Write the "seal".',
    ].filter((x): x is string => !!x);
    return gaps.length ? gaps.join(' ') : { title: str(r.title) || 'A puzzle', builder: str(r.builder), why: str(r.why), seal: str(r.seal), layers };
  };
}

/** What a player solving it has: what they see, its options, its clues and the page they carry — never the answer. */
function solverPrompt(l: DraftLayer, link?: DraftLink): string {
  const how = l.shape === 'choose-one' || l.shape === 'place-item' ? 'the one right option, word for word'
    : l.shape === 'order' ? 'every option, in the right order, word for word' : l.shape === 'match' ? '"option=partner" pairs, one per option' : 'the code exactly';
  // Only a lethal puzzle must be warned, and plainly (Max).
  const danger = l.stakes === 'lethal' ? `\nThe warning shown before anyone tries: ${l.telegraph || '(none)'}\nWhat a wrong answer really does: ${l.penalty}` : '';
  return `You are a player in a tabletop game, solving a puzzle from only what you have found. Work it out step by step from the clues alone — check every number and name in them. Clues may only rule things out: what is left when every other is ruled out is the answer. If they don't lead to one answer for certain, say so.
The puzzle: ${l.spotlight}${l.options.length ? `\nIts options: ${l.options.join('; ')}` : ''}
Clues found:
${[...l.clues.map(c => `- "${c.title}": ${c.text}`), ...(link?.text ? [`- "${link.item}": ${link.text}`] : [])].join('\n') || '- (none)'}${danger}

Then judge it as a puzzle: does any single clue (or what's in front of you) give the whole answer away with nothing to work out?

Return ONLY JSON: {"answer": [${how}], "certain": true, "reasoning": "one or two sentences: how the clues give it", "giveaway": false${danger ? ', "warned": "true if the warning plainly tells a player that what really happens could happen, false otherwise"' : ''}, "suggestions": ["up to 3 concrete changes — which clue or option, and what to write instead — so a player can work it out for certain, and has to think to do so"]}`;
}

export interface SolverVerdict { ok: boolean; why: string; suggestions: string[] }

/** Can a player with only the clues solve it — and does its warning warn of what really happens? Puzzles that pass every
 * word check can still be nonsense (20b: "the middle digit of 73, 79 and 81" gave 739). A key or a handed-on object
 * needs no solving. */
export async function solveLayer(solver: StoryProviderAdapter, l: DraftLayer, link?: DraftLink, difficulty: PuzzleDifficulty = 'medium'): Promise<SolverVerdict> {
  if (l.shape === 'use-key' || (l.shape === 'place-item' && link)) return { ok: true, why: '', suggestions: [] };
  try {
    const r = parseLlmJson<Record<string, unknown>>((await solver.complete(solverPrompt(l, link))).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    let answer = listOf(r.answer, l.shape);
    // A match written as a list, not pairs (20b: "A, I, B, V" or one partner per option in order): read it as pairs.
    if (l.shape === 'match' && answer.length && !answer.some(x => x.includes('='))) {
      answer = answer.length === l.options.length ? l.options.map((o, i) => `${o}=${answer[i]}`)
        : answer.length === l.options.length * 2 ? l.options.map((_, i) => `${answer[2 * i]}=${answer[2 * i + 1]}`) : answer;
    }
    const reasoning = str(r.reasoning);
    const right = r.certain !== false && isRight(l, answer);
    const warned = l.stakes !== 'lethal' || !('warned' in r) || r.warned === true || r.warned === 'true';
    // Too easy: above easy, one clue that gives it all away is no trial (Max: puzzles trial the players).
    const giveaway = difficulty !== 'easy' && (r.giveaway === true || r.giveaway === 'true');
    const suggestions = strs(r.suggestions).slice(0, 3);
    if (right && warned && !giveaway) return { ok: true, why: '', suggestions };
    return { suggestions, ok: false, why: [
      !right && `A player with only these clues answered "${answer.join(', ') || 'nothing'}"${reasoning ? ` (${reasoning})` : ''}${r.certain === false ? ', and wasn\'t sure' : ''} — not "${l.answer.join(', ')}". Make the clues lead there step by step, every number and name in them true.`,
      right && giveaway && 'It gives itself away: one clue hands over the whole answer, so there is nothing to work out. Make the clues point at it from different sides, so the party has to put them together.',
      !warned && `The warning ("${l.telegraph}") doesn't tell a player that "${l.penalty}" could happen — make it show that plainly.`,
    ].filter(Boolean).join(' ') };
  } catch {
    return { ok: true, why: '', suggestions: [] }; // a solver that can't answer at all is no evidence against the puzzle
  }
}

export interface WrittenPuzzle { draft: PuzzleDraft; difficulty: PuzzleDifficulty; site: PuzzleSite }

/** Writes the puzzle — run beside the rooms; placePuzzle (puzzlePlace.ts) puts it into them once they're built. A gate
 * whose call fails is dropped with the ones before it (the chain starts again after it); a failed core, or no anchor,
 * means no puzzle. */
export async function writePuzzle(c: StageContext, s: Skeleton, phases: PhaseDesign[], plan: PlanRoom[], doors: DoorPlan[], placement: Placement, a: StoryProviderAdapter, onToken: (t: string) => void, progress: (stage: string) => void, campaignId?: string, models: { clues?: StoryProviderAdapter; solver?: StoryProviderAdapter } = {}): Promise<WrittenPuzzle | null> {
  // A co-GM game with Puzzles off: the place is built without one.
  if (campaignId && !aiOnFor(campaignId, 'puzzleDesign')) return null;
  const anchor = pickAnchor(s, plan, doors, placement);
  if (!anchor) { logDebug('[puzzle] nothing in this story to guard — no puzzle'); return null; }
  progress('Setting the puzzle…');
  const difficulty = c.puzzleDifficulty ?? 'medium';
  let n = layerCount(difficulty);
  // A co-GM game's own copy of the pool when its GM has made one (puzzlePool.ts gamePuzzles); else the shared pool.
  const pool = (campaignId ? await gamePuzzles(campaignId) : await readPuzzleTemplates()).filter(t => !campaignId || !t.usedIn.some(u => u.campaignId === campaignId));
  // ponytail: a pool template that fits is taken over inventing one — no scored contest as plot hooks run. Add the
  // invented candidate and a judge once the pool is big enough that a poor fit is likely.
  const cast = phases.find(p => p.id === 'challenge')?.cast ?? [];
  const holders = puzzleSite(anchor, s, plan, doors, placement, 1, cast).holders.length > 0;
  const fits = pool.filter(t => t.layers.length === n && (holders || t.layers[0]?.shape !== 'use-key'));
  const template = fits[Math.floor(Math.random() * fits.length)];
  if (template) n = template.layers.length;
  const k: PuzzleAsk = { c, s, site: puzzleSite(anchor, s, plan, doors, placement, n, cast), n, difficulty, threats: [], silver: [], ...(template ? { template } : { plan: planLayers(n, holders) }) };
  const phase = phases.find(p => p.id === 'challenge');
  if (phase) k.phase = phase;
  // The solver and the one-fact clues each have their own slot (a cheaper model does them as well — Max, 2026-10-29); a
  // slot no workflow has ticked (every saved config, until it's set) runs on the writer's own model.
  const config = campaignId ? await getConfig() : undefined;
  // The design (frame, mechanisms) too: the "Puzzle Design" slot, else the dungeon's own generation model.
  if (config) a = getFeatureProviderOr(config, 'puzzleDesign', a);
  const solver = models.solver ?? (config ? getFeatureProviderOr(config, 'puzzleSolver', a) : a);
  // Before any ward is written (Max): the silver bullets this party carries, and the ones seen in this campaign.
  // Orphaned for the trial (SILVER_BULLETS_ON, puzzleBypass.ts).
  if (SILVER_BULLETS_ON && campaignId) {
    k.threats = await partySilverBullets(partyKit(await listCharacters(campaignId)), solver);
    k.silver = await silverBulletLog(campaignId);
  }
  const clueWriter = models.clues ?? (config ? getFeatureProviderOr(config, 'puzzleClues', a) : a);
  // Two whole tries: a puzzle the checks turn away is written again from its frame — it costs only when one fails.
  let frame: Frame | null = null, kept: DraftLayer[] = [];
  for (let attempt = 1; attempt <= 2 && !kept.length; attempt++) {
    frame = await focused('manifest puzzle frame', a, onToken, framePrompt(k), checkFrame(k), 3);
    if (!frame) continue;
    kept = [];
    for (const [i, layer] of frame.layers.entries()) {
      progress(`Setting the puzzle (layer ${i + 1}/${frame.layers.length})…`);
      // Answer first (puzzleLayer.ts): mechanism → the engine's answer and facts → clues → solved and revised, up to three
      // passes (Max, 2026-10-29: create → solve → results → update).
      const got = await writeLayer(k, frame, i, kept, s, a, solver, onToken, anchor.kind === 'room' ? undefined : anchor.item, clueWriter);
      if (got) { kept.push(got); continue; }
      if (layer.role === 'core') { logDebug(`[puzzle] "${frame.title}": its core layer failed${attempt === 1 ? ' — writing it again' : ' — no puzzle'}`); kept = []; break; }
      // A failed gate breaks the chain into what comes after: start again from the next layer.
      kept = [];
    }
  }
  if (!frame || !kept.length) return null;
  const draft: PuzzleDraft = { title: frame.title, builder: frame.builder, why: frame.why, seal: frame.seal, layers: kept };
  if (template) { draft.templateId = template.id; if (campaignId) await markPuzzleUsed(template.id, campaignId); }
  logDebug(`[puzzle] "${draft.title}" guards ${anchorLine(anchor)} ${kept.map(l => `${l.room}: ${l.role}/${l.shape}/${l.stakes}`).join(' → ')}${kept.length < frame.layers.length ? ` (${frame.layers.length - kept.length} dropped)` : ''}${template ? ` (template ${template.title})` : ' (invented)'}`);
  return { draft, difficulty, site: k.site };
}
