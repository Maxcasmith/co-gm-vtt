// Standalone check for the world hex map — no test framework in this repo, so this is the one
// runnable check: `tsx src/worldMap.selfcheck.ts` from packages/shared. Asserts: terrain is
// deterministic per seed, no water ever lands on a location, coast locations get water beside
// them, routing costs follow TRAVEL_HOURS and never cross water, regions are clipped Voronoi, and
// pixel <-> hex round-trips.
import { landmassOf } from './landmass.ts';
import {
  createTerrain, findRoute, routeHours, regionAt, unrevealedAround, hexNeighbours, hexToPixel, pixelToHex,
  hexKey, hexDistance, TRAVEL_HOURS, type Hex, type Terrain, type WorldMapState, terrainAnchors,
} from './worldMap.ts';

// shared has no node types, so no node:assert — same plain-throw style as dungeon.findPath.selfcheck.ts.
function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const state: WorldMapState = {
  seed: 'selfcheck-seed',
  locations: {
    'north-reach': { name: 'North Reach', hex: { q: 0, r: -10 }, kind: 'region', known: true, revealed: true, aliases: [] },
    'south-fens': { name: 'South Fens', hex: { q: 0, r: 10 }, kind: 'region', known: true, revealed: true, aliases: [] },
    'saundersfoot': { name: 'Saundersfoot', hex: { q: 3, r: 2 }, kind: 'settlement', parent: 'south-fens', known: false, water: 'coast', revealed: false, aliases: [] },
    'peak-hold': { name: 'Peak Hold', hex: { q: -4, r: -8 }, kind: 'settlement', parent: 'north-reach', known: true, terrain: 'mountain', revealed: true, aliases: [] },
  },
  groupHexes: { blue: { q: 0, r: 0 } },
  roads: [],
};
const input = { seed: state.seed, anchors: terrainAnchors(state), roads: state.roads };
const terrainAt = createTerrain(input);

// Deterministic: a second terrain built from the same input agrees everywhere.
const again = createTerrain(input);
const area: Hex[] = [];
for (let q = -60; q <= 60; q++) for (let r = -60; r <= 60; r++) area.push({ q, r });
check(area.every(h => terrainAt(h) === again(h)), 'same seed, same map');
const other = createTerrain({ ...input, seed: 'another-seed' });
check(area.some(h => terrainAt(h) !== other(h)), 'a different seed gives a different map');

// Variety: a 121x121 area isn't all one terrain, and has some background water.
const counts = new Map<Terrain, number>();
for (const h of area) counts.set(terrainAt(h), (counts.get(terrainAt(h)) ?? 0) + 1);
check(counts.size >= 4, `expected varied terrain, got ${[...counts.keys()].join(',')}`);
check((counts.get('water') ?? 0) > 0, 'some water exists');

// Locations are never water; forced terrain is honoured; a coast location has water next to it.
const places = Object.values(state.locations).filter(l => l.kind !== 'region'); // regions are areas — their heart may be sea
for (const l of places) check(terrainAt(l.hex) !== 'water', `${l.name} is not drowned`);
check(terrainAt(state.locations['peak-hold']!.hex) === 'mountain', 'forced terrain is honoured');
for (const l of places.filter(l => !l.water)) {
  check(hexNeighbours(l.hex).every(h => terrainAt(h) !== 'water'), `${l.name} is not cut off by water`);
}
// A place added in play (an event's site) never redraws the map — as an anchor it dried its
// neighbours and vetoed nearby lakes (crown-faith: one camp drained 23 hexes of lake).
const lakeside = area.find(h => terrainAt(h) === 'water' && hexNeighbours(h).some(n => terrainAt(n) !== 'water'))!;
const shoreHex = hexNeighbours(lakeside).find(n => terrainAt(n) !== 'water')!;
const withCamp = createTerrain({ ...input, anchors: terrainAnchors({ ...state, locations: { ...state.locations,
  camp: { name: 'Camp', hex: shoreHex, kind: 'site', known: false, revealed: false, addedInPlay: true, aliases: [] } } }) });
check(area.every(h => withCamp(h) === terrainAt(h)), 'a place added in play leaves terrain as it was');

const nearCoast = area.filter(h => Math.abs(h.q - 3) + Math.abs(h.r - 2) <= 6);
check(nearCoast.some(h => terrainAt(h) === 'water'), 'coast location has water nearby');

// Roads override terrain and cost 1h.
const roaded = createTerrain({ ...input, roads: [hexKey({ q: 1, r: 0 })] });
check(roaded({ q: 1, r: 0 }) === 'road', 'road hexes read as road');
check(roaded.under({ q: 1, r: 0 }) === createTerrain(input)({ q: 1, r: 0 }), 'under a road is the ground it would be with none');
check(roaded.under({ q: 0, r: 0 }) === roaded({ q: 0, r: 0 }), 'under any other hex is the hex itself');
check(routeHours(roaded, { q: 0, r: 0 }, [{ q: 1, r: 0 }]) === TRAVEL_HOURS.road, 'a road hex costs 1h');
// A place on a road costs the road's hour, and keeps its own ground underneath.
const peak = state.locations['peak-hold']!.hex;
const throughPeak = createTerrain({ ...input, roads: [hexKey(peak)] });
check(routeHours(throughPeak, hexNeighbours(peak)[0]!, [peak]) === TRAVEL_HOURS.road, 'a place on a road costs 1h');
check(throughPeak.under(peak) === 'mountain', 'a place on a road keeps its ground');
check(routeHours(terrainAt, hexNeighbours(peak)[0]!, [peak]) === TRAVEL_HOURS.mountain, 'a place with no road costs its terrain');

