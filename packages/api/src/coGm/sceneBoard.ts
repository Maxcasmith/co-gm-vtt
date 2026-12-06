// The GM's scene picker (docs/CO-GM.md, chunk 4c): every scene, and for each group the scene it's on and the scenes
// connected to it — paired by stairs to that scene, and the scene of the place the group is at. Sent to the GM seat
// whenever any of that may have changed.
import type { GmSceneGroup, GmScenes } from 'shared';
import { dungeonById, gmRoom, io } from '../state.ts';
import { readWorldMap } from '../storage.ts';
import { listLibraryArenas, readLibraryArena } from '../storageArenas.ts';
import { getPartyGroups } from '../partyGroups.ts';
import { cachedMeta } from './gateCache.ts';
import { placeOf } from './sceneOffer.ts';
import { logError } from '../logger.ts';

export async function sceneBoard(cid: string): Promise<GmScenes> {
  const [list, groups, map] = await Promise.all([listLibraryArenas(cid), getPartyGroups(cid), readWorldMap(cid)]);
  const known = new Set(list.map(s => s.id));
  const board: GmScenes = { scenes: list.map(({ id, name }) => ({ id, name })), groups: {} };
  for (const track of groups.tracks) {
    const loc = groups.locations?.[track];
    const at = loc && known.has(loc) ? loc : null;
    const scene = at ? dungeonById(cid, at) ?? await readLibraryArena(cid, at) : null;
    const place = await placeOf(cid, track);
    const linked = [...(scene?.entities ?? []).flatMap(e => (e.type === 'stairs' && e.linkScene ? [e.linkScene] : [])),
      ...(place && map?.locations[place]?.scene ? [map.locations[place].scene] : [])];
    const group: GmSceneGroup = { at, connected: [...new Set(linked)].filter(id => id !== at && known.has(id)) };
    board.groups[track] = group;
  }
  return board;
}

/** Sends the board to the GM seat — a co-GM game's only. */
export function showScenes(cid: string): void {
  if (cachedMeta(cid)?.mode !== 'co-gm') return;
  void sceneBoard(cid).then(board => io.to(gmRoom(cid)).emit('gm:scenes', board), err => logError('coGm/sceneBoard', err));
}
