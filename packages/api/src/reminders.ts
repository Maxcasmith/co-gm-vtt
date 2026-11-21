// Players' own calendar reminders (shared reminders.ts): one file, reminders.json, keyed by character id. Play
// state, never in a saved adventure (outsideMirror). Pinging is the client's (CalendarOverlay) — nothing here runs on
// the clock. Also the calendar's read of the party's learned world events (learnedEvents).
import { randomUUID } from 'crypto';
import type { LearnedEvent, Reminder, WorldEvent } from 'shared';
import { REMINDER_LEADS, REMINDER_NOTES_MAX, REMINDER_REPEATS, REMINDER_TITLE_MAX, REMINDERS_MAX } from 'shared';
import { campaignWriteQueue, readCampaignFile, writeCampaignFile } from '@/storage.ts';
import { outsideMirror } from '@/storage/mirror.ts';
import { logError } from '@/logger.ts';
import { readQuestsById, readWorldMap } from '@/storageWorld.ts';
import { readArchive, readEvents } from '@/storyEvents/store.ts';
import { whenText } from '@/storyEvents/context.ts';

const FILE = 'reminders.json';
type Store = Record<string, Reminder[]>;

async function readStore(cid: string): Promise<Store> {
  const raw = await readCampaignFile(cid, FILE);
  if (!raw) return {};
  try { return JSON.parse(raw) as Store; } catch (err) { logError('reminders:read', err); return {}; }
}

export async function readReminders(cid: string, charId: string): Promise<Reminder[]> {
  return (await readStore(cid))[charId] ?? [];
}

/** Read-modify-write one character's list, one at a time per campaign; the list as it ends up comes back. */
function updateReminders(cid: string, charId: string, mutate: (list: Reminder[]) => Reminder[]): Promise<Reminder[]> {
  return outsideMirror(() => campaignWriteQueue(cid, FILE)(async () => {
    const store = await readStore(cid);
    const list = mutate(store[charId] ?? []);
    store[charId] = list;
    await writeCampaignFile(cid, FILE, JSON.stringify(store, null, 2));
    return list;
  }));
}

/** A reminder from the client, cleaned — null when it isn't one. */
export function cleanReminder(raw: unknown): (Omit<Reminder, 'id'> & { id?: string }) | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, REMINDER_TITLE_MAX) : '';
  const notes = typeof r.notes === 'string' ? r.notes.trim().slice(0, REMINDER_NOTES_MAX) : '';
  const at = r.at;
  const beforeSecs = r.beforeSecs ?? 0;
  if (!title || typeof at !== 'number' || !Number.isFinite(at) || at < 0) return null;
  if (!REMINDER_LEADS.includes(beforeSecs as typeof REMINDER_LEADS[number])) return null;
  if (!REMINDER_REPEATS.includes(r.repeat as Reminder['repeat'])) return null;
  return {
    ...(typeof r.id === 'string' && r.id ? { id: r.id } : {}),
    title, ...(notes ? { notes } : {}), at: Math.floor(at), beforeSecs: beforeSecs as number, repeat: r.repeat as Reminder['repeat'],
  };
}

/** Creates (no id) or replaces the character's own reminder with that id; an unknown id or a full list changes nothing. */
export function saveReminder(cid: string, charId: string, input: Omit<Reminder, 'id'> & { id?: string }): Promise<Reminder[]> {
  return updateReminders(cid, charId, list => {
    if (input.id) return list.map(r => r.id === input.id ? { ...input, id: r.id } : r);
    return list.length >= REMINDERS_MAX ? list : [...list, { ...input, id: randomUUID() }];
  });
}

export function deleteReminder(cid: string, charId: string, id: string): Promise<Reminder[]> {
  return updateReminders(cid, charId, list => list.filter(r => r.id !== id));
}

/** The world events the party has learned the when of, for the calendar (storyEvents/): when and where they were told
 * and the window — a pair's start to its end event, an hour for a single time. The DM's side (the notes) stays here.
 * One with no time (an area only) has no day to sit on. Done: fired or cancelled (the archive). */
export async function learnedEvents(cid: string): Promise<LearnedEvent[]> {
  const [pending, archive, map] = await Promise.all([readEvents(cid), readArchive(cid), readWorldMap(cid)]);
  const all = [...pending, ...archive];
  const timeOf = (e: WorldEvent | undefined) => e?.triggers.find(t => t.world_time_reached !== undefined)?.world_time_reached;
  const known = all.filter(e => e.learned && timeOf(e) !== undefined);
  const quests = new Map((await readQuestsById(cid, [...new Set(known.flatMap(e => e.linkedQuest ? [e.linkedQuest] : []))])).map(q => [q.id, q.name]));
  return known.map(e => {
    const end = all.find(x => x.id === e.id.replace(/-start$/, '-end') && x.id !== e.id);
    const from = timeOf(e)!;
    const daily = (end ?? e).effects.some(fx => fx.type === 'consequence' && !!fx.repeat);
    return {
      id: e.id, told: whenText(e, map), from, to: timeOf(end) ?? from + 3600, repeat: daily ? 'daily' as const : 'once' as const,
      done: e.status !== 'PENDING',
      ...(e.linkedQuest && quests.has(e.linkedQuest) ? { questName: quests.get(e.linkedQuest)! } : {}),
    };
  });
}
