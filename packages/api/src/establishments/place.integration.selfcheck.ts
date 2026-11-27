// End-to-end check for establishments against real storage, no LLM:
//   LLM_STUB=1 npx tsx src/establishments/place.integration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
//
// Covers: a look around rolls three doors near the group's place and offers the same three again; walking into one
// moves the scene there and the next look tops the street back up; "the bakery" rolls a bakery; PLACE_NAME names the
// stand-in once (old name kept as an alias) and leaves a named place alone, and a same-reply SCENE_BUILD by the new name
// makes no second place; the DM gets a vibe line for it; `leave` in a
// town walks the group out of it (and is refused mid-talk).
import assert from 'node:assert';
import { trackTown } from 'shared';
import { LLM_STUB } from '@/providers/stub.ts';
import { deleteCampaign, emptyManifest, readEntity, readManifest, readWorldMap, resolveLocationSlug, writeManifest, writeWorldMap } from '@/storage.ts';
import { applyEffects } from '@/effects.ts';
import { processVdmResponse } from '@/tag-processor.ts';
import { addPlacesInside, buildWorldMap } from '@/worldMap.ts';
import { entityField } from '@/townMap.ts';
import { enter, explore, frontageNote, namePlace, placeOfKind, vibeLine } from './place.ts';
import { runActions } from '@/actions.ts';
import { fromClassifier } from '@/session-processor/actionClassifier.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-establishments__';
const map = buildWorldMap('establishment-seed', [
  { slug: 'the-pembroke-coast', name: 'The Pembroke Coast', grid: { col: 2, row: 1 }, places: [
    { slug: 'saundersfoot', name: 'Saundersfoot', kind: 'settlement', hint: 'heart', water: 'coast' },
  ] },
], 'saundersfoot', 50400);
addPlacesInside(map, 'saundersfoot', [{ slug: 'market-square', name: 'Market Square' }]);

