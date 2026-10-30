import type { Character, Dungeon, DungeonEntity, DungeonRoom, GroupColor } from 'shared';
import { slugifyTheme, trackOf } from 'shared';
import { CAMPAIGNS_DIR, getConfig, listCharacters, saveDungeon } from '@/storage.ts';
import { getFeatureProvider } from '@/providers/index.ts';
import { getPartyGroups, toTracks } from '@/partyGroups.ts';
import { logError } from '@/logger.ts';
import { anyMissing, fillBoss, filledFor, refitBoss, writeBossBuild } from './bossKit.ts';
import { roomAt, roomKey } from './index.ts';

/**
 * A dungeon boss's milestones (Max, 2026-10-23): it's built whole with the dungeon (dungeon/bossKit.ts writeBossKit), for
 * the campaign's party as it stood. Each milestone refits it to the group that's coming — a group within NEAR_ROOMS of
 * its room, one finding a clue to it, and last the fight itself: its numbers bought again for their sheets as they stand
 * now (refitBoss, no model), and anything that buys that it never had written — a new set piece or setback, its lair
 * actions once its room is known — written in the background (fillBoss). A fight that starts before that's done waits
 * on it. A boss still only a concept (no party at generation, or a dungeon from before) is built at its first milestone.
 * One job per boss at a time; one lost to a restart runs again at the next milestone.
 */

/** How many rooms away a group sets its boss building — time enough on a local model (about 25-30 s) before they're in. */
const NEAR_ROOMS = 2;
/** The same, in cells, for a dungeon whose rooms have no doorways recorded (connectsTo): straight-line distance. */
const NEAR_CELLS = 25;

const building = new Map<string, Promise<void>>();
const keyOf = (cid: string, e: DungeonEntity) => `${cid}:${e.id}`;

/** A boss whose concept is written and whose build isn't. */
export const needsBuild = (e: DungeonEntity): boolean => !!e.statBlock?.isBoss && e.statBlock.kitStage === 'concept';
/** A boss bought by point-buy — one a milestone can refit. */
const bought = (e: DungeonEntity): boolean => !!e.statBlock?.isBoss && !!e.statBlock.build && e.statBlock.kitStage !== 'concept';

/** Its room as a lair prompt reads it — written from what's discovered there by then — when the room it's fought in is
 * its lair; undefined when it isn't (lairsHere false: away from home, its lair's points go to its own threat). */
function lairOf(dungeon: Dungeon, boss: DungeonEntity): string | undefined {
  if (boss.statBlock?.lairsHere === false) return undefined;
  const lair = roomAt(dungeon, boss.x, boss.y);
  return lair ? roomKey(dungeon, lair) : undefined;
}

/**
 * One milestone for `party`: a concept built, a built boss refitted — at once when nothing new needs writing, else in
 * the background, a second call while that runs getting the same job. Saves the dungeon when anything changed.
 */
export function milestoneBoss(cid: string, dungeon: Dungeon, boss: DungeonEntity, party: Character[]): Promise<void> {
  const running = building.get(keyOf(cid, boss));
  if (running) return running;
  if (!party.length || !(needsBuild(boss) || bought(boss))) return Promise.resolve();
  const was = boss.statBlock!;
  const room = lairOf(dungeon, boss);
  if (bought(boss)) {
    const fit = refitBoss(was, party, !!room);
    if (!anyMissing(fit.missing) || filledFor(fit.boss)) {
      if (JSON.stringify(fit.boss) === JSON.stringify(was)) return Promise.resolve();
      boss.statBlock = { ...fit.boss, id: was.id };
      return saveDungeon(cid, dungeon).catch(err => logError('dungeon/bossBuild', err));
    }
  }
  const job = (async () => {
    const adapter = getFeatureProvider(await getConfig(), 'dungeonGeneration');
    const next = needsBuild(boss)
      ? await writeBossBuild(was, party, adapter, () => {}, `${CAMPAIGNS_DIR}/${cid}/creatures/${slugifyTheme(was.name)}`, room)
      : await fillBoss(was, party, adapter, () => {}, room);
    boss.statBlock = { ...next, id: was.id };
    await saveDungeon(cid, dungeon);
  })().catch(err => logError('dungeon/bossBuild', err)).finally(() => building.delete(keyOf(cid, boss)));
  building.set(keyOf(cid, boss), job);
  return job;
}

