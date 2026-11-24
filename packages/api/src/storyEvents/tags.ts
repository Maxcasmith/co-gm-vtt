// The Playing VDM's world-event tags (tag-processor.ts), applied: EVENT_ADD schedules a note on a place or person for a
// time ("come back at midnight" made real), EVENT_CANCEL drops events the party stopped. The richer shapes (windows,
// areas, chains) are the Planning VDM's — a tag with that much JSON in it breaks on small models.
import type { EntityRef } from 'shared';
import { readEntity, readManifest, readWorldMap } from '@/storage.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import type { TagEffect } from '@/tag-processor.ts';
import { toSlug } from '@/combat/dice.ts';
import { logTagDebug } from '@/logger.ts';
import { addEvents, cancelEvents } from './store.ts';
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

export async function applyEventTags(cid: string, tags: EventTag[]): Promise<void> {
  const cancel = tags.flatMap(t => t.type === 'event_cancel' ? [t.id] : []);
  if (cancel.length) await cancelEvents(cid, { ids: cancel });
  const now = await getWorldTimeSecs(cid);
  for (const [i, t] of tags.entries()) {
    if (t.type !== 'event_add') continue;
    const at = clockSecs(t.time);
    // Named for something the world doesn't hold ("the weighing room", "the guards"): where it was arranged — the
    // group's place — rather than no appointment at all (autoplay 2026-11-24).
    const here = (await readManifest(cid))?.currentLocation;
    const entity = await entityNamed(cid, t.entity) ?? (here ? { kind: 'location' as const, slug: here } : null);
    if (at === null || !entity || !t.note) { logTagDebug(`DROPPED event_add — ${at === null ? `bad time "${t.time}"` : `no place or person "${t.entity}"`}`); continue; }
    const when = windowOn(now, at, at, t.days).from;
    await addEvents(cid, [{ id: `dm-${now}-${i}`, source: 'dm', triggers: [{ world_time_reached: when }], effects: [{ type: 'notes:add', entity, body: t.note }] }]);
  }
}
