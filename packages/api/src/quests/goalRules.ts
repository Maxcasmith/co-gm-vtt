// How goals are written and checked (docs/QUESTLINES.md §2) — shared by the quest planner, the checker and the dungeon
// generator. No imports on purpose: the dungeon generator reaches it without pulling in the quest planner.

/** How goals are written (docs/QUESTLINES.md §2) — the rule everything else is checked against. */
export const GOAL_RULES = `- A goal is a state of the world, never an action: "the guild's banner hangs in the guildhall again", never "bring the banner back" or "the party returns the banner". Then any honest way it comes true counts — even someone else making it true.
- Broad enough that every honest route counts: what must be true, never how.
- Checkable: someone reading what happened at the table could say whether it is true.
- One sentence in the present tense: something is, or is no longer, so. Never "must", "should" or "will".
- Never payment, a reward, handing the job in, or the one who asked learning, being told or being shown — those belong to whoever settles up at the end.
- Never name the party or a hero: the world is the subject, not the people doing it.
- A questline's goals are what was asked for — never what the one asking hopes will follow from it.`;

const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');

/** A goal as written: { state, task } — or, from a small model, just the state. The task is how the party is shown it. */
export function readGoal(x: unknown): { text: string; task: string } {
  if (typeof x === 'string') { const t = unaddressed(x.trim()); return { text: t, task: t }; }
  const g = (x ?? {}) as Record<string, unknown>;
  const text = unaddressed(str(g.state) || str(g.text));
  return { text, task: str(g.task) || text };
}

// "X is known to the asker" is the hand-in's (telling who asked); the fact itself being known is the goal. 20b keeps
// adding the "to …", so the engine drops it rather than send good goals back for it.
const unaddressed = (t: string) => t.replace(/\b(known|revealed)\s+to\s+[^,.;]+/i, '$1').replace(/\s+([,.;])/g, '$1').trim();

// A goal is a state of the world, never an instruction (docs/QUESTLINES.md §2). ponytail: word lists — an order that
// opens on a verb missing from ORDER passes. A positive state-verb check was tried and dropped (2026-11-10): it threw out
// good goals told with ordinary verbs ("the bell rings in its tower", "no raider breaches the gate"). If orders slip
// through in planning-stats, the next step is a cheap classifier call, not a longer list.
const MODAL = /\b(?:must|should|will|shall|needs? to|has to|have to)\b/i;
const ORDER = /^(?:find|bring|kill|get|go|return|deliver|recover|rescue|save|stop|defeat|destroy|protect|escort|investigate|discover|learn|track|hunt|help|convince|retrieve|steal|collect|talk|ask|search|explore|clear|defend|guard|take|carry|fetch|free|capture|negotiate|settle|end|solve|uncover|make|ensure|keep|prevent|persuade|confront|expose|deal|determine|identify|secure|resolve|restore|establish|obtain|locate|reach|win|break|drive|seal|lift|cure|heal)\b/i;
const ACTOR = /\b(?:(?:the|our|your) party|we|us|our|you|your|the heroes|heroes|adventurers|the players)\b/i;
// Settling up is the hand-in's: pay, and the one who asked being told. Coin-metal words aren't here — a silver bell isn't pay.
const SETTLING = /\b(?:paid|pays?|payment|reward(?:ed)?|bounty|fee|report(?:s|ed)?|told|informed|presented|learns?|known to|revealed to|hand(?:ed)? in)\b/i;
// Feelings can't be checked from play: someone feeling safe is a mood, not a state of the world.
const FEELING = /\b(?:feels?|felt|relieved|trusts?|confiden(?:t|ce)|afraid|fear(?:s|ful)?|happy|reassured|at peace)\b/i;

/** Every gap in one list of goals, by the rules goals are written to. */
export function goalGaps(field: string, goals: string[], heroes: string[]): string[] {
  const gaps: string[] = [];
  if (goals.length < 1 || goals.length > 3) gaps.push(`"${field}" needs 1 to 3 goals (got ${goals.length}).`);
  const hero = new RegExp(`\\b(?:${heroes.map(h => h.replace(/[^\w ]/g, '')).filter(Boolean).join('|') || '(?!)'})\\b`, 'i');
  for (const g of goals) {
    if (ORDER.test(g) || MODAL.test(g)) gaps.push(`"${g}" isn't a state. Write what will be so, in the present tense — "the banner hangs in the guildhall again", "the fever is gone from the village" — never an order, a "must", or something that happens.`);
    if (ACTOR.test(g) || hero.test(g)) gaps.push(`"${g}" names who does it. Write only what will be true — then any way it comes true counts.`);
    if (FEELING.test(g)) gaps.push(`"${g}" is a feeling — nobody can check it from play. Write what is so in the world instead.`);
    if (SETTLING.test(g)) gaps.push(`"${g}" is about pay or reporting back — that belongs to whoever settles up at the end, never a goal.`);
  }
  return gaps;
}

