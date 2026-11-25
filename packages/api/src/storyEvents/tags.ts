// The Playing VDM's world-event tags (tag-processor.ts), applied: EVENT_ADD schedules a note on a place or person for a
// time ("come back at midnight" made real), EVENT_CANCEL drops events the party stopped. The richer shapes (windows,
// areas, chains) are the Planning VDM's — a tag with that much JSON in it breaks on small models.
import type { EntityRef, GroupColor } from 'shared';
import { readEntity, readManifest, readWorldMap } from '@/storage.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import type { TagEffect } from '@/tag-processor.ts';
import { toSlug } from '@/combat/dice.ts';
import { logTagDebug } from '@/logger.ts';
import { sceneFor } from '@/partyGroups.ts';
import { addEvents, cancelEvents, readEvents } from './store.ts';
import { clockSecs, windowOn } from './write.ts';

export type EventTag = Extract<TagEffect, { type: 'event_add' | 'event_cancel' }>;
export const isEventTag = (e: TagEffect): e is EventTag => e.type === 'event_add' || e.type === 'event_cancel';

/** A place (by name or alias) or a person with notes, by what the DM called it. */
async function entityNamed(cid: string, name: string): Promise<EntityRef | null> {
  const map = await readWorldMap(cid);
  const key = toSlug(name.replace(/^the\s+/i, ''));
  const place = map && Object.entries(map.locations).find(([slug, l]) => slug === toSlug(name) || toSlug(l.name.replace(/^the\s+/i, '')) === key || (l.aliases ?? []).some(a => toSlug(a) === toSlug(name)))?.[0];
  if (place) return { kind: 'location', slug: place };
  return await readEntity(cid, 'npc', toSlug(name), ['profile']) ? { kind: 'npc', slug: toSlug(name) } : null;
}

/** The hour an event tag means: a morning hour for today that has passed, still ahead as its pm hour, is the pm hour —
 * "around six-thirty" said at five in the evening came back 06:30 (autoplay 2026-11-25). Seconds into the day, or null.
 * shortcut: "at nine" said at 20:00 meaning tomorrow morning reads 21:00 tonight — the tag's days says tomorrow when it is. */
export function meantHour(told: number | null, days: number, now: number): number | null {
  const day = now % 86400;
  return told !== null && days === 0 && told >= 3600 && told < 12 * 3600 && day > told && day < told + 12 * 3600 ? told + 12 * 3600 : told;
}

export async function applyEventTags(cid: string, tags: EventTag[], tracks: GroupColor[] | null = null): Promise<void> {
  const cancel = tags.flatMap(t => t.type === 'event_cancel' ? [t.id] : []);
  if (cancel.length) await cancelEvents(cid, { ids: cancel });
  const now = await getWorldTimeSecs(cid);
  for (const [i, t] of tags.entries()) {
    if (t.type !== 'event_add') continue;
    const at = meantHour(clockSecs(t.time), t.days, now);
    // Named for something the world doesn't hold ("the weighing room", "the guards"): where it was arranged — the
    // group's place — rather than no appointment at all (autoplay 2026-11-24).
    const manifest = await readManifest(cid);
    const here = manifest && ((await sceneFor(cid, manifest, tracks)).currentLocation ?? manifest.currentLocation); // the group's own place while split
    const entity = await entityNamed(cid, t.entity) ?? (here ? { kind: 'location' as const, slug: here } : null);
    if (at === null || !entity || !t.note) { logTagDebug(`DROPPED event_add — ${at === null ? `bad time "${t.time}"` : `no place or person "${t.entity}"`}`); continue; }
    const when = windowOn(now, at, at, t.days).from;
    // The same appointment told again (the deadline restated next turn) is the one already kept (autoplay 2026-11-25:
    // "by midnight" twice made two midnight events). shortcut: same time = same event, split by entity if two real ones clash.
    if ((await readEvents(cid)).some(e => e.source === 'dm' && e.status === 'PENDING' && e.triggers.some(g => 'world_time_reached' in g && g.world_time_reached === when))) { logTagDebug(`event_add at ${t.time} already pending — kept the one`); continue; }
    await addEvents(cid, [{ id: `dm-${now}-${i}`, source: 'dm', triggers: [{ world_time_reached: when }], effects: [{ type: 'notes:add', entity, body: t.note }] }]);
  }
}
