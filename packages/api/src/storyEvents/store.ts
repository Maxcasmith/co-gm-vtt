// A campaign's world events (shared types/storyEvents.ts). events.json holds only the PENDING ones — read on every clock
// move and step, so kept small; an event that fires or is cancelled moves straight to events-archive.json, which play
// never reads (Dev Tools does).
import type { NewWorldEvent, WorldEvent } from 'shared';
import { campaignWriteQueue, readCampaignFile, writeCampaignFile } from '@/storage.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { logError } from '@/logger.ts';
import { outsideMirror } from '@/storage/mirror.ts';

const FILE = 'events.json';
const ARCHIVE = 'events-archive.json';

async function readList(cid: string, file: string): Promise<WorldEvent[]> {
  const raw = await readCampaignFile(cid, file);
  if (!raw) return [];
  try { return JSON.parse(raw) as WorldEvent[]; } catch (err) { logError(`storyEvents:read ${file}`, err); return []; }
}

export const readEvents = (cid: string) => readList(cid, FILE);
export const readArchive = (cid: string) => readList(cid, ARCHIVE);

/** Read-modify-write of the pending list, one at a time per campaign — play state, never in a saved adventure
 * (outsideMirror). `mutate` changes the list in place; whatever it marks DEPLOYED or CANCELLED is moved to the archive
 * on the way out. Its result comes back. */
export async function updateEvents<T>(cid: string, mutate: (events: WorldEvent[]) => T): Promise<T> {
  return outsideMirror(() => campaignWriteQueue(cid, FILE)(async () => {
    const events = await readEvents(cid);
    const result = mutate(events);
    const done = events.filter(e => e.status !== 'PENDING');
    await writeCampaignFile(cid, FILE, JSON.stringify(events.filter(e => e.status === 'PENDING'), null, 2));
    if (done.length) {
      await campaignWriteQueue(cid, ARCHIVE)(async () => {
        await writeCampaignFile(cid, ARCHIVE, JSON.stringify([...await readArchive(cid), ...done], null, 2));
      });
    }
    return result;
  }));
}

/** Adds events as PENDING, stamped with when they were written (real and world time). An id already pending, or
 * earlier in the same batch (a plan's two events at one place share `<quest>-<place>-arrive`), is skipped. */
export async function addEvents(cid: string, events: NewWorldEvent[]): Promise<WorldEvent[]> {
  if (!events.length) return [];
  const [createdAt, createdWorld] = [new Date().toISOString(), await getWorldTimeSecs(cid)];
  return updateEvents(cid, list => {
    const added: WorldEvent[] = [];
    for (const e of events) {
      if (list.some(x => x.id === e.id)) continue;
      const event: WorldEvent = { ...e, status: 'PENDING', createdAt, createdWorld };
      list.push(event);
      added.push(event);
    }
    return added;
  });
}

/** Cancels pending events by id (EVENT_CANCEL, events:cancel), or every one linked to a quest (it was settled). */
export async function cancelEvents(cid: string, by: { ids: string[] } | { quest: string }): Promise<string[]> {
  return updateEvents(cid, list => {
    const hit = list.filter(e => e.status === 'PENDING' && ('ids' in by ? by.ids.includes(e.id) : e.linkedQuest === by.quest));
    for (const e of hit) e.status = 'CANCELLED';
    return hit.map(e => e.id);
  });
}

/** EVENT_LEARNED: the party has found out when and where — the pending event is marked and comes back. Null for an id
 * that isn't pending. */
export async function learnEvent(cid: string, id: string): Promise<WorldEvent | null> {
  return updateEvents(cid, list => {
    const e = list.find(x => x.id === id);
    if (e) e.learned = true;
    return e ?? null;
  });
}
