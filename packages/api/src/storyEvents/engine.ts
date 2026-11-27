// The world-event engine (shared types/storyEvents.ts): a pending event fires when ANY of its triggers holds — every
// condition in that trigger at once — and its effects run in order. Checked as the world changes: the clock moving
// (effects.ts advanceClock → onClock), a group moving (a town-grid step or a march → onStep) and a quest being settled
// (onQuestSettled). Due events fire in world-time order, each at its own time (a long rest through a window fires both
// its ends, stamped when they happened); one that fires can set off others in the same pass (event_deployed).
// The world moves on while the party sleeps: nothing here waits for them (Max, 2026-11-20).
import type { EntityRef, EventArea, EventEffect, EventTrigger, GroupColor, Hex, PartyGroups, SessionManifest, TownMap, WorldEvent, WorldMapState } from 'shared';
import { formatWorldTime, hexDistance, townDistance, trackTown } from 'shared';
import { appendEntityNotes, listCharacters, readEntity, readManifest, readQuestsById, readTownMap, readWorldMap, updateEntityPart, updateWorldMap, writeEntityPart } from '@/storage.ts';
import { getPartyGroups, sceneFor } from '@/partyGroups.ts';
import { hubOf } from '@/townMap.ts';
import { gridOf } from '@/townZones.ts';
import { logError } from '@/logger.ts';
import { addEvents, cancelEvents, readArchive, readEvents, updateEvents } from './store.ts';

/** How many rounds of events setting off events one pass runs — a loop of them stops here. */
const MAX_CHAIN = 10;

/** `hex`: a march's step is checked hex by hex as it was walked (the group is already at the end of it). */
export type EventCause = { kind: 'clock'; before: number; after: number } | { kind: 'step'; track: GroupColor; hex?: Hex | undefined } | { kind: 'quest' };

/** Everything a check reads, loaded once per pass. */
interface World { cid: string; map: WorldMapState | null; groups: PartyGroups; manifest: SessionManifest | null; towns: Map<string, TownMap | null> }

async function loadWorld(cid: string): Promise<World> {
  const [map, groups, manifest] = await Promise.all([readWorldMap(cid), getPartyGroups(cid), readManifest(cid)]);
  return { cid, map, groups, manifest, towns: new Map() };
}

async function townOf(w: World, slug: string): Promise<TownMap | null> {
  if (!w.towns.has(slug)) w.towns.set(slug, await readTownMap(w.cid, slug));
  return w.towns.get(slug)!;
}

/** Whether `track` stands in `area`: on the world map, its hex within `radius` of the anchor's; on a town grid, inside
 * the anchor place, or a token of the group on the anchor's building or within `radius` steps of its door. A track
 * inside a dungeon is nowhere in the open world. */
async function inArea(w: World, area: EventArea, track: GroupColor, hex?: Hex): Promise<boolean> {
  const anchor = w.map?.locations[area.anchor];
  if (!w.map || !w.manifest || !anchor || w.groups.locations?.[track]) return false;
  if (area.map === 'world') {
    const at = hex ?? w.map.groupHexes[track];
    return !!at && hexDistance(at, anchor.hex) <= area.radius;
  }
  const town = anchor.parent;
  if (!town || trackTown(w.map, track) !== town) return false;
  const here = (await sceneFor(w.cid, w.manifest, [track])).currentLocation ?? null;
  if (hubOf(w.map, town, here) === area.anchor) return true;
  const tm = await townOf(w, town);
  const b = tm?.buildings.findIndex(x => x.place === area.anchor) ?? -1;
  if (!tm || b < 0) return false;
  const grid = gridOf(w.cid, tm);
  const door = grid.zones.find(z => z.kind === 'door' && z.building === b);
  const members = Object.entries(w.groups.members).filter(([, t]) => t === track).map(([name]) => tm.positions?.[name]).filter(p => !!p);
  return members.some(p => grid.buildings[p.gy]?.[p.gx] === b || (!!door && townDistance(p, door) <= area.radius));
}

const anyoneIn = async (w: World, area: EventArea) => {
  for (const t of w.groups.tracks) if (await inArea(w, area, t)) return true;
  return false;
};

/** What the conditions read beyond the world: quests' states, the party's level, which events have fired. */
interface Facts { now: number; quests: Map<string, string>; level: number; deployed: Set<string> }

async function loadFacts(cid: string, w: World, pending: WorldEvent[]): Promise<Facts> {
  const triggers = pending.flatMap(e => e.triggers);
  const questIds = [...new Set(triggers.flatMap(t => t.quest_status ? [t.quest_status.quest] : []))];
  const [quests, chars, archive] = await Promise.all([
    questIds.length ? readQuestsById(cid, questIds) : [],
    triggers.some(t => t.party_level_reached !== undefined) ? listCharacters(cid) : [],
    triggers.some(t => t.event_deployed) ? readArchive(cid) : [],
  ]);
  const living = chars.filter(c => !c.deathState);
  return {
    now: w.manifest?.worldTimeSecs ?? 43200,
    quests: new Map(quests.map(q => [q.id, q.status])),
    level: living.length ? Math.round(living.reduce((n, c) => n + (c.level ?? 1), 0) / living.length) : 0,
    deployed: new Set(archive.filter(e => e.status === 'DEPLOYED').map(e => e.id)),
  };
}

