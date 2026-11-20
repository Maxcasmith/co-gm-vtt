// What the DM is told about a town's streets: their names, where the group stands, and the address of every place
// the party knows — so an NPC who gives directions names only real streets, and a notice's address is on one.
import { isVisibleLocation, type TownMap, type WorldMapState } from 'shared';
import { readTownMap } from './storage.ts';
import { addressOf, formatAddress } from './townAddresses.ts';
import { hubOf } from './townMap.ts';

/** Lanes listed, nearest the group first — a capital has ~90; the far ones only cost tokens. */
const LANES_LISTED = 30;

/** The address of a place's building in town, as "4 Dry Street, west side". Null before the town is named. */
export function placeAddress(town: TownMap, slug: string): string | null {
  const b = town.buildings.find(x => x.place === slug);
  const a = b && addressOf(town, b);
  return a ? formatAddress(a) : null;
}

/** The "### Streets of X" block, for a group in `settlement` at `location`. Null before the town is laid out. */
export function streetsBlock(town: TownMap, map: WorldMapState, settlement: string, location: string | null): string | null {
  if (!town.ways?.length) return null;
  const hub = hubOf(map, settlement, location);
  const at = town.buildings.find(b => hub && b.place === hub) ?? { x: 0, y: 0 };
  const near = (i: number) => Math.min(...town.ways![i]!.path.map(p => Math.hypot(p.x - at.x, p.y - at.y)));
  const idx = town.ways.map((_, i) => i);
  const streets = idx.filter(i => town.ways![i]!.major).map(i => town.ways![i]!.name);
  const lanes = idx.filter(i => !town.ways![i]!.major).sort((a, b) => near(a) - near(b)).slice(0, LANES_LISTED).map(i => town.ways![i]!.name);
  const known = town.buildings
    .filter(b => b.place && b.place !== hub && map.locations[b.place] && isVisibleLocation(map.locations[b.place]!))
    .map(b => `- ${map.locations[b.place!]!.name}: ${formatAddress(addressOf(town, b)!)}`);
  const here = hub && placeAddress(town, hub);
  return [
    `### Streets of ${map.locations[settlement]?.name ?? settlement} — ground truth from the town map`,
    'Name only these streets. Never invent a street, a house number or a landmark on the way: directions come from the game.',
    here ? `The group is at ${map.locations[hub!]!.name}, ${here}.` : 'The group is out on the streets.',
    `Main streets: ${streets.join(', ')}.`,
    lanes.length ? `Lanes nearby: ${lanes.join(', ')}.` : '',
    known.length ? `Places the party knows:\n${known.join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

/** streetsBlock, read from storage. */
export async function townStreetsContext(cid: string, map: WorldMapState, settlement: string, location: string | null): Promise<string | null> {
  const town = await readTownMap(cid, settlement);
  return town && streetsBlock(town, map, settlement, location);
}
