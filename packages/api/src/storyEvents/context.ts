// What the narrator is shown of the world's pending events (session-processor/entitySummaries.ts "World events"): the
// ones tied to an open quest, and the ones whose notes land where the group is — each with its id, so the DM can cancel
// one the party stopped (EVENT_CANCEL) or record that they found out when it happens (EVENT_LEARNED). DM eyes only.
// Live game state: it goes in the world entities, never the stable prompt (prompts.ts "Prompt cache order").
import type { EntityRef, EventEffect, EventTrigger, WorldEvent, WorldMapState } from 'shared';
import { formatWorldTime } from 'shared';

/** At most this many lines — the nearest in time first. */
const MAX_LINES = 8;

const nameOf = (map: Pick<WorldMapState, 'locations'> | null, ref: EntityRef) =>
  ref.kind === 'location' ? map?.locations[ref.slug]?.name ?? ref.slug : ref.slug.replace(/-/g, ' ');

function whenOf(t: EventTrigger, map: Pick<WorldMapState, 'locations'> | null): string {
  const place = (a: { anchor: string }) => map?.locations[a.anchor]?.name ?? a.anchor;
  return [
    t.world_time_reached !== undefined && `at ${formatWorldTime(t.world_time_reached)}`,
    t.world_time_before !== undefined && `before ${formatWorldTime(t.world_time_before)}`,
    t.entered_area && `when someone reaches ${place(t.entered_area)}`,
    t.in_area && `while someone is at ${place(t.in_area)}`,
    t.event_deployed && `after ${t.event_deployed}`,
    t.quest_status && `when ${t.quest_status.quest} is ${t.quest_status.status}`,
    t.party_level_reached !== undefined && `once the party is level ${t.party_level_reached}`,
  ].filter(Boolean).join(', ');
}

function whatOf(fx: EventEffect, map: Pick<WorldMapState, 'locations'> | null): string | null {
  switch (fx.type) {
    case 'notes:add': return `${nameOf(map, fx.entity)}: "${fx.body}"`;
    case 'quest:fail': return `${fx.quest} fails`;
    case 'quest:update': return `${fx.quest}: ${fx.entry}`;
    default: return null;
  }
}

/** The earliest time an event can fire, for ordering (untimed ones last). */
const soonest = (e: WorldEvent) => Math.min(...e.triggers.map(t => t.world_time_reached ?? Infinity));

export function eventLines(events: WorldEvent[], map: Pick<WorldMapState, 'locations'> | null): string[] {
  return [...events].sort((a, b) => soonest(a) - soonest(b)).slice(0, MAX_LINES).map(e => {
    const what = e.effects.map(fx => whatOf(fx, map)).filter(Boolean).join('; ');
    return `- ${e.id}${e.linkedQuest ? ` (${e.linkedQuest})` : ''}: ${e.triggers.map(t => whenOf(t, map)).join(' or ')} — ${what || 'the world moves on'}${e.learned ? ' — the party knows' : ''}`;
  });
}

/** The block itself, or null when nothing is due. */
export function eventsBlock(events: WorldEvent[], map: Pick<WorldMapState, 'locations'> | null): string | null {
  const lines = eventLines(events, map);
  return lines.length ? `### World events (DM eyes only — the game fires these when their time comes; never before)\n${lines.join('\n')}` : null;
}

/** When and where an event happens, as the quest log shows it once learned ("Day 2, 1:00 AM, at Honey House"). */
export function whenText(e: WorldEvent, map: Pick<WorldMapState, 'locations'> | null): string {
  const note = e.effects.find(fx => fx.type === 'notes:add');
  return [e.triggers.map(t => whenOf(t, map).replace(/^at /, '')).find(Boolean), note && `at ${nameOf(map, note.entity)}`].filter(Boolean).join(', ');
}
