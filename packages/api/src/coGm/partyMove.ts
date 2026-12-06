import { unrevealedAround, type GmPartyTo, type GroupColor } from 'shared';
import { readManifest, updateWorldMap } from '../storageWorld.ts';
import { getPartyGroups, updateScene } from '../partyGroups.ts';
import { leaveTown, placeAt, terrainFor, travelTo } from '../worldMap.ts';
import { GmRefusal } from './refusal.ts';

/** `gm:party:move` (docs/CO-GM.md, chunk 4a): the GM puts a party group anywhere on the world map at once — no march,
 * no hours on the clock, no travel event. What it lands next to is lit, as on any arrival. */
export async function moveParty(cid: string, track: GroupColor, to: GmPartyTo): Promise<void> {
  if (!(await getPartyGroups(cid)).tracks.includes(track)) throw new GmRefusal('No such group');
  const now = (await readManifest(cid))?.worldTimeSecs ?? 43200;
  const moved = await updateWorldMap(cid, (map): { refusal: string } | { at: string | null } => {
    if (to && 'out' in to) return leaveTown(map, track) ? { at: placeAt(map, map.groupHexes[track]!) } : { refusal: "That group isn't in a town" };
    if (to && 'place' in to) {
      const place = map.locations[to.place];
      if (!place) return { refusal: `${to.place} isn't on the map` };
      if (place.kind === 'region') return { refusal: "A region isn't somewhere to stand — pick a hex in it" };
      travelTo(map, track, to.place, now);
      return { at: to.place };
    }
    const hex = to && 'hex' in to ? to.hex : undefined;
    if (!hex || !Number.isInteger(hex.q) || !Number.isInteger(hex.r)) return { refusal: 'Pick a hex' };
    if (terrainFor(map)(hex) === 'water') return { refusal: 'That hex is sea' };
    leaveTown(map, track);
    map.groupHexes[track] = hex;
    if (map.marches) delete map.marches[track];
    for (const s of unrevealedAround(map, hex)) map.locations[s]!.revealed = true;
    return { at: placeAt(map, hex) };
  });
  if (!moved) throw new GmRefusal('Make the world map first');
  if ('refusal' in moved) throw new GmRefusal(moved.refusal);
  await updateScene(cid, [track], scene => {
    scene.currentLocation = moved.at;
    scene.npcs = [];
    scene.factions = [];
    scene.connectedZones = [];
  });
}
