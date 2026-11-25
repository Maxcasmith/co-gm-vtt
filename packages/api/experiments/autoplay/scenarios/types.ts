// Scripted e2e scenarios (docs/AUTOPLAY-PLAN.md, phase 4): the bot is given one goal per step, and each step lists the
// chain that should follow — classifier command → narrator tag → effect applied → end state / world event. A failed
// expectation reports the first link that broke, so the report says where the game lost it, not just that it did.
import type { Character, ChatPayload, Quest, Questline, WorldEvent, WorldMapState } from 'shared';
import type { Game } from '../runner.ts';
import type { PersonaName } from '../personas.ts';

/** What a link can look at: the run so far, and the slice since the current step began. */
export interface View {
  cid: string;
  name: string;
  chat: ChatPayload[];
  /** Day-log lines (text only) since the run began. */
  log: string[];
  /** The part of chat and log since this step began. */
  step: { chat: ChatPayload[]; log: string[] };
  quests: Quest[];
  questlines: Questline[];
  /** Each planned quest's site (its dungeon), by quest id — quest-plans/*.json. */
  sites: Record<string, { slug: string; name: string }>;
  events: WorldEvent[];
  map: WorldMapState | null;
  /** The group's place (a location slug), null out in the open. */
  here: string | null;
  /** Who the group is talking with, as a slug (the manifest's conversation), or null. */
  talkingWith: string | null;
  me: Character;
  /** The hero as they were when this step began — what a step changed is measured against it. */
  startMe: Character;
}

export type Stage = 'classifier' | 'tag' | 'apply' | 'state' | 'event';
export interface Link { stage: Stage; what: string; test: (v: View) => boolean }
export interface Expectation { name: string; chain: Link[] }

export interface Step {
  /** One instruction to the bot: what it is after right now, in a player's terms. */
  goal: string;
  /** The bot's lines this step gets before it counts as not reached. */
  maxTurns: number;
  /** Reached — the step ends here (its expectations are then checked). */
  done: (v: View) => boolean;
  expect: Expectation[];
  /** Instead of bot lines: the runner acts (a world-map walk), then `done` is checked. Returns a note for the report. */
  act?: (g: Game, v: View) => Promise<string>;
}

export interface Scenario {
  name: string;
  /** A saved adventure to copy, or a fixture folder under fixtures/. */
  adventure: string;
  fixture?: boolean;
  char: string;
  persona?: PersonaName;
  /** Seeds state the scenario starts from (a resolved quest to hand in), after the copy and before the session. */
  setup?: (cid: string) => Promise<void>;
  steps: Step[];
}

export interface StepResult { goal: string; reached: boolean; turns: number; expectations: { name: string; pass: boolean; brokeAt?: { stage: Stage; what: string } }[] }

// ── Link helpers ─────────────────────────────────────────────────────────────

const isDm = (m: ChatPayload) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');

/** The classifier turned a line this step into `cmd` (its two-pass log line), optionally with a field matching. */
export const commanded = (cmd: string, field?: RegExp): Link => ({
  stage: 'classifier', what: `${cmd}${field ? ` ${field}` : ''}`,
  // A line the bot typed with a newline splits its two-pass entry: the commands come on the lines after.
  test: v => v.step.log.some((l, i) => {
    if (!l.includes('[two-pass]')) return false;
    const next = v.step.log.slice(i + 1, i + 4);
    const end = next.findIndex(x => /^\[\w+ [\d:]+\]/.test(x));
    const entry = [l, ...(end < 0 ? next : next.slice(0, end))].join(' ');
    return entry.includes(`"cmd":"${cmd}"`) && (!field || field.test(entry));
  }),
});

/** A DM reply this step carried the tag. */
export const tagged = (tag: string, args?: RegExp): Link => ({
  stage: 'tag', what: `[[${tag}]]${args ? ` ${args}` : ''}`,
  test: v => v.step.chat.some(m => isDm(m) && [...m.text.matchAll(new RegExp(`\\[\\[${tag}(?::([^\\]]*))?\\]\\]`, 'g'))].some(x => !args || args.test(x[1] ?? ''))),
});

/** An effect of this type was applied this step (the tag processor's apply line). */
export const applied = (type: string, json?: RegExp): Link => ({
  stage: 'apply', what: `${type}${json ? ` ${json}` : ''}`,
  test: v => v.step.log.some(l => l.includes('[tag] apply') && l.includes(`"type":"${type}"`) && (!json || json.test(l))),
});

/** Either link holds — e.g. a quest opened by the classifier's accept or by the narrator's tag. */
export const either = (a: Link, b: Link): Link => ({ stage: a.stage, what: `${a.what} or ${b.what}`, test: v => a.test(v) || b.test(v) });

export const state = (what: string, test: (v: View) => boolean): Link => ({ stage: 'state', what, test });
export const event = (what: string, test: (v: View) => boolean): Link => ({ stage: 'event', what, test });

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
/** A giver who holds firm leaves the fee as recorded — nothing new to tag: the DM says the recorded fee again this step
 * (autoplay 2026-11-25: Mara kept to ten silver, Tessa to ten gold, and both steps failed for no QUEST_REWARD). */
export const heldFirm = state('the giver held to the fee already recorded', v => v.questlines.some(l => {
  const coin = l.reward?.coin;
  const said = v.step.chat.filter(isDm).map(m => m.text.replace(/\[\[[^\]]*\]\]/g, '')).join('\n');
  return !!coin && new RegExp(`\\b(?:${coin.amount}|${NUMBER_WORDS[coin.amount] ?? '-'})\\s+${coin.denom}`, 'i').test(said);
}));

/** The quests opened since the run began that aren't the seed's own undiscovered ones. */
export const openQuests = (v: View) => v.quests.filter(q => q.status === 'open');
