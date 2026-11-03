// Runnable check for buildWorldMap — `tsx src/worldMap.selfcheck.ts` from packages/api. Asserts the
// generated map.json is sane from messy model output: missing/duplicate hexes resolved, the start
// (inside a town) shares the town's hex, reveal rules at the start, and roads join settlements
// over land without paving any location's own hex.
import assert from 'node:assert';
import { MAX_MARCH_HOURS, terrainHours, createTerrain, exhaustionPenalty, findRoute, hexDistance, hexKey, hexNeighbours, marchUsed, overtimeHours, parseHexKey, speedFt, terrainAnchors } from 'shared';
import { addPlacesInside, buildWorldMap, forcedMarchExhaustion, mapContext, marchRefusal, nearbyPlaceSlugs, npcMet, playerDescription, hintedHex, parseHint, placeAt, placeAtGroup, rumor, searchHex, searchMessage, terrainFor, trackHex, travel, travelMessage, travelTo, leaveTown, settlementOf } from './worldMap.ts';

const map = buildWorldMap('check-seed', [
  { slug: 'the-pembroke-coast', name: 'The Pembroke Coast', grid: { col: 2, row: 1 }, places: [
    { slug: 'saundersfoot', name: 'Saundersfoot', kind: 'settlement', hint: 'heart', water: 'coast' },
    { slug: 'tenby', name: 'Tenby', kind: 'settlement', hint: 'north-east, 4 leagues', known: true },
    { slug: 'old-chapel', name: 'Old Chapel', kind: 'site', hint: 'north-east, 4 leagues' },  // collides with Tenby
  ] },
  { slug: 'preseli-hills', name: 'Preseli Hills', grid: { col: 2, row: 0 }, places: [
    { slug: 'crymych', name: 'Crymych', kind: 'settlement' },                                // no hint at all
    { slug: 'carn-menyn', name: 'Carn Menyn', kind: 'site', hint: 'west, 2 leagues', terrain: 'mountain' },
  ] },
], 'saundersfoot', 50400);
addPlacesInside(map, 'saundersfoot', [{ slug: 'the-hope-and-anchor', name: 'The Hope and Anchor' }]);

const L = map.locations;
assert.deepStrictEqual(L['saundersfoot']!.hex, { q: 0, r: 0 }, 'starting region heart at the origin, capital on it');
assert.ok(Math.abs(hexDistance(L['tenby']!.hex, L['saundersfoot']!.hex) - 4) <= 1, 'placed along its hint (off-axis bearings round by a hex)');
assert.ok(L['tenby']!.hex.r < 0 && L['tenby']!.hex.q > 0, 'north-east is +q -r');
const northHeart = L['preseli-hills']!.hex;
assert.ok(hexDistance(northHeart, { q: 0, r: 0 }) >= 15 && hexDistance(northHeart, { q: 0, r: 0 }) <= 30, `next grid row sits 15–30 hexes away: ${JSON.stringify(northHeart)}`);
assert.ok(northHeart.r < 0, 'row above is north');
assert.deepStrictEqual(L['the-hope-and-anchor']!.hex, L['saundersfoot']!.hex, 'inn shares the town hex');
assert.strictEqual(L['the-hope-and-anchor']!.parent, 'saundersfoot');
assert.strictEqual(L['the-hope-and-anchor']!.kind, 'site');
assert.ok(L['the-hope-and-anchor']!.revealed && L['the-hope-and-anchor']!.visitedAt === 50400, 'inside the visited start town: lit and visited');
assert.notDeepStrictEqual(L['old-chapel']!.hex, L['tenby']!.hex, 'collision pushed apart');
assert.strictEqual(hexDistance(L['old-chapel']!.hex, L['tenby']!.hex), 1, 'pushed to the nearest free hex');
assert.ok(hexDistance(L['crymych']!.hex, northHeart) <= 10, 'no hint: placed near its region');
assert.strictEqual(L['carn-menyn']!.terrain, 'mountain');

