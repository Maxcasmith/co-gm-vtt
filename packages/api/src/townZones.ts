// Walking a town on its grid (shared townGrid.ts) and what happens where a token stops: a building's door, a gate.
// The town's own shapes are the zones for now — a door per building, a cell per gate — and each kind is one case of
// `stepped` below; a new kind of zone (a story trigger on a street corner) is a new case there.
//
// A group's place follows its tokens: it's inside a building once every one of its players stands at that door, and
// back out in the town as soon as one of them steps away. Whoever reaches a door first hears it described, once.
import { isVisibleLocation, townCellOf, townDistance, townDropTarget, townGrid, townNeighbours, townPath, townWalkSecs, townZoneAt, trackOf, trackTown, type GroupColor, type TownGrid, type TownMap, type TownPoint, type TownZone } from 'shared';
import { campaignPlayers, campaignRoom, connected, io } from './state.ts';
import { getWorldMeta, readEntity, readManifest, readTownMap, readWorldMap, updateTownMap, updateWorldMap } from './storage.ts';
import { audienceTracks, getPartyGroups, postChat, sceneFor, toTracks } from './partyGroups.ts';
import { applyEffects, claimTurnTime, triesToLeaveSealedTown } from './effects.ts';
import { broadcastWorldMap } from './socketHandlers/worldMap.ts';
import { enterBuilding, renamePlace, vibeLine } from './establishments/place.ts';
import { entityField, hubOf } from './townMap.ts';
import { describeRoom } from './dungeon/runtime.ts';
import { logError } from './logger.ts';
import { onStep } from '@/storyEvents/engine.ts';

type Cell = { gx: number; gy: number };

// ponytail: one grid per town per building count (claimBuilding only ever appends); never evicted — a campaign has a
// handful of towns at ~50 KB each. Key by campaign too, two campaigns can share a town slug. A town the GM redraws
// (coGm/townEdit.ts) changes without its building count changing, so it forgets its grids itself.
const grids = new Map<string, TownGrid>();

/** Drops every cached grid of a town — after the GM redraws it. */
export function forgetTownGrids(cid: string, town: string): void {
  for (const key of grids.keys()) if (key.startsWith(`${cid}:${town}:`)) grids.delete(key);
}
export function gridOf(cid: string, town: TownMap): TownGrid {
  const key = `${cid}:${town.slug}:${town.buildings.length}`;
  let grid = grids.get(key);
  if (!grid) grids.set(key, grid = townGrid(town));
  return grid;
}

/** The walkable cell nearest `p` — where a token is set down when it has no cell yet. */
export function openCellNear(grid: TownGrid, p: TownPoint): Cell {
  const at = townCellOf(grid, p), seen = new Set([`${at.gx},${at.gy}`]), queue = [at];
  for (let i = 0; i < queue.length && i < 5000; i++) {
    const c = queue[i]!;
    if (grid.cells[c.gy]?.[c.gx] === 1) return c;
    for (const n of townNeighbours(c)) if (!seen.has(`${n.gx},${n.gy}`)) { seen.add(`${n.gx},${n.gy}`); queue.push(n); }
  }
  return at;
}

/** The door cell of the building `place` lives in. */
export const doorOf = (grid: TownGrid, town: TownMap, place: string): Cell | undefined => {
  const i = town.buildings.findIndex(b => b.place === place);
  return grid.zones.find(z => z.kind === 'door' && z.building === i);
};

/** A group's players here right now — the ones whose tokens decide where the group is. */
async function groupHere(cid: string, track: GroupColor): Promise<string[]> {
  const groups = await getPartyGroups(cid);
  return (campaignPlayers.get(cid) ?? []).filter(n => connected.has(n) && trackOf(groups, n) === track);
}

// One campaign's town steps run one after another: two players stepping at once would otherwise race their zones'
// effects (one stepping off a door sends the group back into town while the other's gate takes it out).
const stepping = new Map<string, Promise<unknown>>();

/** `player` walks their own token to `cell` — a drop on a house means its door (socketHandlers/townMove.ts). False when
 * there's no way there. */
export function walkTown(cid: string, player: string, cell: Cell): Promise<boolean> {
  const run = (stepping.get(cid) ?? Promise.resolve()).catch(() => {}).then(() => walk(cid, player, cell));
  stepping.set(cid, run);
  return run;
}

async function walk(cid: string, player: string, cell: Cell): Promise<boolean> {
  const [map, groups] = await Promise.all([readWorldMap(cid), getPartyGroups(cid)]);
  const track = trackOf(groups, player);
  const settlement = map && trackTown(map, track);
  if (!settlement) return false;
  let from: Cell | undefined, to = cell, path: Cell[] | null = null;
  const town = await updateTownMap(cid, settlement, async t => {
    from = t?.positions?.[player];
    if (!t || !from) return t;
    // A drop on a house is a walk to its door.
    const grid = gridOf(cid, t);
    to = townDropTarget(grid, cell);
    path = townPath(grid, from, to);
    if (path?.length) (t.positions ??= {})[player] = { gx: to.gx, gy: to.gy };
    return t;
  });
  const walked = path as Cell[] | null;
  if (!town || !from || !walked?.length) return false;
  io.to(campaignRoom(cid)).emit('town:moved', { town: settlement, name: player, gx: to.gx, gy: to.gy });
  await claimTurnTime(cid, townWalkSecs(walked.length), 'measured');
  await stepped(cid, track, town, player, from, to);
  await passedPois(cid, town, player, [from, ...walked]);
  return true;
}

