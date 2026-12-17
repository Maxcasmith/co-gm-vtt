// A scene linked to a place (docs/CO-GM.md, chunk 4c): the GM links one of their scenes to a place on the world map;
// a group arriving there is asked whether to go in (scene:offer, arrived), is reminded while it stays (the Enter
// button), and goes in — the whole group — when one of them says so. Players leave a scene only by its stairs or the GM.
import { trackOf, type GroupColor, type SceneOffer } from 'shared';
import { campaignPlayers, fightOf, playerCharIds } from '../state.ts';
import { emptyManifest, readManifest, readWorldMap, updateWorldMap } from '../storage.ts';
import { readLibraryArena } from '../storageArenas.ts';
import { getPartyGroups, sceneFor } from '../partyGroups.ts';
import { cachedMeta } from './gateCache.ts';
import { GmRefusal } from './refusal.ts';
import { tableScene, toPlayers } from './scenes.ts';
import { showScenes } from './sceneBoard.ts';
import { linkRoom } from './npcHomes.ts';

/** Where the group is on the world map: its scene's current place. */
export async function placeOf(cid: string, track: GroupColor): Promise<string | null> {
  return (await sceneFor(cid, await readManifest(cid) ?? emptyManifest(), [track])).currentLocation ?? null;
}

/** The scene at the group's place, unless the group is on it already. */
async function offerAt(cid: string, track: GroupColor, arrived: boolean): Promise<SceneOffer | null> {
  const place = await placeOf(cid, track);
  const sceneId = place ? (await readWorldMap(cid))?.locations[place]?.scene : undefined;
  const scene = sceneId ? await readLibraryArena(cid, sceneId) : null;
  if (!sceneId || !scene || (await getPartyGroups(cid)).locations?.[track] === sceneId) return null;
  return { sceneId, name: scene.name, arrived };
}

/** The offer standing for this player now — sent when they sit down at the table. */
export async function sceneOfferFor(cid: string, player: string, arrived = false): Promise<SceneOffer | null> {
  return offerAt(cid, trackOf(await getPartyGroups(cid), player), arrived);
}

/** Tells these groups (null: every group) what waits where they are — the scene there, or none; `arrived` when they
 * just got there. */
export async function offerScenes(cid: string, tracks: GroupColor[] | null, arrived = true): Promise<void> {
  if (cachedMeta(cid)?.mode !== 'co-gm') return;
  const groups = await getPartyGroups(cid);
  const roster = [...new Set([...(campaignPlayers.get(cid) ?? []), ...(playerCharIds.get(cid)?.keys() ?? [])])];
  for (const track of tracks ?? groups.tracks) {
    toPlayers(cid, roster.filter(n => trackOf(groups, n) === track)).emit('scene:offer', await offerAt(cid, track, arrived));
  }
  showScenes(cid);
}

/** The GM links a scene to a place (null unlinks it). A group already there is offered it at once. */
export async function linkScene(cid: string, place: unknown, sceneId: unknown): Promise<void> {
  if (typeof place !== 'string') throw new GmRefusal('No such place');
  if (sceneId !== null && (typeof sceneId !== 'string' || !(await readLibraryArena(cid, sceneId)))) throw new GmRefusal('No such scene');
  const linked = await updateWorldMap(cid, map => {
    const at = map.locations[place];
    if (!at) return false;
    if (sceneId) at.scene = sceneId; else delete at.scene;
    return true;
  });
  if (!linked) throw new GmRefusal('No such place');
  if (typeof sceneId === 'string') await linkRoom(cid, sceneId, place);
  const groups = await getPartyGroups(cid);
  const here: GroupColor[] = [];
  for (const t of groups.tracks) if (await placeOf(cid, t) === place) here.push(t);
  if (here.length) await offerScenes(cid, here);
}

/** A player takes their whole group into the scene at the place it's at. */
export async function enterScene(cid: string, player: string, sceneId: unknown): Promise<void> {
  if (fightOf(cid, player)) throw new GmRefusal('Not in the middle of a fight');
  const offer = await sceneOfferFor(cid, player);
  if (!offer || offer.sceneId !== sceneId) throw new GmRefusal("That scene isn't here");
  await tableScene(cid, trackOf(await getPartyGroups(cid), player), offer.sceneId);
}