// Reveal: start + adjacent + known lit; far unknown places hidden; the start is visited.
assert.ok(L['saundersfoot']!.revealed && L['the-hope-and-anchor']!.revealed);
assert.ok(L['tenby']!.revealed, 'known place lit');
assert.ok(!L['crymych']!.revealed, 'far unknown place hidden');
assert.strictEqual(L['saundersfoot']!.visitedAt, 50400);
assert.deepStrictEqual(map.groupHexes.blue, L['saundersfoot']!.hex, 'party starts on the start hex');
assert.strictEqual(map.towns?.blue, 'saundersfoot', 'party starts inside its starting town');
assert.strictEqual(settlementOf(map, 'the-hope-and-anchor'), 'saundersfoot', 'an inn is inside its town');
assert.strictEqual(settlementOf(map, 'carn-menyn'), null, 'a wilderness site is in no town');

// Roads: exist, avoid water and every location hex, and touch a neighbour of each joined settlement.
const terrainAt = createTerrain({ seed: map.seed, anchors: terrainAnchors(map), roads: map.roads });
assert.ok(map.roads.length > 0, 'roads built');
const anchorKeys = new Set(Object.values(L).map(l => hexKey(l.hex)));
for (const k of map.roads) {
  assert.ok(!anchorKeys.has(k), `road ${k} is not on a location hex`);
  assert.strictEqual(terrainAt(parseHexKey(k)), 'road');
}
assert.ok(map.roads.some(k => hexDistance(parseHexKey(k), L['tenby']!.hex) === 1), 'a road reaches Tenby');

// Standing in Saundersfoot means Saundersfoot, not the inn inside it.
assert.strictEqual(placeAt(map, L['saundersfoot']!.hex), 'saundersfoot');
assert.deepStrictEqual(trackHex(map, 'green'), trackHex(map, 'blue'), 'an unmoved track stands where the party started');

// A bad route changes nothing.
const before = JSON.stringify(map);
assert.strictEqual(travel(map, 'blue', [{ q: 40, r: 40 }], h => h), null, 'non-adjacent route refused');
assert.strictEqual(JSON.stringify(map), before);

// Travel to Tenby: moves the group, lights Old Chapel next door, marks Tenby visited at arrival time.
const route = findRoute(terrainFor(map), trackHex(map, 'blue'), L['tenby']!.hex)!;
const t = travel(map, 'blue', route.hexes, hours => 50400 + hours * 3600)!;
assert.strictEqual(t.hours, route.hours);
assert.strictEqual(t.arrivedAt, 'tenby');
assert.strictEqual(map.towns?.blue, 'tenby', 'arriving at a town walks into it');
assert.deepStrictEqual(map.groupHexes.blue, L['tenby']!.hex);
assert.ok(L['old-chapel']!.revealed && t.revealed.includes('old-chapel'), 'adjacent place lit on arrival');
assert.strictEqual(L['tenby']!.visitedAt, 50400 + t.hours * 3600);
assert.strictEqual(L['saundersfoot']!.visitedAt, 50400, 'first visit time kept');
assert.strictEqual(marchUsed(map, 'blue'), t.hours, 'the trip is on the march');
assert.ok(travelMessage(map, t).includes('arriving at Tenby') && travelMessage(map, t).includes(`${t.hours} hour`), travelMessage(map, t));

// ── Forced march, discovery stops, search ──────────────────────────────────
// Exhaustion rules (2024): −2 per level on d20 tests, −5 ft speed per level, floored at 0.
assert.strictEqual(exhaustionPenalty(0), 0);
assert.strictEqual(exhaustionPenalty(3), -6);
assert.strictEqual(speedFt({ speed: 30, exhaustion: 2 }), 20);
assert.strictEqual(speedFt({ speed: 25, exhaustion: 6 }), 0);
// Overtime starts on the 9th hour.
assert.strictEqual(overtimeHours(0, 8), 0);
assert.strictEqual(overtimeHours(7, 4), 3);
assert.strictEqual(overtimeHours(9, 2), 2);
// Each overtime hour, each member: 50%. Alternating rand → one level per two hours each.
let flip = 0;
assert.deepStrictEqual(forcedMarchExhaustion(['Ana', 'Bryn'], 3, () => (flip++ % 2 ? 0.9 : 0.1)), { Ana: 2, Bryn: 1 });
assert.deepStrictEqual(forcedMarchExhaustion(['Ana'], 0), {});

