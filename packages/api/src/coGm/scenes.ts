// Scenes (docs/CO-GM.md, chunk 4c): the GM's saved maps (the arena library, storageArenas.ts), played on the table as
// themselves — not a copy, as a fight used to — so a door opened or a chest emptied there stays that way (saveDungeon
// writes a co-GM scene's layout back to the library).
import { trackOf, type Dungeon, type DungeonEntity, type GroupColor } from 'shared';
import { dungeonById, fightOf, fightsIn, occupantsOf, playerCharIds, playerSocketIds, registerDungeon, toSockets, unregisterDungeon } from '../state.ts';
import { clearDungeon, listCharacters, saveDungeon } from '../storage.ts';
import { readLibraryArena } from '../storageArenas.ts';
import { addTrack, getPartyGroups, moveMember, setTrackLocations } from '../partyGroups.ts';
import { inheritWorldSpot, settleMove } from '../socketHandlers/groups.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { standOnFloor } from '../testBattle/fight.ts';
import { GmRefusal } from './refusal.ts';
import { offerScenes } from './sceneOffer.ts';
import { showScenes } from './sceneBoard.ts';
import { freshNpcs } from './npcTokens.ts';

/** The scene as it stands on the table: live already, or read from the library and made live under its own id. */
export async function liveScene(cid: string, sceneId: string): Promise<Dungeon> {
  const live = dungeonById(cid, sceneId);
  if (live) return live;
  const saved = await readLibraryArena(cid, sceneId);
  if (!saved) throw new GmRefusal('No such scene');
  // A scene outlives what happens on it: never a fight's throwaway arena (the victory and leaving paths discard those).
  delete saved.arena;
  await freshNpcs(cid, saved); // met in a session since it was last on the table
  registerDungeon(cid, saved);
  return saved;
}

/** Takes the group onto the scene (everyone in it on its floor, shown the map), or off the table with null. A scene
 * left with nobody on it and no fight is unloaded: its library copy is the scene, and a stray dungeons/ file would
 * have a restart put the whole party in it (socketHandlers/connection.ts). */
export async function tableScene(cid: string, track: GroupColor, sceneId: string | null): Promise<void> {
  const groups = await getPartyGroups(cid);
  if (!groups.tracks.includes(track)) throw new GmRefusal('No such group');
  const scene = sceneId === null ? null : await liveScene(cid, sceneId);
  // Everyone in the group, offline too: they sit down again where the group is.
  const members = (await listCharacters(cid)).map(c => c.name).filter(name => trackOf(groups, name) === track);
  // Taken to the scene it's on again (an API restart lost it): anyone missing stands back on it.
  const left = groups.locations?.[track];
  const before = left && left !== scene?.id ? dungeonById(cid, left) : undefined;
  if (before) for (const name of members) delete before.positions?.[name];

  await setTrackLocations(cid, [track], scene?.id);
  if (scene) {
    standOnFloor(cid, scene, members.filter(name => !scene.positions?.[name]));
    await saveDungeon(cid, scene);
    broadcastDungeon(cid, scene);
  } else {
    toPlayers(cid, members).emit('dungeon:cleared');
  }
  if (before) await leftBehind(cid, before);
  // Gone in, the place's scene is offered no more; taken off, it's there to go back into.
  await offerScenes(cid, [track], false);
}

/** The live sockets of these players. */
export const toPlayers = (cid: string, names: string[]) => {
  const ids = playerCharIds.get(cid);
  return toSockets(names.map(n => playerSocketIds.get(ids?.get(n) ?? '')).filter((id): id is string => !!id));
};

/** A map someone just left: a scene with nobody on it and no fight is unloaded (its library copy is the scene, and a
 * stray dungeons/ file would have a restart put the whole party in it — socketHandlers/connection.ts); anything else
 * is shown again to whoever is still there. */
async function leftBehind(cid: string, d: Dungeon): Promise<void> {
  if (await readLibraryArena(cid, d.id) && !occupantsOf(cid, d.id).length && !fightsIn(cid).some(f => !f.ended && f.arenaId === d.id)) {
    unregisterDungeon(cid, d.id);
    await clearDungeon(cid, d.id);
  } else {
    await saveDungeon(cid, d);
    broadcastDungeon(cid, d);
  }
}

/** A player takes stairs paired to another scene: only them. They join a group already on that scene, or — alone in
 * their group — take the group with them, or else split off as a group of their own. Returns where they land, or why
 * they can't go. */
export async function takeSceneStairs(cid: string, from: Dungeon, stairs: DungeonEntity, name: string): Promise<{ gx: number; gy: number } | string> {
  if (fightOf(cid, name)) return 'Not in the middle of a fight.';
  const to = await liveScene(cid, stairs.linkScene!).catch(() => null);
  const target = to?.entities.find(e => e.id === stairs.linkTo && e.type === 'stairs');
  if (!to || !target) return 'Those stairs don\'t lead anywhere.';

  const groups = await getPartyGroups(cid);
  const roster = (await listCharacters(cid, { includeDead: true })).map(c => c.name);
  const mine = trackOf(groups, name);
  const there = groups.tracks.find(t => t !== mine && groups.locations?.[t] === to.id);
  const alone = roster.every(n => n === name || trackOf(groups, n) !== mine);
  const track = there ?? (alone ? mine : addTrack(groups, to.id));
  if (!track) return 'There is no room for another group.';
  if (track === mine) await setTrackLocations(cid, [mine], to.id);
  else {
    const transition = moveMember(groups, name, track, roster)!;
    if (!there) await inheritWorldSpot(cid, track, mine);
    await settleMove(cid, groups, track, transition, name, toPlayers(cid, [name]));
  }

  delete from.positions?.[name];
  const at = { gx: target.x, gy: target.y };
  (to.positions ??= {})[name] = at;
  await saveDungeon(cid, to);
  broadcastDungeon(cid, to);
  await leftBehind(cid, from);
  showScenes(cid);
  return at;
}
