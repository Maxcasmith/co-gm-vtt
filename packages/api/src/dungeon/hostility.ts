// Hostility (Max, 2026-10-10): every dungeon creature's 0-20 toward the party (DungeonEntity.hostility). At 20 it
// attacks on sight — the ordinary aggro check, so a creature with none set (20) behaves exactly as before. One the
// builder made to talk first (EnemyStatBlock.meets "talks") starts lower, from how it feels about the party and its own
// nature; every line said to it moves it (one small forced-schema judgement — always a figure; an attack in words is
// +20); a PC walking out of its room above HOSTILITY_LEAVE_MAX sets it to 20, at or below it the talk just ends. Its
// household (same side, same room) reads its value — they hold while it talks and fight when it turns. runtime.ts acts on it.
import type { Dungeon, DungeonEntity, Temperament } from 'shared';
import type { ChatMessage, StoryProviderAdapter } from '../providers/index.ts';
import { withUsageTags } from '../usage.ts';
import { roomAt } from './index.ts';
import { onPartySide } from './narrateEvents.ts';
import { logError } from '../logger.ts';
import { feelingsOf } from '../session-processor/npcMemory.ts';
import { toSlug } from '../combat/dice.ts';

export const HOSTILITY_MAX = 20;
/** Walking out at or below this ends the talk peacefully; above it, they attack. 14: only one past wary and "barely
 * holding back" (15+, the narrator's scale) lunges — at 5 a talker left at its usual start (~10) attacked on any exit. */
export const HOSTILITY_LEAVE_MAX = 14;

export const clampHostility = (n: number) => Math.max(0, Math.min(HOSTILITY_MAX, Math.round(n)));

/** Where the meter starts: 10, ±5 by how they feel about those present (relationship 0-100, 50 neutral), ±2 by pride
 * (takes offence) and ±2 by bravery (a coward would rather not start one). */
export function startingHostility(t: Temperament | undefined, feelings: number[]): number {
  const regard = feelings.length ? feelings.reduce((a, b) => a + b, 0) / feelings.length : 50;
  return clampHostility(10 + (50 - regard) / 10 + ((t?.pride ?? 0.5) - 0.5) * 4 + ((t?.bravery ?? 0.5) - 0.5) * 4);
}

const talksFirst = (e: DungeonEntity) => e.type === 'creature' && e.statBlock?.meets === 'talks' && !onPartySide(e);

/** The talker whose household `e` is (same side, same room), if any. A talker has no master of its own. */
function masterOf(dungeon: Dungeon, e: DungeonEntity): DungeonEntity | undefined {
  return e.statBlock?.meets === 'talks' ? undefined : dungeon.entities.find(t => t !== e && talksFirst(t) && household(dungeon, t).includes(e));
}

/** A creature's hostility, 0-20: its master's if it is a talker's household; else its own; else, for a talker not yet
 * met, where it would start from its builder's regard and nature; else 20 (attacks on sight). */
export function hostilityOf(dungeon: Dungeon, e: DungeonEntity): number {
  const master = masterOf(dungeon, e);
  if (master) return hostilityOf(dungeon, master);
  if (e.hostility !== undefined) return e.hostility;
  return e.statBlock?.meets === 'talks' ? startingHostility(e.statBlock.temperament, e.statBlock.regard !== undefined ? [e.statBlock.regard] : []) : HOSTILITY_MAX;
}

/** The creature named `name` that can still be talked with before it attacks: talks first, not on the party's side,
 * hostility below 20. */
export function holdingTalker(dungeon: Dungeon, name: string): DungeonEntity | undefined {
  const n = name.trim().toLowerCase();
  return dungeon.entities.find(e => talksFirst(e) && e.name.toLowerCase() === n && hostilityOf(dungeon, e) < HOSTILITY_MAX);
}

/** Who fights at a talker's side when it turns — and holds while it talks: the same side, in the same room. */
export function household(dungeon: Dungeon, talker: DungeonEntity): DungeonEntity[] {
  const room = roomAt(dungeon, talker.x, talker.y)?.id;
  const side = talker.statBlock?.side;
  return room && side ? dungeon.entities.filter(e => e !== talker && e.type === 'creature' && !onPartySide(e) && e.statBlock?.side === side && roomAt(dungeon, e.x, e.y)?.id === room) : [];
}

const TRAITS: [keyof Temperament, string, string][] = [
  ['pride', 'humble, slow to take offence', 'arrogant, takes insults and threats badly'],
  ['bravery', 'timid, would rather not fight', 'fearless'],
  ['suspicion', 'trusting', 'suspicious, sees through lies'],
  ['greed', 'indifferent to coin', 'greedy, swayed by payment'],
  ['bargaining', 'will not deal', 'open to a deal'],
  ['faith', 'loyal to no one', 'devoted to their master or cause'],
];
/** A temperament as words a model reads as personality ("arrogant, fearless, …"). */
export const personality = (t?: Temperament) => t ? TRAITS.flatMap(([k, lo, hi]) => t[k] >= 0.7 ? [hi] : t[k] <= 0.3 ? [lo] : []).join(', ') || 'even-tempered' : 'unknown';

// The model only LABELS a line (one category); the engine turns the label into the figure, scaled by
// the talker's temperament. At low reasoning a free number drifted (gpt-oss-20b: not one of 15 lines scored the same
// in 5 tries, spread 3 per line); a label is the kind of call a light model gets right, and the same label for the same
// NPC is always the same figure. experiments/talks-first/quality.ts measures it.
export const CATEGORIES = ['attack', 'threat', 'insult', 'rudeness', 'neutral', 'courtesy', 'appeal', 'payment', 'apology'] as const;
export type Category = typeof CATEGORIES[number];