{
  // A fresh map with nothing near Home.
  const m = buildWorldMap('march-seed', [{ slug: 'wilds', name: 'Wilds', places: [
    { slug: 'home', name: 'Home', kind: 'settlement', hint: 'heart' },
  ] }], 'home', 0);
  // A straight dry line of 6 hexes out from Home; a camp off one side of its 3rd hex, a cave off
  // the other side of its 1st.
  const dirs = hexNeighbours({ q: 0, r: 0 });
  const at = (d: number, k: number) => ({ q: dirs[d]!.q * k, r: dirs[d]!.r * k });
  const dir = [0, 1, 2, 3, 4, 5].find(d => [1, 2, 3, 4, 5, 6].every(k => terrainFor(m)(at(d, k)) !== 'water'));
  assert.ok(dir !== undefined, 'some straight dry line out of Home');
  const line = [1, 2, 3, 4, 5, 6].map(k => at(dir, k));
  const side = dirs[(dir + 1) % 6]!, other = dirs[(dir + 4) % 6]!;
  const campHex = { q: line[2]!.q + side.q, r: line[2]!.r + side.r };
  const caveHex = { q: line[0]!.q + other.q, r: line[0]!.r + other.r };
  m.locations['camp'] = { name: 'Blackmere Camp', hex: campHex, kind: 'site', type: 'camp', known: false, revealed: false, aliases: [] };
  m.locations['cave'] = { name: 'Hollow Cave', hex: caveHex, kind: 'site', type: 'cave', known: false, revealed: false, aliases: [] };
  const tAt = terrainFor(m);
  const firstLit = line.findIndex(h => hexDistance(h, campHex) <= 1);
  // Discovering city interiors and region labels must not interrupt an overland route.
  const interiors = structuredClone(m);
  delete interiors.locations['camp'];
  interiors.locations['city'] = { name: 'Known City', hex: campHex, kind: 'settlement', known: true, revealed: true, aliases: [] };
  interiors.locations['district'] = { name: 'Market District', hex: line[0]!, kind: 'site', parent: 'city', known: false, revealed: false, aliases: [] };
  interiors.locations['shop'] = { name: 'New Shop', hex: line[0]!, kind: 'site', parent: 'district', known: false, revealed: false, aliases: [] };
  interiors.locations['region-label'] = { name: 'New Region', hex: line[0]!, kind: 'region', known: false, revealed: false, aliases: [] };
  const uninterrupted = travel(interiors, 'blue', line, h => h)!;
  assert.deepStrictEqual(uninterrupted.to, line.at(-1), 'settlement interiors and regions do not stop a march');
  assert.deepStrictEqual(uninterrupted.remaining, [], 'no route left after passing city interiors');
  assert.ok(interiors.locations['shop']!.revealed, 'passing discoveries still reveal interior details');
  // An unrevealed but already known settlement is not a new discovery either.
  const known = structuredClone(m);
  known.locations['camp']!.known = true;
  assert.deepStrictEqual(travel(known, 'blue', line, h => h)!.remaining, [], 'known destinations do not interrupt');
  const r = travel(m, 'blue', line, h => h)!;
  assert.ok(r.remaining.length > 0, 'stopped early on discovery');
  assert.deepStrictEqual(r.to, line[firstLit], 'stopped on the first hex that saw the camp');
  assert.deepStrictEqual(r.remaining, line.slice(firstLit + 1), 'the rest of the route is kept');
  assert.ok(m.locations['camp']!.revealed, 'camp lit');
  assert.ok(!m.locations['cave']!.revealed, 'a cave is never seen in passing');
  assert.strictEqual(marchUsed(m, 'blue'), r.hours, 'only walked hours count');
  assert.ok(travelMessage(m, r).includes('discovered Blackmere Camp'), travelMessage(m, r));

  // Searching finds the cave only on its own hex.
  m.groupHexes.blue = line[0]!;
  const miss = searchHex(m, 'blue')!;
  assert.deepStrictEqual(miss.found, [], 'search next to the cave finds nothing');
  assert.strictEqual(miss.hours, terrainHours(tAt(line[0]!) as Exclude<ReturnType<typeof tAt>, 'water'>, tAt.snowy(line[0]!)));
  assert.ok(searchMessage(m, miss).includes('nothing of note'));
  m.groupHexes.blue = caveHex;
  const hit = searchHex(m, 'blue')!;
  assert.deepStrictEqual(hit.found, ['cave']);
  assert.ok(m.locations['cave']!.revealed && searchMessage(m, hit).includes('finds Hollow Cave'));

  // The cap: nothing past 14 hours before a long rest; the map is untouched by a refused trip.
  m.marchHours = { blue: MAX_MARCH_HOURS - 1 };
  assert.ok(marchRefusal(m, 'blue', 2));
  assert.strictEqual(marchRefusal(m, 'blue', 1), null);
  m.marchHours = { blue: MAX_MARCH_HOURS };
  const snapshot = JSON.stringify(m);
  assert.strictEqual(travel(m, 'blue', [line[0]!], h => h), null, 'over-cap trip refused');
  assert.strictEqual(searchHex(m, 'blue'), null, 'over-cap search refused');
  assert.strictEqual(JSON.stringify(m), snapshot);

  // A forced travel event stops the group on the first hex and keeps the rest of the route; the
  // next trip leaves it behind, and an unforced roll within the cooldown never strikes.
  m.marchHours = {};
  m.groupHexes.blue = { q: 0, r: 0 };
  const forced = travel(m, 'blue', line, h => h, { rand: () => 0.99, force: true, nemeses: [] })!;
  assert.ok(forced.event, 'event struck');
  assert.deepStrictEqual(forced.to, line[0], 'stopped on the event hex');
  assert.deepStrictEqual(forced.remaining, line.slice(1));
  assert.strictEqual(m.events?.blue, forced.event!.event);
  assert.ok(travelMessage(m, forced).includes('brings them up short'), travelMessage(m, forced));
  const onward = travel(m, 'blue', [line[1]!], h => h, { rand: () => 0, force: false, nemeses: [] })!;
  assert.strictEqual(onward.event, undefined, 'cooldown: no event straight after one');
  assert.strictEqual(m.events?.blue, undefined, 'setting out leaves the event behind');
}

