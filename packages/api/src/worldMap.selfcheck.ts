// Runnable check for buildWorldMap — `tsx src/worldMap.selfcheck.ts` from packages/api. Asserts the
// generated map.json is sane from messy model output: missing/duplicate hexes resolved, the start
// (inside a town) shares the town's hex, reveal rules at the start, and roads join settlements
// over land without paving any location's own hex.
import assert from 'node:assert';
import { createTerrain, findRoute, hexDistance, hexKey, parseHexKey, terrainAnchors } from 'shared';
import { buildWorldMap, mapContext, npcMet, playerDescription, hintedHex, parseHint, placeAt, placeAtGroup, rumor, terrainFor, trackHex, travel, travelMessage, travelTo } from './worldMap.ts';

const map = buildWorldMap('check-seed', {
  regions: [
    { name: 'The Pembroke Coast', hex: { q: 0, r: 0 }, keyLocations: [
      { name: 'Saundersfoot', kind: 'settlement', hex: { q: 0, r: 0 }, water: 'coast' },
      { name: 'Tenby', kind: 'settlement', hex: { q: 5, r: -2 }, known: true },
      { name: 'Old Chapel', kind: 'site', hex: { q: 5, r: -2 } },          // collides with Tenby
    ] },
    { name: 'Preseli Hills', hex: { q: -2, r: -20 }, keyLocations: [
      { name: 'Crymych', kind: 'settlement' },                              // no hex at all
      { name: 'Carn Menyn', kind: 'site', hex: { q: '-3', r: '-22' }, terrain: 'mountain' },
    ] },
  ],
  startingLocation: { name: 'The Hope and Anchor', within: 'Saundersfoot' },
}, 50400);

const L = map.locations;
assert.deepStrictEqual(L['the-hope-and-anchor']!.hex, L['saundersfoot']!.hex, 'inn shares the town hex');
assert.strictEqual(L['the-hope-and-anchor']!.parent, 'saundersfoot');
assert.strictEqual(L['the-hope-and-anchor']!.kind, 'site');
assert.notDeepStrictEqual(L['old-chapel']!.hex, L['tenby']!.hex, 'collision pushed apart');
assert.strictEqual(hexDistance(L['old-chapel']!.hex, L['tenby']!.hex), 1, 'pushed to the nearest free hex');
assert.ok(hexDistance(L['crymych']!.hex, L['preseli-hills']!.hex) <= 10, 'missing hex placed near its region');
assert.deepStrictEqual(L['carn-menyn']!.hex, { q: -3, r: -22 }, 'string numbers coerced');
assert.strictEqual(L['carn-menyn']!.terrain, 'mountain');

// Reveal: start + adjacent + known lit; far unknown places hidden; the start is visited.
assert.ok(L['saundersfoot']!.revealed && L['the-hope-and-anchor']!.revealed);
assert.ok(L['tenby']!.revealed, 'known place lit');
assert.ok(!L['crymych']!.revealed, 'far unknown place hidden');
assert.strictEqual(L['saundersfoot']!.visitedAt, 50400);
assert.deepStrictEqual(map.groupHexes.blue, L['saundersfoot']!.hex, 'party starts on the start hex');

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
assert.deepStrictEqual(map.groupHexes.blue, L['tenby']!.hex);
assert.ok(L['old-chapel']!.revealed && t.revealed.includes('old-chapel'), 'adjacent place lit on arrival');
assert.strictEqual(L['tenby']!.visitedAt, 50400 + t.hours * 3600);
assert.strictEqual(L['saundersfoot']!.visitedAt, 50400, 'first visit time kept');
assert.ok(travelMessage(map, t).includes('at Tenby') && travelMessage(map, t).includes(`${t.hours} hour`), travelMessage(map, t));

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
assert.ok(ctx.startsWith('At: Saundersfoot. Ground: '), ctx);
assert.ok(ctx.includes('Region: The Pembroke Coast'), ctx);
assert.ok(/Tenby \(\d+ leagues [a-z-]+\)/.test(ctx), ctx);

console.log('worldMap (api) selfcheck passed —', map.roads.length, 'road hexes;', travelMessage(map, t));
