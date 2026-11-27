// Runnable check for points of interest — `npx tsx src/pointOfInterest.selfcheck.ts` from packages/api.
// Asserts: the reply is read by name, then by order; anything but "open" is a building; an unknown mark is "other";
// junk, a throw or no answer makes every place a building; a rumor is in town only on a plain "here"; the mark lands on
// the map entry (rumorInTown, addPlacesInside), never the .md.
import assert from 'node:assert';
import type { WorldMapState } from 'shared';
import { buildPoiSeedPrompt, poiMarks, readPoiMarks, readPoiSeeds, readRumorPoi, rumoredInTown } from './pointOfInterest.ts';
import { addPlacesInside, rumorInTown } from './worldMap.ts';

const places = [{ name: 'Alpha' }, { name: 'The Beta' }, { name: 'Gamma' }];
const reply = (rows: object[]) => `Sure: ${JSON.stringify({ places: rows })} done`;

assert.deepStrictEqual(readPoiMarks(places, reply([
  { name: 'the beta', form: 'open', mark: 'bell' }, { name: 'Gamma', form: 'open', mark: 'nonsense' }, { name: 'Alpha', form: 'building', mark: 'other' },
])), [null, 'bell', 'other'], 'matched by name, unknown mark is other');
assert.deepStrictEqual(readPoiMarks(places, reply([
  { name: 'x', form: 'open', mark: 'well' }, { name: 'y', form: 'building', mark: 'other' }, { name: 'z', form: 'open', mark: 'shrine' },
])), ['well', null, 'shrine'], 'falls back to order when names miss and counts match');
assert.deepStrictEqual(readPoiMarks(places, reply([{ name: 'x', form: 'open', mark: 'well' }])), [null, null, null], 'no order fallback on a short reply');
assert.deepStrictEqual(readPoiMarks(places, 'no json here'), [null, null, null], 'junk is all buildings');

assert.deepStrictEqual(await poiMarks(places, async () => { throw new Error('down'); }), [null, null, null], 'a throw is all buildings');
assert.deepStrictEqual(await poiMarks([], async () => { throw new Error('never called'); }), [], 'nothing asked for, no call');

// A rumor heard in town: only a plain "here" puts it in the town; anything else leaves it out on the world map.
assert.deepStrictEqual(readRumorPoi('{"here":true,"form":"open","mark":"shrine"}'), { mark: 'shrine' }, 'here and open');
assert.deepStrictEqual(readRumorPoi('{"here":true,"form":"building","mark":"other"}'), { mark: null }, 'here, a building');
assert.deepStrictEqual(readRumorPoi('{"here":true,"form":"open","mark":"x"}'), { mark: 'other' }, 'unknown mark is other');
assert.strictEqual(readRumorPoi('{"here":false,"form":"open","mark":"well"}'), null, 'elsewhere');
assert.strictEqual(readRumorPoi('{"here":"true","form":"open","mark":"well"}'), null, 'a string "true" is not here');
assert.strictEqual(readRumorPoi('nope'), null, 'junk is elsewhere');
assert.strictEqual(await rumoredInTown({ name: 'X' }, 'Town', async () => { throw new Error('down'); }), null, 'a throw is elsewhere');
let asked = '';
await rumoredInTown({ name: 'X', description: 'by the gate' }, 'Lowford', async (system, user) => { asked = `${system}\n${user}`; return '{}'; });
assert.ok(asked.trimEnd().endsWith('- X: by the gate') && asked.includes('The settlement they are in: Lowford'), 'town name and the place reach the call');

// The world map side: a rumored town place is the town's, lit, not visited, with its mark; a taken slug or a missing
// town does nothing. addPlacesInside carries a mark too, and leaves it off a building.
const map = { locations: { lowford: { name: 'Lowford', hex: { q: 2, r: 3 }, kind: 'settlement' } } } as unknown as WorldMapState;
assert.strictEqual(rumorInTown(map, 'lowford', 'x', 'X', 'shrine'), true);
assert.deepStrictEqual({ ...map.locations.x, aliases: undefined }, { name: 'X', hex: { q: 2, r: 3 }, kind: 'site', parent: 'lowford', known: false, revealed: true, addedInPlay: true, aliases: undefined, poi: 'shrine' });
assert.strictEqual(map.locations.x!.visitedAt, undefined, 'not visited');
assert.strictEqual(rumorInTown(map, 'lowford', 'x', 'X again'), false, 'slug taken');
assert.strictEqual(rumorInTown(map, 'nowhere', 'y', 'Y'), false, 'no such town');
rumorInTown(map, 'lowford', 'inn', 'Inn', null);
assert.ok(!('poi' in map.locations.inn!), 'a building has no poi key');
addPlacesInside(map, 'lowford', [{ slug: 'well', name: 'Well', poi: 'well' }, { slug: 'hall', name: 'Hall' }]);
assert.strictEqual(map.locations.well!.poi, 'well');
assert.ok(!('poi' in map.locations.hall!), 'no mark, no key');
// World generation's landmarks: only a known `near`; a direction from its list; leagues 1–6; no marker kind; a quest only with
// a trouble; duplicate names dropped; the anchors and count reach the prompt.
const anchors = ['Lowford', 'The Grey Barrow'];
const seeds = readPoiSeeds({ pois: [
  { name: 'Cold Spring', mark: 'well', near: 'lowford', direction: 'north', leagues: 9, description: 'A spring.', trouble: '', quest: { name: 'Q', description: 'D' } },
  { name: 'Stone Head', mark: 'statue', near: 'The Grey Barrow', direction: 'up', leagues: 0, description: 'A head.', trouble: 'Cursed.', quest: { id: 'lift-it', name: 'Lift It', description: 'Lift the curse.' } },
  { name: 'cold spring', mark: 'well', near: 'Lowford', direction: 'east', leagues: 2 },
  { name: 'Nowhere Cairn', mark: 'other', near: 'Atlantis', direction: 'east', leagues: 2 },
  { mark: 'bell', near: 'Lowford' },
] }, anchors, () => 'west');
assert.deepStrictEqual(seeds, [
  { name: 'Cold Spring', near: 'Lowford', trouble: '', direction: 'north', leagues: 6, description: 'A spring.' },
  { name: 'Stone Head', near: 'The Grey Barrow', trouble: 'Cursed.', direction: 'west', leagues: 1, description: 'A head.', quest: { id: 'lift-it', name: 'Lift It', description: 'Lift the curse.' } },
]);
assert.deepStrictEqual(readPoiSeeds('junk', anchors, () => 'west'), [], 'junk is none');
const seedPrompt = buildPoiSeedPrompt('WORLD', 'The Fells', 'Cold hills.', anchors, 4);
assert.ok(seedPrompt.includes('- Lowford\n- The Grey Barrow') && seedPrompt.trimEnd().endsWith('Write exactly 4 landmarks.') && !seedPrompt.includes('"mark"'), 'anchors listed, count last');
console.log('pointOfInterest selfcheck ok');
