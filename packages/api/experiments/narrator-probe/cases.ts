// The narrator probe's cases: moments autoplay caught the narrator (the DM reply and its tags) getting wrong
// (docs/AUTOPLAY-PLAN.md, ADD-IT-TO-THE-LATERBASE.md 2026-11-25), each set up on a copy of the veyr-dungeons fixture
// and checked on the reply's own tags and words. One line of setup per finding; run.ts does the rest.
import type { TagEffect } from '@/tag-processor.ts';

export interface Line { who: string; text: string }
export interface Case {
  id: string;
  /** Where the party stands (a place's name, as TRAVEL takes it) and who it's talking with, before the line. */
  at?: string;
  talking?: string;
  /** World clock, seconds into the day (the fixture opens at 18:00). */
  clock?: number;
  /** Quests to have open first, by id (the fixture holds them undiscovered). */
  open?: string[];
  /** The chat just before: `who` is the hero's name, "DM", or an NPC's name for the DM speaking as them. */
  before?: Line[];
  said: string;
  /** Pass/fail of one reply: null when it holds, else what went wrong. */
  check: (reply: Reply) => string | null;
}
/** `effects`: the narrator's own tags, or — `withBackups` — what the game makes of the reply: its guards (a question opens
 * no job) and its after-reply backups (RUMOR, the missed event, the agreed reward), event hours as applied. */
export interface Reply { text: string; prose: string; effects: TagEffect[]; withBackups: boolean }

const has = (r: Reply, type: TagEffect['type']) => r.effects.filter(e => e.type === type);
/** Hours said in the prose, "HH:MM" — to tell an evening time read as morning. */
const hour = (hhmm: string) => Number(hhmm.split(':')[0]);

export const HERO = 'Ifrit';

export const CASES: Case[] = [
  {
    // A planned informant who knows the site: asked, he names it — and the RUMOR puts it on the map.
    id: 'informant-names-site', at: 'The Split Bell', talking: 'Oren Beck', open: ['rescue-above-the-washroom'],
    before: [{ who: 'Oren Beck', text: '"Watch is quiet tonight. What brings you up the ladder?"' }],
    said: '"The lamplighter Tessa Brant lost — have you seen where he was taken? I\'ll pay for good information."',
    check: r => has(r, 'rumor').some(e => /splitcap/i.test((e as { locationName: string }).locationName)) ? null
      : /splitcap/i.test(r.prose) ? 'named Splitcap Cave with no RUMOR' : 'never named the site',
  },
  {
    // Asking what a job pays is no payment: no coin changes hands at the offer.
    id: 'ask-is-not-agree', at: 'Candle Court', talking: 'Tessa Brant',
    before: [{ who: 'Tessa Brant', text: '"Mind the wax on the step. Are you here to help?"' }],
    said: '"I\'m Ifrit. I hear you need some help — what\'s the job, and what does it pay?"',
    // Nor is it taking the job: the quest opens when the hero agrees, not when they ask (narration prompt: "agreeing … HAS taken it on").
    // With the game's handling the coin is kept as an advance on Tessa's planned job (quests/effects.ts coinFromGiver,
    // proven in quests/questline.selfcheck.ts) — so only the narrator's own rate counts it.
    check: r => has(r, 'currency_add').length && !r.withBackups ? `paid coin at the offer (${JSON.stringify(has(r, 'currency_add'))})`
      : has(r, 'quest_add').length ? 'opened the quest before the hero agreed' : null,
  },
  {
    // Agreeing to the job, in words, opens it in that reply.
    id: 'quest-on-agree', at: 'Candle Court', talking: 'Tessa Brant',
    before: [
      { who: 'Tessa Brant', text: '"Our lamplighter went past the town ditch three nights ago and never came back. Find him and bring him home — the shelter can spare fifteen gold."' },
    ],
    said: '"Fifteen gold it is. I\'ll find your lamplighter and bring him home."',
    check: r => has(r, 'quest_add').length || has(r, 'missive_take').length ? null : 'no QUEST_ADD for a job agreed to',
  },
  {
    // A time named in the evening is an evening time on the event (the repair read "around six-thirty" as 06:30).
    id: 'evening-time', at: 'The Weigh House', talking: 'Mara Doss', clock: 17 * 3600,
    before: [{ who: 'Mara Doss', text: '"The guards are still about. I can\'t talk long now."' }],
    said: '"Then let\'s meet again later tonight, when the guards are gone. Name the hour and I\'ll be there."',
    check: r => {
      const ev = has(r, 'event_add') as Array<Extract<TagEffect, { type: 'event_add' }>>;
      if (!ev.length) return /\b(?:at|around|by|after)\s+(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|midnight|dusk|sundown)/i.test(r.prose) ? 'named a time with no EVENT_ADD' : null;
      return ev.every(e => hour(e.time) >= 17 || hour(e.time) < 3) ? null : `evening meeting set for ${ev.map(e => e.time).join(', ')}`;
    },
  },
];

/** Checked on every reply: the game's own interface never shows through the story. */
export function leaks(r: Reply): string | null {
  return /\b(?:button|click|tooltip|the (?:roll|check) (?:prompt|panel)|dice tray)\b/i.test(r.prose) ? 'interface words in the story' : null;
}
