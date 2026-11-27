// Planning VDM, after a quest's plan: whatever in it happens at a set time or waits at a set place, as world events
// (shared types/storyEvents.ts). One small call, read back and checked by the engine — a place must be one offered,
// times "HH:MM", the window placed on the clock here — then turned into events:
//   a window → a pair: at its start a note on the place (what is there now); at its end that note struck, a note of
//     what it did unopposed, and the consequence call (consequence.ts) — stopping it in play cancels the end one;
//   a place with no time (an ambush) → one event: a note the moment a group walks into its area.
import type { EntityRef, EventArea, EventRepeat, NewWorldEvent, WorldMapState } from 'shared';
import { getConfig, listEntitySlugs, listQuestIds, readEntity, readQuestsById, readWorldMap } from '@/storage.ts';
import { getFeatureProvider, type StoryProviderAdapter } from '@/providers/index.ts';
import { planningStream } from '@/planningProgress.ts';
import { parseLlmJson } from '@/utils/llmJson.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { readPlan, writePlan } from '@/quests/plan.ts';
import type { QuestPlan } from '@/quests/planTypes.ts';
import { logError } from '@/logger.ts';
import { toSlug } from '@/combat/dice.ts';
import { addEvents, readArchive, readEvents } from './store.ts';
import { eventLines } from './context.ts';

const DAY = 86400;
/** Steps out from a town place's door, and hex rings around a world place: about a yard, and a hex and its neighbours. */
const RADIUS: Record<EventArea['map'], number> = { town: 3, world: 1 };
const MAX_EVENTS = 2;

/** "HH:MM" → seconds into the day; null for anything else. */
export function clockSecs(hhmm: unknown): number | null {
  const m = typeof hhmm === 'string' ? hhmm.trim().match(/^(\d{1,2}):(\d{2})$/) : null;
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  return h < 24 && min < 60 ? h * 3600 + min * 60 : null;
}

/** The window from `from` to `to` (seconds into the day; past midnight when `to` is earlier) `days` days from today
 * (0 today, 1 tomorrow…), moved on a day at a time if it has already ended by `now` — "tonight at one", asked in the
 * evening, is tomorrow's small hours. Today's, when one that began yesterday is still under way. */
export function windowOn(now: number, from: number, to: number, days = 0): { from: number; to: number } {
  // A single time ("06:00" to "06:00") is that hour.
  const len = from === to ? 3600 : (to - from + DAY) % DAY;
  const today = Math.floor(now / DAY) * DAY;
  if (days <= 0 && today - DAY + from + len > now) return { from: today - DAY + from, to: today - DAY + from + len };
  let start = today + Math.max(0, Math.floor(days)) * DAY + from;
  while (start + len <= now) start += DAY;
  return { from: start, to: start + len };
}

/** The starting scene's window (worldGen.ts): from play's first moment to its "until", held 2–10 hours long — 6 when
 * "until" isn't a time. */
export function sceneWindow(start: number, until: unknown): { from: number; to: number } {
  const end = clockSecs(until);
  const len = end === null ? 6 * 3600 : (end - (start % DAY) + DAY) % DAY;
  return { from: start, to: start + Math.min(10 * 3600, Math.max(2 * 3600, len)) };
}

type Place = { slug: string; name: string; area: EventArea['map'] };

/** The places an event can be at: the quest's town and what's in it, the quest's own places, its site. */
export function eventPlaces(map: WorldMapState, plan: Pick<QuestPlan, 'town' | 'site'>, extra: (string | undefined)[]): Map<string, Place> {
  const slugs = new Set<string>([...extra, plan.site?.slug, plan.town].filter((s): s is string => !!s && !!map.locations[s]));
  if (plan.town) for (const [slug, l] of Object.entries(map.locations)) if (l.parent === plan.town && l.known) slugs.add(slug);
  const out = new Map<string, Place>();
  for (const slug of slugs) {
    const l = map.locations[slug]!;
    // Inside a town: its town grid. A town itself, or anything out in the world: the world map.
    const area = l.parent && map.locations[l.parent]?.kind === 'settlement' ? 'town' : 'world';
    out.set(toSlug(l.name), { slug, name: l.name, area });
  }
  return out;
}

/** A window as its two events (see the header). `repeat` is what the consequence call brings back tomorrow. The source is
 * in the id: a plan's window can start when the starting scene's does (both "now"), and two pairs sharing an id lose
 * one end (addEvents skips it) and strike each other's notes. */