/** How near (grid hexes, ~9 m each) a walk must pass a hidden point of interest to spot it. */
export const POI_SIGHT = 3;

/** Hidden points of interest the walk passed within POI_SIGHT of: found, as if someone had pointed them out (the same
 * RUMOR effect, so the map shows them and flashes). */
async function passedPois(cid: string, town: TownMap, player: string, path: Cell[]): Promise<void> {
  const map = await readWorldMap(cid);
  if (!map) return;
  const grid = gridOf(cid, town);
  const seen = grid.zones.flatMap(z => {
    const slug = z.kind === 'door' ? town.buildings[z.building]?.place : undefined;
    const place = slug ? map.locations[slug] : undefined;
    return z.kind === 'door' && place?.poi && !isVisibleLocation(place) && path.some(c => townDistance(c, z) <= POI_SIGHT) ? [place.name] : [];
  });
  if (seen.length) await applyEffects(cid, seen.map(locationName => ({ type: 'rumor' as const, locationName })), [player]);
}

/** What a step from `from` to `to` set off: the zone it left, then the one it landed in. */
async function stepped(cid: string, track: GroupColor, town: TownMap, player: string, from: Cell, to: Cell): Promise<void> {
  const grid = gridOf(cid, town);
  const left = townZoneAt(grid, from.gx, from.gy), at = townZoneAt(grid, to.gx, to.gy);
  if (left !== at) {
    if (left?.kind === 'door') await leftDoor(cid, town, player, left);
    if (at?.kind === 'door') await atDoor(cid, track, town, player, at);
    if (at?.kind === 'gate') await atGate(cid, track, town, player, grid);
  }
  // A world event's invisible area (storyEvents/engine.ts) — its cells aren't zones, so every step asks.
  await onStep(cid, track);
}

/** Stepping away from the group's building takes the group back out into the town. */
async function leftDoor(cid: string, town: TownMap, player: string, door: Extract<TownZone, { kind: 'door' }>): Promise<void> {
  const place = town.buildings[door.building]?.place;
  const [map, manifest, tracks] = await Promise.all([readWorldMap(cid), readManifest(cid), audienceTracks(cid, [player])]);
  if (!map || !manifest || !place) return;
  if (hubOf(map, town.slug, (await sceneFor(cid, manifest, tracks)).currentLocation ?? null) !== place) return;
  await applyEffects(cid, [{ type: 'travel', locationName: map.locations[town.slug]!.name }], [player]);
}

/** A door: the place is found (or rolled), told on its first visit, and the group goes in once all of it is here. */
async function atDoor(cid: string, track: GroupColor, town: TownMap, player: string, door: Extract<TownZone, { kind: 'door' }>): Promise<void> {
  const tracks = await audienceTracks(cid, [player]);
  const slug = await enterBuilding(cid, tracks, door.building);
  if (!slug) return;
  const now = (await readManifest(cid))?.worldTimeSecs ?? 43200;
  const first = await updateWorldMap(cid, map => {
    const l = map.locations[slug];
    if (!l || l.visitedAt !== undefined) return false;
    l.visitedAt = now;
    return true;
  });
  if (first) await describePlace(cid, slug, player, now);
  const here = await groupHere(cid, track);
  const positions = (await readTownMap(cid, town.slug))?.positions ?? {};
  const map = await readWorldMap(cid);
  if (here.every(n => positions[n]?.gx === door.gx && positions[n]?.gy === door.gy)) {
    await applyEffects(cid, [{ type: 'travel', locationName: map!.locations[slug]!.name }], [player]);
  } else {
    await broadcastWorldMap(cid); // a building rolled just now is a place now — its name goes up on the map
  }
}

/** A gate: once the whole group stands at one, it leaves town — unless the starting town is still sealed. */
async function atGate(cid: string, track: GroupColor, town: TownMap, player: string, grid: TownGrid): Promise<void> {
  const here = await groupHere(cid, track);
  const positions = (await readTownMap(cid, town.slug))?.positions ?? {};
  if (!here.every(n => { const p = positions[n]; return p && townZoneAt(grid, p.gx, p.gy)?.kind === 'gate'; })) return;
  const name = (await readWorldMap(cid))?.locations[town.slug]?.name ?? 'town';
  // The whole group walking to the gate is its vote already — no poll.
  const effects = [{ type: 'leave' as const, locationName: name, voted: true as const }];
  if (await triesToLeaveSealedTown(cid, effects, [player])) {
    await postChat(cid, { text: `The gates of ${name} are shut to you for now.`, senderName: 'Virtual DM', timestamp: Date.now() }, [player]);
    return;
  }
  await applyEffects(cid, effects, [player]);
  await postChat(cid, { text: `You leave ${name} behind; open country lies ahead.`, senderName: 'Virtual DM', timestamp: Date.now() }, [player]);
}