const LABEL = `You label one thing a player said or did to a character they are talking with, from that character's side. Pick the ONE category that fits best.

- attack: draws a weapon on them, strikes, casts a spell at them, or says they are doing so now.
- threat: threatens harm, defies their authority, refuses what they demand, says the party will force its way.
- insult: mocks, taunts, sneers at or belittles them, their master or their cause — including doubting their courage or skill.
- rudeness: curt, impatient or dismissive, without a real insult.
- neutral: a plain question or statement; small talk; asking about them or the place. Saying the party means no harm or comes in peace is appeal, not neutral.
- courtesy: politeness, respect, praise, flattery.
- appeal: speaks to what they want; offers help, service or a deal; a concession; explains a peaceful purpose.
- payment: offers coin, goods or a bribe.
- apology: apologises, backs down, submits, or gives them what they demand.

Examples (other words, same idea):
- "I'm putting an arrow in you." → attack
- "Open the gate or we break it down." → threat
- "Can you even lift that axe, old man?" → insult (a taunt about their courage or skill is an insult, even as a question)
- "Yes, yes, get on with it." → rudeness
- "Who built this place?" → neutral
- "Your hall is magnificent, my lord." → courtesy
- "Name what you need and we'll do it." → appeal (an offer of help or service, however it is phrased)
- "Take this purse, and look the other way." → payment
- "You're right — we'll go back the way we came." → apology

When torn between two categories, pick the one the character would feel most. Give one short reason.`;

/** Category → hostility change for a middling temperament. One figure per category: a mild/strong call doubled the
 * drift at low reasoning (quality.ts — 13/15 lines steady without it, 10/15 with). */
const BASE: Record<Category, number> = {
  attack: 20, threat: 5, insult: 4, rudeness: 1, neutral: 0, courtesy: -2, appeal: -3, payment: -3, apology: -4,
};

/** The figure for a label, by who they are: pride sharpens insult, threat and rudeness; a coward (bravery < 0.3) is
 * cowed by a threat instead; suspicion dulls courtesy; a will to bargain warms appeals; greed decides payment. Any
 * label that moves them at all moves them by at least 1. */
export function hostilityDelta(category: Category, t?: Temperament): number {
  const base = BASE[category];
  const k = (trait: keyof Temperament) => t?.[trait] ?? 0.5;
  const scale: Record<Category, number> = {
    attack: 1, neutral: 1, apology: 1,
    threat: (0.5 + k('pride')) * (k('bravery') < 0.3 ? -0.5 : 1),
    insult: 0.5 + k('pride'),
    rudeness: 0.5 + k('pride'),
    courtesy: 1.5 - k('suspicion'),
    appeal: 0.5 + k('bargaining'),
    payment: 2 * k('greed'),
  };
  const raw = base * scale[category];
  if (raw === 0) return 0;
  return Math.max(-10, Math.min(HOSTILITY_MAX, Math.sign(raw) * Math.max(1, Math.round(Math.abs(raw)))));
}

/** Who a talker is, for scoring a line said to them. */
export interface TalkerContext { npc: string; temperament?: Temperament; wants?: string; feelings: Record<string, number>; meter: number }

/** The talker the group is talking with, as a line said to them is scored. */
export async function talkerContext(cid: string, dungeon: Dungeon, talker: DungeonEntity): Promise<TalkerContext> {
  const wants = dungeon.story?.forces.find(f => f.entityId === talker.id)?.wants;
  return {
    npc: talker.name, ...(talker.statBlock?.temperament ? { temperament: talker.statBlock.temperament } : {}), ...(wants ? { wants } : {}),
    feelings: await feelingsOf(cid, toSlug(talker.name)), meter: hostilityOf(dungeon, talker),
  };
}

/** The label's answer → the figure, or null when the model gave no usable label. */
function fromLabel(raw: unknown, t?: Temperament): HostilityJudgement | null {
  const r = raw as { category?: unknown; why?: unknown } | undefined;
  const category = CATEGORIES.find(c => c === r?.category);
  return category ? { delta: hostilityDelta(category, t), why: typeof r?.why === 'string' ? r.why : '', category } : null;
}

const LABEL_SCHEMA = { type: 'object', properties: { category: { enum: [...CATEGORIES] }, why: { type: 'string' } }, required: ['category', 'why'], additionalProperties: false };
export interface HostilityJudgement { delta: number; why: string; category?: Category }

/** How one line moves the meter — the model labels it (forced schema), the engine sets the figure (hostilityDelta),
 * run alongside the action classifier (runtime.ts scoreTalkLine). Null only if the call itself fails. */
export async function judgeHostility(provider: StoryProviderAdapter, cid: string, o: TalkerContext & { speaker: string; said: string; recent: string[] }): Promise<HostilityJudgement | null> {
  const user = [
    `${o.npc}${o.wants ? ` — wants: ${o.wants}` : ''}.`,
    o.recent.length ? `The talk so far:\n${o.recent.join('\n')}` : '',
    `Just now, ${o.speaker} to ${o.npc}: "${o.said}"`,
  ].filter(Boolean).join('\n\n');
  const messages: ChatMessage[] = [{ role: 'user', content: user }];
  try {
    const raw = await withUsageTags({ campaign: cid, kind: 'conversation-hostility' }, () => provider.chat(LABEL, messages, { name: 'hostility', schema: LABEL_SCHEMA }));
    return fromLabel(JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)), o.temperament);
  } catch (err) {
    logError('hostility:judgeHostility', err);
    return null;
  }
}