try {
  await writeWorldMap(SLUG, map);
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'market-square', worldTimeSecs: 86400 + 19 * 3600 });
  assert.strictEqual(trackTown((await readWorldMap(SLUG))!, 'red'), 'saundersfoot', 'fixture: the group starts in town');

  const first = await explore(SLUG, null);
  const near = async () => Object.entries((await readWorldMap(SLUG))!.locations).filter(([, l]) => l.near === 'market-square');
  assert.strictEqual((await near()).length, 3, 'a look around rolls three doors');
  assert.strictEqual(await explore(SLUG, null), first, 'looking again offers the same three');
  assert.ok((await frontageNote(SLUG, null))?.endsWith(first.slice(first.indexOf('\n'))), 'a question gets the same three doors');
  for (const [slug, l] of await near()) {
    assert.ok(l.unnamed && l.known && l.parent === 'saundersfoot', `${slug} is a known, unnamed place in town`);
    assert.ok(entityField(await readEntity(SLUG, 'location', slug), 'Kind'), `${slug} has a Kind`);
  }

  // The way to a kind of place: the town's own one, rolled once away from the party's doors, then the same one again.
  const smith = await placeOfKind(SLUG, null, 'an armorer');
  assert.ok(smith && /^Armou?rer/i.test(smith), `"an armorer" finds or rolls one — got ${smith}`);
  assert.strictEqual(await placeOfKind(SLUG, null, 'the armourer'), smith, 'asked again: the same one');
  assert.strictEqual((await near()).length, 3, 'not one of the doors around them');

  const door = await enter(SLUG, null, 'the bakery');
  assert.ok(door && /^Bakery(?: \(\d+\))?$/.test(door.name), `"the bakery" rolls a bakery — got ${door?.name}`);
  await applyEffects(SLUG, [{ type: 'travel', locationName: door.name }], 'all');
  const inside = await resolveLocationSlug(SLUG, door.name);
  assert.strictEqual((await readManifest(SLUG))?.currentLocation, inside, 'walking in moves the scene');
  assert.match((await vibeLine(SLUG, (await readWorldMap(SLUG))!, inside, 86400 + 19 * 3600)) ?? '', /^Right now \(evening\)/, 'the DM gets the mood');

  // Discoveries from another improvised place retain proximity without inheriting its temporary name.
  await applyEffects(SLUG, [{ type: 'travel', locationName: door.name }], 'all');
  const aroundBakery = await explore(SLUG, null);
  assert.ok(!aroundBakery.includes(' off '), 'nearby labels do not inherit the current place name');
  const cottage = await enter(SLUG, null, 'the cottage');
  assert.ok(cottage && /^Cottage(?: \(\d+\))?$/.test(cottage.name), cottage?.name);
  await applyEffects(SLUG, [{ type: 'travel', locationName: cottage.name }], 'all');
  const carpenter = await enter(SLUG, null, 'the carpenter');
  assert.ok(carpenter && /^Carpenter(?: \(\d+\))?$/.test(carpenter.name), carpenter?.name);
  await explore(SLUG, null);
  const labels = Object.values((await readWorldMap(SLUG))!.locations).map(l => l.name);
  assert.strictEqual(new Set(labels).size, labels.length, 'temporary labels remain unique');
  await applyEffects(SLUG, [{ type: 'travel', locationName: door.name }], 'all');

  const { effects } = await processVdmResponse('You step into the warm fug of the Golden Crust. [[PLACE_NAME:The Golden Crust]]', { complete: async () => '{}', stream: async () => {} } as never);
  await applyEffects(SLUG, effects, 'all');
  const named = (await readWorldMap(SLUG))!.locations[inside]!;
  assert.strictEqual(named.name, 'The Golden Crust');
  assert.ok(!named.unnamed && named.aliases.includes(door.name), 'old name kept as an alias');
  assert.match((await readEntity(SLUG, 'location', inside, ['profile']))!, /^# The Golden Crust/, 'profile renamed');
  assert.ok(!(await readEntity(SLUG, 'location', inside, ['profile']))!.includes('PLACE_NAME'), 'naming instruction gone');
  assert.strictEqual(await namePlace(SLUG, null, 'Something Else'), false, 'a named place keeps its name');
  // PLACE_NAME with a SCENE_BUILD / SCENE_STATE by the new name in the same reply: one place, the renamed one, and the
  // group stays in it (test-campaign 2026-11-04: they raced, and a Kind-less copy took the group in).
  await applyEffects(SLUG, [{ type: 'travel', locationName: cottage.name }], 'all');
  const cottageSlug = (await readManifest(SLUG))!.currentLocation!;
  const built = await processVdmResponse('A low room, a smell of pine. [[PLACE_NAME:Pine Rest]] [[SCENE_BUILD:Pine Rest:Low beams, a hearth.]] [[SCENE_STATE:Pine Rest:Quiet.]]', { complete: async () => '{}', stream: async () => {} } as never);
  await applyEffects(SLUG, built.effects, 'all');
  const pines = Object.entries((await readWorldMap(SLUG))!.locations).filter(([, l]) => l.name === 'Pine Rest');
  assert.deepStrictEqual(pines.map(([k]) => k), [cottageSlug], 'naming and building in one reply makes no second place');
  assert.strictEqual((await readManifest(SLUG))?.currentLocation, cottageSlug, 'the group stays in the renamed place');
  assert.ok(entityField(await readEntity(SLUG, 'location', cottageSlug), 'Kind'), 'it keeps its Kind');
  await applyEffects(SLUG, [{ type: 'travel', locationName: 'The Golden Crust' }], 'all');

  const again = await enter(SLUG, null, 'The Golden Crust');
  assert.strictEqual(again?.name, 'The Golden Crust', 'entering a place by its own name goes there, no new roll');

  // Two of the three original doors are still untried (or the bakery was a new one) — the street is topped back up to three.
  await writeManifest(SLUG, { ...(await readManifest(SLUG))!, currentLocation: 'market-square' });
  await explore(SLUG, null);
  assert.strictEqual((await near()).filter(([, l]) => l.visitedAt === undefined).length, 3, 'the street tops back up to three untried doors');

  // Leaving town: the classifier may answer leave in a town (not mid-talk), and the party votes first (exitRoute.ts
  // leaveVote, 2026-11-27) — still in town until it passes; a Yes is the voted LEAVE, which walks the group out.
  const townScene = { speaker: 'Aria', place: 'Market Square', here: [], carries: {}, usable: [], town: true as const };
  assert.ok(fromClassifier(townScene, { intent: 'act', commands: [{ cmd: 'leave' }] }).act, 'leave is offered in a town');
  assert.ok(!fromClassifier({ ...townScene, talkingWith: 'Tam' }, { intent: 'act', commands: [{ cmd: 'leave' }] }).act, 'not mid-talk');
  const out = await runActions(SLUG, 'all', townScene, [{ cmd: 'leave' }], { complete: async () => '{}', stream: async () => {} } as never);
  assert.match(out.results[0] ?? '', /^the way out of Saundersfoot is open, and the party is voting on leaving Saundersfoot/, out.results[0]);
  assert.ok(trackTown((await readWorldMap(SLUG))!, 'red'), 'still in town while the vote is open');
  await applyEffects(SLUG, [{ type: 'leave', locationName: 'Saundersfoot', voted: true }], 'all');
  assert.ok(!trackTown((await readWorldMap(SLUG))!, 'red'), 'no longer in town');
  assert.strictEqual((await readManifest(SLUG))?.currentLocation, null, 'standing outside, no place');

  console.log('establishments integration selfcheck ok');
} finally {
  await deleteCampaign(SLUG);
}
