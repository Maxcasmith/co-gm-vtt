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
import { arrivedAt, travelTarget } from './townDirections.ts';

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

  // The TRAVEL backup: narration bringing the party to a known place of their town by name is where they are now.
  const map = (await readWorldMap(SLUG))!;
  const here = (await readManifest(SLUG))?.currentLocation;
  const there = townHubs(map, 'bellcross').map(s => map.locations[s]!).find((l, i, all) => isVisibleLocation(l) && townHubs(map, 'bellcross')[i] !== here && all.length > 1);
  assert.ok(there, 'a known place in town to walk to');
  assert.strictEqual(await arrivedAt(SLUG, null, `You walk on and reach the door of ${there.name}. [[CLOCK:15]]`), there.name, 'arriving by name');
  assert.strictEqual(await arrivedAt(SLUG, null, `Someone mentions ${there.name} in passing.`), null, 'only mentioned, no move');
}

main()
  .then(() => console.log('travel street selfcheck: OK'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG).then(() => process.exit()));