/** When `t` holds, the world time it held at — null when it doesn't. A time it reached during this clock move is its
 * own moment, not the move's end; a window (`world_time_before`) is read at that moment. A trigger with no condition
 * never holds. */
async function holdsAt(w: World, f: Facts, t: EventTrigger, cause: EventCause): Promise<number | null> {
  if (!Object.values(t).some(v => v !== undefined)) return null;
  const reached = t.world_time_reached;
  if (reached !== undefined && f.now < reached) return null;
  const at = reached !== undefined && cause.kind === 'clock' && reached > cause.before ? reached : f.now;
  if (t.world_time_before !== undefined && at >= t.world_time_before) return null;
  if (t.entered_area && !(cause.kind === 'step' && await inArea(w, t.entered_area, cause.track, cause.hex))) return null;
  if (t.in_area && !await anyoneIn(w, t.in_area)) return null;
  if (t.event_deployed && !f.deployed.has(t.event_deployed)) return null;
  if (t.quest_status && f.quests.get(t.quest_status.quest) !== t.quest_status.status) return null;
  if (t.party_level_reached !== undefined && f.level < t.party_level_reached) return null;
  return at;
}

/** A note line's own tag, so a later event can strike it. */
const noteTag = (id: string) => `[ev:${id}]`;

async function runEffect(cid: string, e: WorldEvent, fx: EventEffect, at: number): Promise<void> {
  const { applyEffects } = await import('@/effects.ts');
  switch (fx.type) {
    case 'notes:add': {
      await appendEntityNotes(cid, fx.entity.kind, fx.entity.slug, `${formatWorldTime(at)} — ${fx.body} ${noteTag(e.id)}`, '## Notes');
      // The live state from before is out of date once something happens there — the narrator reads it over the notes,
      // so what happened goes onto it, newest last (veyr-c3 2026-11-24: Edrin's 7:45 arrival lost to a state from before).
      // Not the DM's own appointments ("you will stand with her at eight"): those are reminders, not something happening.
      const live = e.source === 'dm' ? null : await readEntity(cid, fx.entity.kind, fx.entity.slug, ['current-state']);
      if (live?.trim()) await writeEntityPart(cid, fx.entity.kind, fx.entity.slug, 'current-state', `${live.trimEnd()}\nSince then (${formatWorldTime(at)}): ${fx.body}\n`);
      return;
    }
    case 'notes:strike':
      await updateEntityPart(cid, fx.entity.kind, fx.entity.slug, 'notes', text => text.split('\n').map(l => {
        const m = l.match(/^- (.*)$/);
        return m && l.includes(noteTag(fx.event)) && !l.includes('~~') ? `- ~~${m[1]}~~ (no longer)` : l;
      }).join('\n'));
      return;
    // People seen outside a town place while the scene goes on (eventFigures.ts) — their tokens on the town map.
    case 'figures:add':
    case 'figures:remove': {
      await updateWorldMap(cid, map => {
        const kept = (map.figures ?? []).filter(f => f.event !== (fx.type === 'figures:add' ? e.id : fx.event));
        map.figures = fx.type === 'figures:add' ? [...kept, { event: e.id, place: fx.place, npcs: fx.npcs }] : kept;
      });
      const { broadcastWorldMap } = await import('@/socketHandlers/worldMap.ts');
      await broadcastWorldMap(cid);
      return;
    }
    case 'quest:update':
      await applyEffects(cid, [{ type: 'quest_update', id: fx.quest, entry: fx.entry }], 'all');
      return;
    case 'quest:fail':
      await applyEffects(cid, [{ type: 'quest_fail', id: fx.quest, why: fx.why }], 'all');
      return;
    case 'events:cancel':
      await cancelEvents(cid, { ids: fx.ids });
      return;
    case 'events:add':
      await addEvents(cid, [fx.event]);
      return;
    case 'consequence': {
      // Planning, in the background: what the window passing did to the quest.
      const { settleMiss } = await import('./consequence.ts');
      void settleMiss(cid, fx, at).catch(err => logError('storyEvents:consequence', err));
      return;
    }
  }
}