/** The place's first-visit text, from its notes' outside line, its kind and the mood inside right now — never its DM
 * notes (a hook is secret). A rolled place with no name yet gets one from the same call. */
async function describePlace(cid: string, slug: string, player: string, now: number): Promise<void> {
  const to = await toTracks(cid, await audienceTracks(cid, [player]));
  to.emit('dm:thinking', true);
  try {
    const [map, md, meta] = await Promise.all([readWorldMap(cid), readEntity(cid, 'location', slug, ['profile']), getWorldMeta(cid)]);
    const place = map?.locations[slug];
    if (!map || !place) return;
    const kind = entityField(md, 'Kind');
    const outside = md?.split('\n').find(l => l.trim() && !l.startsWith('#'))?.trim();
    const vibe = await vibeLine(cid, map, slug, now);
    const genre = meta?.genre && `${meta.genre.setting}, ${meta.genre.tone} tone`;
    const ending = place.unnamed
      ? 'It has no name yet. Your first line is "Name: " and a name for it that fits what it is and the setting; the prose follows on the next line.'
      : '';
    let text = await describeRoom({ name: kind ? `${place.name} (${kind.replace(/-/g, ' ')})` : place.name, description: outside ?? '', spotlight: vibe ? [vibe] : [] }, vibe ? [vibe] : [], true, genre, [], [], undefined, ending);
    const named = text?.match(/^\s*Name:\s*([^\n]+)\n+/);
    if (text && named) {
      text = text.slice(named[0].length);
      const name = named[1]!.replace(/[*"_]/g, '').trim();
      if (place.unnamed && name) await renamePlace(cid, slug, name);
    }
    if (text) await postChat(cid, { text, senderName: 'Virtual DM', timestamp: Date.now(), voiceAs: 'dungeonRoomVoice' }, [player]);
  } catch (err) {
    logError('townZones:describePlace', err);
  } finally {
    to.emit('dm:thinking', false);
  }
}

/** The group walked somewhere in town by the Adventure Log ("I go to the mill"): its tokens walk to that place's door.
 * The walk costs the longest of their routes. Called once the travel has moved the group (effects.ts). */
export async function walkGroupTo(cid: string, track: GroupColor, place: string): Promise<void> {
  const map = await readWorldMap(cid);
  const settlement = map && trackTown(map, track);
  const hub = settlement && hubOf(map, settlement, place);
  if (!settlement || !hub) return;
  const here = await groupHere(cid, track);
  const walks: Array<{ name: string; to: Cell; steps: number }> = [];
  await updateTownMap(cid, settlement, async t => {
    if (!t) return t;
    const grid = gridOf(cid, t), door = doorOf(grid, t, hub);
    if (!door) return t;
    for (const name of here) {
      const from = t.positions?.[name];
      const path = from && townPath(grid, from, door);
      if (!path?.length) continue;
      (t.positions ??= {})[name] = { gx: door.gx, gy: door.gy };
      walks.push({ name, to: door, steps: path.length });
    }
    return t;
  });
  for (const w of walks) io.to(campaignRoom(cid)).emit('town:moved', { town: settlement, name: w.name, gx: w.to.gx, gy: w.to.gy });
  const longest = Math.max(0, ...walks.map(w => w.steps));
  if (longest) await claimTurnTime(cid, townWalkSecs(longest), 'measured');
}

/** A group left a town (a gate, the Adventure Log's leave, travel elsewhere): its tokens come off that town's grid, so
 * coming back sets them down at the gate they come in by. */
export async function clearTownTokens(cid: string, settlement: string, track: GroupColor): Promise<void> {
  const groups = await getPartyGroups(cid);
  await updateTownMap(cid, settlement, async t => {
    if (!t?.positions) return t;
    for (const name of Object.keys(t.positions)) if (trackOf(groups, name) === track) delete t.positions[name];
    return t;
  });
}

/** Tokens for a group's players with none on this town's grid yet: at their place's door, else the gate they came in
 * by. Mutates `town` (socketHandlers/worldMap.ts townStateFor, inside its write). */
export function seatTokens(cid: string, town: TownMap, names: string[], hub: string | null, entrance: TownPoint | null): void {
  const grid = gridOf(cid, town);
  const seat = (hub && doorOf(grid, town, hub)) || openCellNear(grid, entrance ?? { x: 0, y: 0 });
  for (const name of names) if (!town.positions?.[name]) (town.positions ??= {})[name] = { gx: seat.gx, gy: seat.gy };
}