/** Rooms between two, through their doorways — undefined when the dungeon has none recorded. */
export function roomsApart(dungeon: Dungeon, from: DungeonRoom, to: DungeonRoom): number | undefined {
  if (!dungeon.rooms.some(r => r.connectsTo?.length)) return undefined;
  const seen = new Set([from.name]);
  let ring = [from];
  for (let steps = 0; ring.length; steps++) {
    if (ring.some(r => r.name === to.name)) return steps;
    ring = ring.flatMap(r => (r.connectsTo ?? []).filter(n => !seen.has(n)).map(n => (seen.add(n), dungeon.rooms.find(x => x.name === n))).filter((x): x is DungeonRoom => !!x));
  }
  return Infinity;
}

/** `name`'s group — the characters who'll walk in together — and its track. */
export async function groupOf(cid: string, name: string): Promise<{ party: Character[]; track: GroupColor }> {
  const groups = await getPartyGroups(cid);
  const track = trackOf(groups, name);
  return { party: (await listCharacters(cid)).filter(c => trackOf(groups, c.name) === track), track };
}

/** A step by `name` to (gx, gy): a milestone for any boss within NEAR_ROOMS, for their group. */
export async function buildBossesNear(cid: string, dungeon: Dungeon, name: string, gx: number, gy: number): Promise<void> {
  const bosses = dungeon.entities.filter(e => (needsBuild(e) || bought(e)) && !building.has(keyOf(cid, e)));
  if (!bosses.length) return;
  const here = roomAt(dungeon, gx, gy);
  const near = bosses.filter(b => {
    const lair = roomAt(dungeon, b.x, b.y);
    const apart = here && lair ? roomsApart(dungeon, here, lair) : undefined;
    return apart !== undefined ? apart <= NEAR_ROOMS : Math.max(Math.abs(b.x - gx), Math.abs(b.y - gy)) <= NEAR_CELLS;
  });
  if (!near.length) return;
  const { party } = await groupOf(cid, name);
  for (const b of near) void milestoneBoss(cid, dungeon, b, party);
}

/** `name` found a clue to the boss (a "-boss-clue-" hidden dressing): a milestone for every boss here, for their group. */
export async function bossClueFound(cid: string, dungeon: Dungeon, name: string): Promise<void> {
  const bosses = dungeon.entities.filter(e => (needsBuild(e) || bought(e)));
  if (!bosses.length) return;
  const { party } = await groupOf(cid, name);
  for (const b of bosses) void milestoneBoss(cid, dungeon, b, party);
}

/** A milestone brought these on: any boss among them builds now, for everyone standing in the dungeon. */
export async function buildSpawnedBosses(cid: string, dungeon: Dungeon, spawned: DungeonEntity[]): Promise<void> {
  const bosses = spawned.filter(needsBuild);
  if (!bosses.length) return;
  const here = new Set(Object.keys(dungeon.positions ?? {}));
  const party = (await listCharacters(cid)).filter(c => here.has(c.name));
  for (const b of bosses) void milestoneBoss(cid, dungeon, b, party);
}

/** Before a fight with these, its last milestone: every boss among them refitted to the group fighting it — and any
 * still building or with something new to write finished first, the group shown the DM thinking meanwhile. True when
 * it waited — the caller re-checks the fight it was about to start. */
export async function bossesReady(cid: string, dungeon: Dungeon, entities: DungeonEntity[], triggeredBy: string): Promise<boolean> {
  const bosses = entities.filter(e => needsBuild(e) || bought(e));
  if (!bosses.length) return false;
  const { party, track } = await groupOf(cid, triggeredBy);
  const jobs = bosses.map(b => milestoneBoss(cid, dungeon, b, party));
  if (!bosses.some(b => building.has(keyOf(cid, b)))) { await Promise.all(jobs); return false; }
  const to = await toTracks(cid, [track]);
  to.emit('dm:thinking', true);
  try { await Promise.all(jobs); }
  finally { to.emit('dm:thinking', false); }
  return true;
}