export function windowPair(quest: string, entity: EntityRef, window: { from: number; to: number }, happens: string, missed: string, source: NewWorldEvent['source'], repeat?: EventRepeat, figures: string[] = []): NewWorldEvent[] {
  const id = `${quest}-${source}-${window.from}`;
  // People seen outside while it goes on (eventFigures.ts): there from the start, gone at the end.
  const seen = figures.length ? [{ type: 'figures:add' as const, place: entity.slug, npcs: figures }] : [];
  return [
    { id: `${id}-start`, linkedQuest: quest, source, triggers: [{ world_time_reached: window.from }], effects: [{ type: 'notes:add', entity, body: happens }, ...seen] },
    { id: `${id}-end`, linkedQuest: quest, source, triggers: [{ world_time_reached: window.to }], effects: [
      { type: 'notes:strike', entity, event: `${id}-start` },
      ...(figures.length ? [{ type: 'figures:remove' as const, event: `${id}-start` }] : []),
      { type: 'notes:add', entity, body: missed },
      { type: 'consequence', quest, missed, ...(repeat ? { repeat } : {}) },
    ] },
  ];
}

/** A daily window's next pair, the first after `after`. */
export function repeatPair(quest: string, r: EventRepeat, after: number): NewWorldEvent[] {
  return windowPair(quest, r.entity, windowOn(after + 1, r.from, r.to), r.happens, r.missed, 'consequence', r, r.figures);
}

/** The quest's own world events, pending or fired (a starting scene's window, say), as plan prompts read them — so a
 * plan builds on a schedule already decided instead of writing a second one. Null when it has none. */
export async function scheduledFor(cid: string, questId: string, map: Pick<WorldMapState, 'locations'> | null): Promise<string | null> {
  const [pending, archived] = await Promise.all([readEvents(cid), readArchive(cid)]);
  const own = [...pending, ...archived].filter(e => e.linkedQuest === questId && e.status !== 'CANCELLED');
  return own.length ? eventLines(own, map).join('\n') : null;
}