/** One pass: every pending event a trigger now holds for fires, earliest first, and the ones those set off after them. */
export async function checkEvents(cid: string, cause: EventCause): Promise<WorldEvent[]> {
  const fired: WorldEvent[] = [];
  try {
    let pending = await readEvents(cid);
    if (!pending.length) return fired;
    const w = await loadWorld(cid);
    const f = await loadFacts(cid, w, pending);
    for (let round = 0; round < MAX_CHAIN && pending.length; round++) {
      const due: Array<{ e: WorldEvent; at: number }> = [];
      for (const e of pending) {
        for (const t of e.triggers) {
          const at = await holdsAt(w, f, t, cause);
          if (at !== null) { due.push({ e, at }); break; }
        }
      }
      if (!due.length) break;
      due.sort((a, b) => a.at - b.at);
      for (const { e, at } of due) {
        const won = await updateEvents(cid, list => {
          const x = list.find(y => y.id === e.id);
          if (!x || x.status !== 'PENDING') return false;
          x.status = 'DEPLOYED';
          x.deployedAt = at;
          return true;
        });
        if (!won) continue;
        f.deployed.add(e.id);
        fired.push({ ...e, status: 'DEPLOYED', deployedAt: at });
        for (const fx of e.effects) await runEffect(cid, e, fx, at).catch(err => logError(`storyEvents:effect ${fx.type}`, err));
      }
      // What they set off — and what they cancelled or added — is read fresh for the next round.
      pending = await readEvents(cid);
    }
  } catch (err) { logError('storyEvents:check', err); }
  return fired;
}

export const onClock = (cid: string, before: number, after: number) => checkEvents(cid, { kind: 'clock', before, after });
export const onStep = (cid: string, track: GroupColor, hex?: Hex) => checkEvents(cid, { kind: 'step', track, hex });

/** A march on the world map: each hex walked, in order, is a step — an ambush on a hex the route passed fires too. */
export async function onMarch(cid: string, track: GroupColor, walked: Hex[]): Promise<void> {
  for (const hex of walked) await onStep(cid, track, hex);
}

/** A quest was resolved or failed: its pending events are cancelled, then anything waiting on its outcome fires. */
export async function onQuestSettled(cid: string, questId: string): Promise<void> {
  await cancelEvents(cid, { quest: questId });
  await checkEvents(cid, { kind: 'quest' });
}

/** Whether an event's notes land where `tracks` stand: a note on their place (or the building it's in), or on someone
 * in their scene. */
async function touchesHere(w: World, e: WorldEvent, tracks: GroupColor[]): Promise<boolean> {
  if (!w.manifest) return false;
  const scene = await sceneFor(w.cid, w.manifest, tracks);
  const here = scene.currentLocation ?? null;
  const town = w.map && tracks.map(t => trackTown(w.map!, t)).find(Boolean);
  const hub = town && w.map ? hubOf(w.map, town, here) : null;
  const on = (ref: EntityRef) => ref.kind === 'npc' ? scene.npcs.includes(ref.slug) : ref.slug === here || ref.slug === hub;
  return e.effects.some(fx => (fx.type === 'notes:add' || fx.type === 'notes:strike') && on(fx.entity));
}

/** When, between `from` and `to`, the next event would fire where `tracks` stand — what a wait stops at (actions.ts):
 * a time-triggered one whose note lands on their place, or one waiting for someone in an area they're in. */
export async function nextFire(cid: string, tracks: GroupColor[], from: number, to: number): Promise<number | null> {
  const pending = await readEvents(cid);
  if (!pending.length) return null;
  const w = await loadWorld(cid);
  let soonest: number | null = null;
  for (const e of pending) {
    for (const t of e.triggers) {
      const at = t.world_time_reached;
      if (at === undefined || at <= from || at > to || (t.world_time_before !== undefined && at >= t.world_time_before)) continue;
      const here = t.in_area ? (await Promise.all(tracks.map(tr => inArea(w, t.in_area!, tr)))).some(Boolean) : !t.entered_area && await touchesHere(w, e, tracks);
      if (here && (soonest === null || at < soonest)) soonest = at;
    }
  }
  return soonest;
}

/** The town-grid cells of a town area (Dev Tools' tint, routes/debugEvents.ts) — the anchor's building and every cell
 * within `radius` steps of its door. Null for a world-map area or a town not laid out yet. */
export async function areaCells(cid: string, area: EventArea): Promise<{ town: string; cells: Array<{ gx: number; gy: number }> } | null> {
  if (area.map !== 'town') return null;
  const map = await readWorldMap(cid);
  const town = map?.locations[area.anchor]?.parent;
  const tm = town ? await readTownMap(cid, town) : null;
  const b = tm?.buildings.findIndex(x => x.place === area.anchor) ?? -1;
  if (!town || !tm || b < 0) return null;
  const grid = gridOf(cid, tm);
  const door = grid.zones.find(z => z.kind === 'door' && z.building === b);
  const cells: Array<{ gx: number; gy: number }> = [];
  grid.cells.forEach((row, gy) => row.forEach((_, gx) => {
    if (grid.buildings[gy]?.[gx] === b || (door && townDistance({ gx, gy }, door) <= area.radius)) cells.push({ gx, gy });
  }));
  return { town, cells };
}