// Rumor hints.
assert.deepStrictEqual(parseHint('two days north-east'), { degrees: 45, hexes: 16 });
assert.deepStrictEqual(parseHint('12 miles south of the ford'), { degrees: 270, hexes: 4 });
assert.deepStrictEqual(parseHint('somewhere NorthWest'), { degrees: 135 });
assert.deepStrictEqual(parseHint('a league off'), { hexes: 1 });
assert.deepStrictEqual(parseHint(undefined), {});
const tenby = L['tenby']!.hex;
const north = hintedHex(map, tenby, '3 leagues north', 'x');
assert.ok(north.r < tenby.r && hexDistance(north, tenby) >= 2 && hexDistance(north, tenby) <= 4, `north of Tenby: ${JSON.stringify(north)}`);
assert.notStrictEqual(terrainFor(map)(hintedHex(map, tenby, undefined, 'y')), 'water');

// RUMOR: known-but-hidden place just lights; a new one is placed and lit.
assert.ok(!L['crymych']!.revealed);
assert.strictEqual(rumor(map, 'crymych', 'Crymych', 'far north', tenby), false);
assert.ok(L['crymych']!.revealed, 'rumor lights a hidden place');
assert.strictEqual(rumor(map, 'caldey-priory', 'Caldey Priory', 'two days south', tenby), true);
assert.ok(L['caldey-priory']!.revealed && L['caldey-priory']!.hex.r > tenby.r, 'new rumored place lies south');

