// Integration check for travel `into` a street — `LLM_STUB=1 npx tsx src/townDirections.travel.integration.selfcheck.ts`
// from packages/api. A street of the town named as a destination is that street (walked to by directions), never a
// building rolled for it: "Old Water Mews" read as a stable and put the party in a made-up one (autoplay 2026-11-23).
// A throwaway copy of a played campaign with a laid-out town map (veyr-c2, never touched itself), deleted pass or fail.
import assert from 'node:assert';
import { LLM_STUB } from './providers/stub.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { deleteCampaign, readManifest, readTownMap, readWorldMap } from './storage.ts';
import { isVisibleLocation } from 'shared';
import { townHubs } from './townMap.ts';
import { arrivedAt, heardOf, travelTarget } from './townDirections.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');
const SLUG = '__selfcheck-travel-street__';

async function main() {
  await deleteCampaign(SLUG).catch(() => {});
  const campaigns = path.resolve(import.meta.dirname, '../storage/campaigns');
  await fs.cp(path.join(campaigns, 'veyr-c2'), path.join(campaigns, SLUG), { recursive: true, filter: p => !p.endsWith('cover.png') });
  const way = (await readTownMap(SLUG, 'bellcross'))?.ways?.find(w => !!w.name)?.name;
  assert.ok(way, 'the town has a named street');
  assert.deepStrictEqual(await travelTarget(SLUG, null, way), { street: way }, 'a street by name is that street');
  assert.deepStrictEqual(await travelTarget(SLUG, null, `the ${way}`), { street: way }, 'with "the" too');

  // An address is the place at that number, or the street when nothing known stands there — never a building rolled.
  const town = (await readTownMap(SLUG, 'bellcross'))!, world = (await readWorldMap(SLUG))!;
  const door = town.buildings.find(b => b.place && b.no && b.way !== undefined && isVisibleLocation(world.locations[b.place]!));
  assert.ok(door, 'a known place with a house number');
  const doorWay = town.ways![door.way!]!.name;
  assert.deepStrictEqual(await travelTarget(SLUG, null, `number ${door.no} on ${doorWay}`), { go: world.locations[door.place!]!.name }, 'the place at that number');
  assert.deepStrictEqual(await travelTarget(SLUG, null, `a house on ${doorWay}`), { street: doorWay }, 'no number: the street');

  // The TRAVEL backup: narration bringing the party to a known place of their town by name is where they are now.
  const map = (await readWorldMap(SLUG))!;
  const here = (await readManifest(SLUG))?.currentLocation;
  const there = townHubs(map, 'bellcross').map(s => map.locations[s]!).find((l, i, all) => isVisibleLocation(l) && townHubs(map, 'bellcross')[i] !== here && all.length > 1);
  assert.ok(there, 'a known place in town to walk to');
  assert.strictEqual(await arrivedAt(SLUG, null, `You walk on and reach the door of ${there.name}. [[CLOCK:15]]`), there.name, 'arriving by name');
  assert.strictEqual(await arrivedAt(SLUG, null, `Someone mentions ${there.name} in passing.`), null, 'only mentioned, no move');
  assert.strictEqual(await arrivedAt(SLUG, null, `You walk down the row and turn a corner. The first building on the right is ${there.name}.`), there.name, 'named the sentence after');
  assert.strictEqual(await arrivedAt(SLUG, null, `He says, "Go on until you reach ${there.name}, then turn right."`), null, 'directions said aloud, no move');
  assert.strictEqual(await arrivedAt(SLUG, null, `You walk past ${there.name} toward the gate.`), null, 'passing by, no move');
  assert.strictEqual(await arrivedAt(SLUG, null, `You step out from ${there.name} onto the street.`), null, 'the place left, no move');

  // The RUMOR backup: a place not yet heard of, named in full, is heard of; a known one, or a name in lower case, is not.
  const unheard = Object.values(map.locations).find(l => !isVisibleLocation(l) && l.name.replace(/^the\s+/i, '').length >= 5);
  assert.ok(unheard, 'a place the party has not heard of');
  assert.strictEqual(await heardOf(SLUG, `"I saw him slip into ${unheard.name} after dark," he says.`), unheard.name, 'named: heard of');
  assert.strictEqual(await heardOf(SLUG, `"I saw him slip into ${unheard.name.toLowerCase()} after dark."`), unheard.name.toLowerCase() === unheard.name ? unheard.name : null, 'lower case: no proper name');
  assert.strictEqual(await heardOf(SLUG, `You walk on toward ${there.name}.`), null, 'a known place: nothing new');
  assert.strictEqual(await arrivedAt(SLUG, null, `You walk down the row. The wooden sign reading “${there.name}” hangs over the door ahead.`), there.name, 'a sign\'s words are no speech');
}

main()
  .then(() => console.log('travel street selfcheck: OK'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG).then(() => process.exit()));