export function buildEventsPrompt(plan: QuestPlan, questName: string, places: string[], now: string, scheduled?: string | null, cast: string[] = []): string {
  return `You are the Planning VDM of a tabletop RPG. The party has taken the quest "${questName}". Below is its plan, which is decided. Your job: find what in it happens at a set time or at a set place, whether or not the party is there — someone or something that comes, goes, meets, strikes or leaves on its own schedule, or that waits at one place for whoever comes next (an ambush, a guard posted, a trap) — and write each as an event the game can fire.

## The plan (DM eyes only)
Truth: ${plan.truth}${plan.villain ? `\nBehind it: ${plan.villain.name} — ${plan.villain.what}` : ''}
What the giver wants: ${plan.wants}
Stakes: ${plan.stakes}

## Places it can be at
${places.map(p => `- ${p}`).join('\n')}
${cast.length ? `\n## People in it\n${cast.map(c => `- ${c}`).join('\n')}\n` : ''}
It is now ${now}.
${scheduled ? `\n## Already scheduled (decided — never write these again; add only what they don't cover)\n${scheduled}\n` : ''}
Most quests have no event: return an empty list unless the plan itself says when or where something happens. Never invent a schedule the plan doesn't have, and never change one it has. At most ${MAX_EVENTS}.

For each event:
- "at": one place from the list, exactly as written, or null when it can happen anywhere (a deadline).
- "from", "to": the time window it can happen in, 24-hour "HH:MM" (a window past midnight is fine: "23:00" to "02:00"), or both null when it has no set time (it happens when the party first gets there). When the plan's own words tie it to a time of day or a day ("at dawn", "by nightfall", "each night", "the day after tomorrow"), give the window — never null; when they don't, leave both null — never a time of your own.
- "days": which day, counted from today: 0 today or tonight, 1 tomorrow, 2 the day after tomorrow, and so on.
- "repeat": "daily" when it happens every day until the quest is settled, "once" when it happens a single time.
- "happens": a note on that place for while it is going on, present tense — who or what is there and what they are doing.
- "missed": a note for once it is over with nobody to stop it, past tense — what it did, and that it is gone.
- "outside": who of the people listed above stands out in the open by that place while it goes on, where anyone passing in the street would see them — names exactly as listed. [] when it happens indoors or out of sight, or when nobody listed is there.

Return ONLY JSON:
{ "events": [ { "at": "place or null", "from": "HH:MM or null", "to": "HH:MM or null", "days": 0, "repeat": "daily | once", "happens": "string", "missed": "string", "outside": ["name"] } ] }`;
}

/** The answer read back as events: one with no place and no time, a place not offered, or half a window, is dropped.
 * A deadline anywhere puts its notes on the quest's town. `cast` (name key → NPC slug) turns "outside" into figures —
 * only for a window at a place in a town, only names offered. */
export function readEventsAnswer(raw: string, quest: string, places: Map<string, Place>, now: number, town?: string, cast: Map<string, string> = new Map()): NewWorldEvent[] {
  let got: { events?: Array<Record<string, unknown>> } | null = null;
  try { got = parseLlmJson(raw); } catch { return []; }
  const text = (v: unknown) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return (got?.events ?? []).slice(0, MAX_EVENTS).flatMap((e): NewWorldEvent[] => {
    const named = typeof e.at === 'string' && e.at.trim() !== '' && e.at !== 'null';
    // "Stable Yard" for "The Stable Yard": a leading "The" is no different place (20b drops it about a third of the time).
    const bare = (s: string) => toSlug(s).replace(/^the-/, '');
    const at = named ? places.get(toSlug(e.at as string)) ?? [...places.values()].find(p => bare(p.name) === bare(e.at as string)) : undefined;
    if (named && !at) return [];
    const [from, to] = [clockSecs(e.from), clockSecs(e.to)];
    if ((from === null) !== (to === null) || (!at && from === null)) return [];
    const happens = text(e.happens);
    if (!happens) return [];
    // An empty end note (20b leaves it out about one time in five) keeps the event: the scene, over, is the note — so it
    // still ends, its people still leave and the consequence call still runs, with nothing made up.
    const missed = text(e.missed) || `Over now, with nobody to stop it: ${happens}`;
    const slug = at?.slug ?? town;
    if (!slug) return [];
    const entity: EntityRef = { kind: 'location', slug };
    if (from === null) {
      return [{ id: `${quest}-${slug}-arrive`, linkedQuest: quest, source: 'plan', triggers: [{ entered_area: { map: at!.area, anchor: at!.slug, radius: RADIUS[at!.area] } }], effects: [{ type: 'notes:add', entity, body: happens }] }];
    }
    const window = windowOn(now, from, to!, typeof e.days === 'number' ? e.days : 0);
    const figures = at?.area === 'town' && Array.isArray(e.outside)
      ? [...new Set(e.outside.flatMap(n => (typeof n === 'string' && cast.get(toSlug(n))) || []))] : [];
    const repeat: EventRepeat | undefined = e.repeat === 'daily' ? { entity, from, to: to!, happens, missed, ...(figures.length ? { figures } : {}) } : undefined;
    return windowPair(quest, entity, window, happens, missed, 'plan', repeat, figures);
  });
}

/** The quest's people with an NPC file — its giver, the plan's witnesses and informants, the one behind it — by name key,
 * so the events call can say who is seen outside (figures). */
async function castOf(cid: string, giver: string | undefined, plan: QuestPlan): Promise<Map<string, { name: string; slug: string }>> {
  const filed = new Set(await listEntitySlugs(cid, 'npc'));
  const out = new Map<string, { name: string; slug: string }>();
  const add = async (slug: string | undefined, name?: string) => {
    if (!slug || !filed.has(slug)) return;
    const shown = name ?? (await readEntity(cid, 'npc', slug, ['profile']))?.match(/^# (.+)$/m)?.[1]?.trim() ?? slug;
    out.set(toSlug(shown), { name: shown, slug });
  };
  await add(giver);
  for (const l of plan.leads ?? []) await add(l.npc);
  if (plan.villain) await add(toSlug(plan.villain.name), plan.villain.name);
  return out;
}

/** In the background, after the plan (quests/plan.ts planQuest, and the session-start backfill): the quest's events
 * pending, and the plan marked so it's never asked twice. Never throws. */
export async function writeStoryEvents(cid: string, questId: string, adapter?: StoryProviderAdapter): Promise<NewWorldEvent[]> {
  try {
    const [plan, [quest], map, now] = await Promise.all([readPlan(cid, questId), readQuestsById(cid, [questId]), readWorldMap(cid), getWorldTimeSecs(cid)]);
    if (!plan || plan.eventsWritten || !quest || quest.status !== 'open' || !map) return [];
    const places = eventPlaces(map, plan, [quest.relatedLocation]);
    const provider = adapter ?? getFeatureProvider(await getConfig(), 'questGeneration');
    const clock = `${String(Math.floor((now % DAY) / 3600)).padStart(2, '0')}:${String(Math.floor((now % 3600) / 60)).padStart(2, '0')}`;
    const cast = await castOf(cid, quest.relatedNpc, plan);
    const raw = await planningStream(cid, 'storyEvents', `When things happen in "${quest.name}"`, provider, buildEventsPrompt(plan, quest.name, [...places.values()].map(p => p.name), clock, await scheduledFor(cid, questId, map), [...cast.values()].map(c => c.name)));
    const events = readEventsAnswer(raw, questId, places, now, plan.town, new Map([...cast].map(([key, c]) => [key, c.slug])));
    await addEvents(cid, events);
    await writePlan(cid, { ...plan, eventsWritten: true });
    return events;
  } catch (err) { logError('storyEvents:write', err); return []; }
}

/** Session start: open quests planned before world events existed (or whose events call never ran) get theirs, one at
 * a time in the background. The plan's `eventsWritten` mark makes it once per quest. */
export async function backfillStoryEvents(cid: string): Promise<void> {
  try {
    for (const id of await listQuestIds(cid, 'open')) {
      const plan = await readPlan(cid, id);
      if (plan && !plan.eventsWritten) await writeStoryEvents(cid, id);
    }
  } catch (err) { logError('storyEvents:backfill', err); }
}