// TRAVEL (narrated): moves to a place on the map, refuses one that isn't.
assert.strictEqual(travelTo(map, 'blue', 'nowhere-at-all', 1), false);
assert.ok(leaveTown(map, 'blue') && map.towns?.blue === undefined, 'LEAVE: out of Tenby, still on its hex');
assert.ok(placeAtGroup(map, 'blue', 'roadside-shrine', 'Roadside Shrine', 1));
assert.strictEqual(L['roadside-shrine']!.parent, undefined, 'a place found just outside the walls is not in the town');
delete L['roadside-shrine'];
assert.deepStrictEqual(map.groupHexes.blue, L['tenby']!.hex);
assert.strictEqual(leaveTown(map, 'blue'), false, 'already outside');
assert.strictEqual(travelTo(map, 'blue', 'the-hope-and-anchor', 90), true);
assert.strictEqual(map.towns?.blue, 'saundersfoot', 'TRAVEL to a place in a town puts the group in that town');
assert.strictEqual(travelTo(map, 'blue', 'crymych', 99), true);
assert.deepStrictEqual(map.groupHexes.blue, L['crymych']!.hex);
assert.strictEqual(L['crymych']!.visitedAt, 99);

// SCENE_BUILD: a new place goes where the group stands, inside the place already there.
assert.strictEqual(placeAtGroup(map, 'blue', 'the-drovers-arms', "The Drover's Arms", 100), true);
assert.strictEqual(L['the-drovers-arms']!.parent, 'crymych');
assert.deepStrictEqual(L['the-drovers-arms']!.hex, L['crymych']!.hex);
assert.strictEqual(placeAtGroup(map, 'blue', 'the-drovers-arms', "The Drover's Arms", 200), false, 'existing place untouched');

// Player-safe text: no frontmatter, title, closed-door paragraph, standings, or DM Notes.
const md = `---\ntitle: Tenby\n---\n\n# Tenby\n\nA walled harbour town.\n\nElsewhere here: the smugglers' cellar under the chapel.\n\nParty standing:\n- Ev — 55 — trusted\n\n## Session Notes\nWe met the harbourmaster.\n\n## DM Notes\n- The harbourmaster is the smuggler.\n`;
assert.strictEqual(playerDescription(md), 'A walled harbour town.');
assert.ok(npcMet('# Gault\n\n## Observed\n- Big, patient.\n'));
assert.ok(!npcMet('# Gault\n\n**Secret:** tunnel\n\n## Observed\n'), 'world-gen NPC not yet met');

// DM context: where the group is, the ground, region, and known places nearby with bearings.
map.groupHexes.red = L['saundersfoot']!.hex;
const ctx = mapContext(map, 'red');
assert.ok(ctx.startsWith('At: just outside Saundersfoot') && ctx.includes('Ground: '), ctx);
map.towns = { ...map.towns, red: 'saundersfoot' };
assert.ok(mapContext(map, 'red').startsWith('At: inside Saundersfoot (emit [[LEAVE:Saundersfoot]]'), mapContext(map, 'red'));
assert.ok(ctx.includes('Region: The Pembroke Coast'), ctx);
assert.ok(/Tenby \(\d+ leagues [a-z-]+\)/.test(ctx), ctx);

// Place names the DM gets are scoped to the group's region and surroundings, not the whole world.
const near = nearbyPlaceSlugs(map, L['saundersfoot']!.hex);
assert.ok(near.includes('tenby') && near.includes('the-pembroke-coast'), `own region's places listed: ${near}`);
assert.ok(!near.includes('carn-menyn') && !near.includes('preseli-hills'), `a far region's places are not: ${near}`);

console.log('worldMap (api) selfcheck passed —', map.roads.length, 'road hexes;', travelMessage(map, t));
