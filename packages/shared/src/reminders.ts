// A player's own calendar reminders, in in-game time: a title on a date and time, pinged `beforeSecs` ahead, maybe
// repeating. Kept per player by the api (reminders.ts); the client pings them as the clock passes (CalendarOverlay).
import type { CalendarStart } from './calendar.ts';
import { CALENDARS, calendarDate, dayStartSecs, yearSegments } from './calendar.ts';

export const REMINDER_REPEATS = ['none', 'daily', 'weekly', 'monthly', 'yearly'] as const;
export type ReminderRepeat = typeof REMINDER_REPEATS[number];

/** How far ahead a reminder can ping, in seconds. */
export const REMINDER_LEADS = [0, 900, 3600, 86400, 604800] as const;

export const REMINDER_TITLE_MAX = 120;
export const REMINDER_NOTES_MAX = 1000;
export const REMINDERS_MAX = 200;

export interface Reminder {
  id: string;
  title: string;
  notes?: string;
  /** World time of the (first) occurrence. */
  at: number;
  beforeSecs: number;
  repeat: ReminderRepeat;
}

const DAY = 86400;
const MAX_STEPS = 5000;

/** When a reminder happens within [from, to): its occurrences, not its pings. A weekly one keeps the calendar's own
 * week; a monthly one the same day number, cut to a shorter month, festival days skipped; a yearly one the same day. */
export function reminderTimes(start: CalendarStart, r: Reminder, from: number, to: number): number[] {
  if (r.repeat === 'none') return r.at >= from && r.at < to ? [r.at] : [];
  if (r.repeat === 'daily' || r.repeat === 'weekly') {
    const step = r.repeat === 'daily' ? DAY : CALENDARS[start.system].weekLength * DAY;
    const out: number[] = [];
    for (let t = r.at + Math.max(0, Math.ceil((from - r.at) / step)) * step; t < to && out.length < MAX_STEPS; t += step) out.push(t);
    return out;
  }
  const d0 = calendarDate(start, r.at);
  const timeOfDay = r.at - dayStartSecs(start, d0.year, d0.segmentIndex, d0.day);
  const out: number[] = [];
  let year = d0.year, segmentIndex = d0.segmentIndex;
  for (let i = 0; i < MAX_STEPS; i++) {
    const segments = yearSegments(start.system, year);
    const segment = segments[segmentIndex];
    if (segment) {
      const t = dayStartSecs(start, year, segmentIndex, Math.min(d0.day, segment.days)) + timeOfDay;
      if (t >= to) break;
      if (t >= from) out.push(t);
    }
    if (r.repeat === 'yearly') {
      year++;
      segmentIndex = yearSegments(start.system, year).findIndex(s => s.name === d0.segment.name);
    } else {
      do {
        segmentIndex++;
        if (segmentIndex >= yearSegments(start.system, year).length) { year++; segmentIndex = 0; }
      } while (yearSegments(start.system, year)[segmentIndex]!.festival);
    }
  }
  return out;
}

/** The reminders whose ping falls in (prev, now] — what to show as the clock moves from prev to now. */
export function dueReminders(start: CalendarStart, reminders: Reminder[], prev: number, now: number): Reminder[] {
  if (now <= prev) return [];
  return reminders.filter(r => reminderTimes(start, r, prev + r.beforeSecs, now + r.beforeSecs + 1)
    .some(t => t - r.beforeSecs > prev && t - r.beforeSecs <= now));
}

/** A story event the party has learned the when of (api storyEvents/, EVENT_LEARNED), as the calendar shows it —
 * only what the players know: what they were told, and its window. Never the DM's `happens` / `missed`. */
export interface LearnedEvent {
  id: string;
  told: string;
  questName?: string;
  from: number;
  to: number;
  repeat: 'once' | 'daily';
  /** Over or missed: past, and no longer coming round daily. */
  done: boolean;
}

/** When a learned event starts within [from, to): its window's start, and each day after while a daily one is live. */
export function learnedEventTimes(e: LearnedEvent, from: number, to: number): number[] {
  if (e.repeat === 'once' || e.done) return e.from >= from && e.from < to ? [e.from] : [];
  const out: number[] = [];
  for (let t = e.from + Math.max(0, Math.ceil((from - e.from) / DAY)) * DAY; t < to && out.length < MAX_STEPS; t += DAY) out.push(t);
  return out;
}