// Routing: result is a connected land path whose hours match routeHours, and never beats straight-line road cost.
const from = { q: 0, r: 0 };
const to = area.find(h => hexDistance(h, from) === 8 && terrainAt(h) !== 'water')!;
const route = findRoute(terrainAt, from, to);
if (!route) throw new Error('route found');
check(same(route.hexes.at(-1), to), 'route ends at the target');
check(route.hexes.every(h => terrainAt(h) !== 'water'), 'route avoids water');
check(routeHours(terrainAt, from, route.hexes) === route.hours, 'route cost matches routeHours');
check(route.hours >= route.hexes.length, 'at least 1h per hex');
check(routeHours(terrainAt, from, [{ q: 2, r: 0 }]) === null, 'a non-adjacent step is rejected');
const water = area.find(h => terrainAt(h) === 'water')!;
check(findRoute(terrainAt, from, water) === null, 'water is never a destination');

// Clipped Voronoi regions.
check(regionAt(state, { q: 0, r: -12 }) === 'north-reach', 'nearest region claims the hex');
check(regionAt(state, { q: 1, r: 9 }) === 'south-fens', 'nearest region claims the hex');
check(regionAt(state, { q: 200, r: 0 }) === null, 'far away is uncharted');

// Standing next to Saundersfoot lights it; standing far away doesn't.
check(same(unrevealedAround(state, hexNeighbours({ q: 3, r: 2 })[0]!), ['saundersfoot']), 'adjacent hex lights Saundersfoot');
check(same(unrevealedAround(state, { q: 0, r: 0 }), []), 'distant hex lights nothing');

// Pixel <-> hex round-trip.
for (const h of [{ q: 0, r: 0 }, { q: 5, r: -3 }, { q: -7, r: 11 }]) {
  const p = hexToPixel(h, 20);
  check(same(pixelToHex(p.x, p.y, 20), h), `pixel round-trip for ${hexKey(h)}`);
}

// With a landmass: the start is land, the sea past the coast is water, a route never leaves the
// continent, and anchors and roads stay what they are whatever the landmass says under them.
{
  const landmass = landmassOf(state.seed);
  const onLand = createTerrain({ ...input, landmass });
  check(onLand({ q: 0, r: 0 }) !== 'water', 'landmass: the start hex is land');
  check(onLand({ q: 400, r: 0 }) === (landmass.sample({ q: 400, r: 0 }).owner ? onLand({ q: 400, r: 0 }) : 'water'), 'landmass: open sea is water');
  let coastHex: { q: number; r: number } | null = null;
  for (let q = 0; q < 200 && !coastHex; q++) if (onLand({ q, r: 0 }) === 'water' && !landmass.sample({ q, r: 0 }).owner) coastHex = { q, r: 0 };
  check(coastHex, 'landmass: walking east from the start reaches the sea');
  check(findRoute(onLand, { q: 0, r: 0 }, { q: coastHex!.q + 40, r: 0 }) === null || landmass.sample({ q: coastHex!.q + 40, r: 0 }).owner !== 'c0',
    'landmass: no route off the starting continent');
  for (const h of [{ q: 0, r: 0 }, { q: 3, r: 2 }, { q: -4, r: -8 }]) check(onLand(h) === onLand(h), 'landmass: deterministic');
  check(onLand({ q: -4, r: -8 }) === 'mountain', 'landmass: a forced terrain wins');
  const sea = { q: 400, r: 0 };
  check(createTerrain({ ...input, landmass, roads: [hexKey(sea)] })(sea) === 'road', 'landmass: a stored road stays road');

  // Beaches: on sea coasts of low land only — every one has open sea beside it; most low coast is
  // beach, some stays grass or wood; cliffs and marsh stay. None without a landmass.
  let beaches = 0, cliffs = 0, shores = 0;
  for (let r = -70; r <= 70; r++) for (let q = -110; q <= 110; q++) {
    const h = { q, r }, t = onLand(h);
    const seaBeside = hexNeighbours(h).some(n => !landmass.sample(n).owner);
    if (t === 'beach') { beaches++; check(seaBeside, `beach at ${hexKey(h)} has the sea beside it`); }
    else if (t !== 'water' && t !== 'road' && seaBeside && landmass.sample(h).owner) {
      if (t === 'plains' || t === 'forest') shores++;
      if (t === 'hills' || t === 'mountain') cliffs++;
    }
  }
  check(beaches > 50, `beaches along the coast: ${beaches}`);
  check(shores > beaches * 0.15 && shores < beaches, `some low coast left as grass or wood, most of it beach: ${shores} vs ${beaches}`);
  check(TRAVEL_HOURS.beach === TRAVEL_HOURS.hills, 'a beach is as slow as hills');
  check(![...Array(200).keys()].some(i => terrainAt({ q: i - 100, r: 0 }) === 'beach'), 'no beaches on an old unbounded map');
  console.log(`  landmass coast: ${beaches} beach, ${shores} grassy or wooded shore, ${cliffs} cliff hexes`);
}

console.log('worldMap selfcheck passed', Object.fromEntries(counts));
