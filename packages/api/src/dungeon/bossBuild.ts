import type { Character, Dungeon, DungeonEntity, DungeonRoom, GroupColor } from 'shared';
import { slugifyTheme, trackOf } from 'shared';
import { CAMPAIGNS_DIR, getConfig, listCharacters, saveDungeon } from '@/storage.ts';
import { getFeatureProvider } from '@/providers/index.ts';
import { getPartyGroups, toTracks } from '@/partyGroups.ts';
import { logError } from '@/logger.ts';
import { writeBossBuild } from './bossKit.ts';
import { roomAt, roomKey } from './index.ts';

/**
 * A dungeon boss's build stage (Max, 2026-10-23): its concept is written with the dungeon, its numbers and moves wait
 * for the party that actually reaches it — built in the background once a group comes within NEAR_ROOMS of its room
 * (or the moment a milestone brings it on), priced for that group's sheets as they stand. A fight that starts before
 * the build is done waits on it. One build per boss at a time; one lost to a restart starts again at the next trigger,
 * since the boss is still a concept.
 */

/** How many rooms away a group sets its boss building — time enough on a local model (about 25-30 s) before they're in. */
const NEAR_ROOMS = 2;
/** The same, in cells, for a dungeon whose rooms have no doorways recorded (connectsTo): straight-line distance. */
const NEAR_CELLS = 25;

const building = new Map<string, Promise<void>>();
const keyOf = (cid: string, e: DungeonEntity) => `${cid}:${e.id}`;

/** A boss whose concept is written and whose build isn't. */
export const needsBuild = (e: DungeonEntity): boolean => !!e.statBlock?.isBoss && e.statBlock.kitStage === 'concept';

/** Builds it for `party`, once: a second call while it runs gets the same job. Saves the dungeon when done. */
export function buildBoss(cid: string, dungeon: Dungeon, boss: DungeonEntity, party: Character[]): Promise<void> {
  const running = building.get(keyOf(cid, boss));
  if (running) return running;
  if (!needsBuild(boss) || !party.length) return Promise.resolve();
  const concept = boss.statBlock!;
  const job = (async () => {
    const adapter = getFeatureProvider(await getConfig(), 'dungeonGeneration');
    const lair = roomAt(dungeon, boss.x, boss.y);
    const built = await writeBossBuild(concept, party, adapter, () => {}, `${CAMPAIGNS_DIR}/${cid}/creatures/${slugifyTheme(concept.name)}`, lair ? roomKey(dungeon, lair) : undefined);
    boss.statBlock = { ...built, id: concept.id };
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
async function groupOf(cid: string, name: string): Promise<{ party: Character[]; track: GroupColor }> {
  const groups = await getPartyGroups(cid);
  const track = trackOf(groups, name);
  return { party: (await listCharacters(cid)).filter(c => trackOf(groups, c.name) === track), track };
}

/** A step by `name` to (gx, gy): any unbuilt boss within NEAR_ROOMS starts building for their group. */
export async function buildBossesNear(cid: string, dungeon: Dungeon, name: string, gx: number, gy: number): Promise<void> {
  const bosses = dungeon.entities.filter(e => needsBuild(e) && !building.has(keyOf(cid, e)));
  if (!bosses.length) return;
  const here = roomAt(dungeon, gx, gy);
  const near = bosses.filter(b => {
    const lair = roomAt(dungeon, b.x, b.y);
    const apart = here && lair ? roomsApart(dungeon, here, lair) : undefined;
    return apart !== undefined ? apart <= NEAR_ROOMS : Math.max(Math.abs(b.x - gx), Math.abs(b.y - gy)) <= NEAR_CELLS;
  });
  if (!near.length) return;
  const { party } = await groupOf(cid, name);
  for (const b of near) void buildBoss(cid, dungeon, b, party);
}

/** A milestone brought these on: any boss among them builds now, for everyone standing in the dungeon. */
export async function buildSpawnedBosses(cid: string, dungeon: Dungeon, spawned: DungeonEntity[]): Promise<void> {
  const bosses = spawned.filter(needsBuild);
  if (!bosses.length) return;
  const here = new Set(Object.keys(dungeon.positions ?? {}));
  const party = (await listCharacters(cid)).filter(c => here.has(c.name));
  for (const b of bosses) void buildBoss(cid, dungeon, b, party);
}

/** Before a fight with these: any boss among them still building (or never started) is finished first, the group shown
 * the DM thinking meanwhile. True when it waited — the caller re-checks the fight it was about to start. */
export async function bossesReady(cid: string, dungeon: Dungeon, entities: DungeonEntity[], triggeredBy: string): Promise<boolean> {
  const bosses = entities.filter(needsBuild);
  if (!bosses.length) return false;
  const { party, track } = await groupOf(cid, triggeredBy);
  const to = await toTracks(cid, [track]);
  to.emit('dm:thinking', true);
  try { await Promise.all(bosses.map(b => buildBoss(cid, dungeon, b, party))); }
  finally { to.emit('dm:thinking', false); }
  return true;
}
