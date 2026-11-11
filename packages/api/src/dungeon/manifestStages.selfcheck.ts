// Check for the manifest's stage checks — `LLM_STUB=1 tsx src/dungeon/manifestStages.selfcheck.ts` from packages/api: a
// stage whose answer has gaps is asked again naming them, and the engine's own fallbacks hold. Canned answers, no model.
import assert from 'node:assert';
import type { RosterVariant } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { fallbackPlacement, fitCombat, repeatedPhrases, thingKey, writeContents, writeDoors, writeLeads, writePlacement, writeProse, writeSkeleton, type PlanRoom, type RoomBrief, type RoomSlot, type Skeleton, type StageContext } from './manifestStages.ts';
import { funnel, reachable, unhub, wayInGaps, wire, writeFloorPlan } from './floorPlanStage.ts';
import { MAX_LINKS } from './buildingLayout.ts';

/** A one-kind roster: placement names kinds from it. */
const roster = [{ id: 'crab', name: 'Giant Crab', roles: ['Brute'], rank: 'regular' }] as unknown as RosterVariant[];
const ctx: StageContext = { name: 'Saltmarsh Lighthouse', dungeonType: 'coastal ruin', story: 'Smugglers use the old light to wreck ships.', opening: [], partyLevel: 3, roomRange: [3, 5], crawl: false, timeBlock: '', genreBlock: '', themeFallback: 'use high_fantasy' };
/** Answers in turn; every prompt it was sent kept. */
function canned(...replies: unknown[]) {
  const asked: string[] = [];
  const adapter = { stream: async (p: string) => { asked.push(p); return JSON.stringify(replies.shift() ?? {}); } } as unknown as StoryProviderAdapter;
  return { adapter, asked };
}
const quiet = () => {};

// Skeleton: too few threads is a gap; a repeated id, a second boss and a bad "appears" are fixed, not retried.
const thread = (id: string, revealed: boolean) => ({ id, name: id, premise: 'p', stakes: 's', revealed, goals: [{ id: `${id}-g`, state: `The ${id} are no longer a threat`, task: `Stop the ${id}` }], ...(revealed ? { opening: { id: `${id}-o`, name: 'n', description: '- d' } } : {}) });
const good = { threads: [thread('wreckers', true), thread('keeper', false)], creatures: [{ id: 'boss', name: 'Mara Kell', isBoss: true }, { id: 'boss', name: 'Second Mate', isBoss: true, appears: 'nowhere' }], things: [{ id: 'log', item: 'a salt-stained logbook' }] };
let run = canned({ ...good, threads: [] }, good);
const skeleton = (await writeSkeleton(ctx, run.adapter, quiet, quiet))!;
assert.strictEqual(run.asked.length, 2);
assert.match(run.asked[1]!, /Write 1-3 threads/);
assert.deepStrictEqual(skeleton.creatures.map(x => [x.id, !!x.isBoss, x.appears]), [['boss', true, undefined], ['boss-2', false, undefined]]);

// Leads: a hidden thread with none, or a note that never names its target, is a gap; the good ones survive every try.
const lead = { id: 'l1', thread: 'keeper', note: 'The log says Mara Kell lights the false beacon herself.', carrier: 'log', pointsTo: 'boss' };
run = canned({ leads: [{ ...lead, note: 'A salt-stained logbook with a torn cover.' }] }, { leads: [lead] });
skeleton.leads = await writeLeads(ctx, skeleton, run.adapter, quiet, quiet);
assert.match(run.asked[1]!, /never says what it points to/);
assert.match(run.asked[1]!, /Hidden thread "keeper" has no lead/);
assert.strictEqual(skeleton.leads.length, 1);
run = canned({ leads: [lead, { ...lead, id: 'l2', pointsTo: 'keeper-m' }] }, { leads: [lead] });
assert.strictEqual((await writeLeads(ctx, skeleton, run.adapter, quiet, quiet)).length, 1);
assert.match(run.asked[1]!, /points to "keeper-m", which is no id/);

// Floor plan: a missing signature is a gap (a room nothing reaches is joined by the engine — see the wiring below).
const rooms = [
  { name: 'Shore', purpose: 'p', signature: 'a beached rowboat full of lamp oil', phase: 'entrance', size: 'medium', role: 'entrance', connectsTo: ['Jetty'] },
  { name: 'Jetty', purpose: 'p', signature: 'a rope bridge strung with bells', phase: 'entrance', size: 'small', connectsTo: ['Shore', 'Lamp Room'] },
  { name: 'Lamp Room', purpose: 'p', signature: 'the great lens, cracked down the middle', phase: 'challenge', size: 'small', connectsTo: ['Jetty'] },
  { name: 'Cellar', purpose: 'p', signature: 'barrels stamped with a dead merchant house', phase: 'climax', size: 'small', connectsTo: ['Lamp Room'] },
];
run = canned({ rooms: rooms.map(r => r.name === 'Cellar' ? { ...r, signature: '' } : r) }, { rooms });
const plan = (await writeFloorPlan(ctx, skeleton, [], run.adapter, quiet, quiet))!;
assert.match(run.asked[1]!, /needs its "signature"/);
assert.strictEqual(plan.length, 4);

// Wiring: a stairwell naming nothing pairs with the loose one on the other floor; a floor nothing reaches gets stairs.
const floors = wire([
  { name: 'Hall', purpose: 'p', signature: 'a', phase: 'entrance', size: 'medium', role: 'entrance', connectsTo: ['Stair Up'] },
  { name: 'Stair Up', purpose: 'p', signature: 'b', phase: 'between', size: 'small', isStairwell: true, stairsTo: 'Nowhere', connectsTo: ['Hall'] },
  { name: 'Stair Down', purpose: 'p', signature: 'c', phase: 'between', size: 'small', isStairwell: true, floor: 1, connectsTo: ['Loft'] },
  { name: 'Loft', purpose: 'p', signature: 'd', phase: 'climax', size: 'small', floor: 1, connectsTo: ['Stair Down'] },
  { name: 'Vault', purpose: 'p', signature: 'e', phase: 'reward', size: 'small', floor: -1, connectsTo: [] },
]);
assert.strictEqual(floors.find(r => r.name === 'Stair Up')!.stairsTo, 'Stair Down');
assert.ok(floors.some(r => r.name === 'Stairs to Vault' && r.isStairwell));
assert.strictEqual(reachable(floors).size, floors.length);

// One way in: two entrance rooms opening onward is a gap; kept on the last answer, the engine funnels it through
// the guardian (the one with the most links onward) and the other keeps only its links inside the entrance.
const leaky = [
  { name: 'Gate', purpose: 'p', signature: 'g', phase: 'entrance', size: 'medium', role: 'entrance', connectsTo: ['Yard', 'Hall'] },
  { name: 'Yard', purpose: 'p', signature: 'y', phase: 'entrance', size: 'large', connectsTo: ['Gate', 'Hall', 'Shrine', 'Well'] },
  { name: 'Hall', purpose: 'p', signature: 'h', phase: 'challenge', size: 'medium', connectsTo: ['Yard', 'Gate'] },
  { name: 'Shrine', purpose: 'p', signature: 's', phase: 'climax', size: 'small', connectsTo: ['Yard'] },
  { name: 'Well', purpose: 'p', signature: 'w', phase: 'between', size: 'small', connectsTo: ['Yard'] },
];
assert.ok(wayInGaps(structuredClone(leaky) as PlanRoom[]).some(g => /Only one entrance-phase room/.test(g)));
run = canned({ rooms: leaky }, { rooms: leaky }, { rooms: leaky });
const funnelled = (await writeFloorPlan(ctx, skeleton, [], run.adapter, quiet, quiet))!;
assert.match(run.asked[1]!, /"Gate", "Yard" all do/);
assert.deepStrictEqual(wayInGaps(funnelled), []);
assert.deepStrictEqual(funnelled.find(r => r.name === 'Gate')!.connectsTo, ['Yard']);
assert.strictEqual(reachable(funnelled).size, funnelled.length);
assert.match(wayInGaps(structuredClone([{ ...leaky[0]!, connectsTo: ['Hall'] }, { ...leaky[2]!, connectsTo: ['Gate'] }]) as PlanRoom[]).join(' '), /Only "Gate" serves the entrance phase/, 'the arrival room is never its own guardian');

// A hub: a hallway every room hangs off (named from one side only) is taken apart — no room past MAX_LINKS, every room
// still reached, the entrance phase untouched, and the rooms moved now open onto rooms the hallway kept.
{
  const spokes = Array.from({ length: 8 }, (_, i) => ({ name: `Room ${i}`, purpose: 'p', signature: `s${i}`, phase: i < 4 ? 'challenge' : 'climax', size: 'medium', connectsTo: ['Spine'] }));
  const hub = [
    { name: 'Gate', purpose: 'p', signature: 'g', phase: 'entrance', size: 'medium', role: 'entrance', connectsTo: ['Spine'] },
    { name: 'Spine', purpose: 'p', signature: 'sp', phase: 'between', size: 'medium', isHallway: true, connectsTo: [] },
    ...spokes,
  ] as PlanRoom[];
  unhub(hub);
  assert.ok(hub.every(r => r.connectsTo.length <= MAX_LINKS), hub.map(r => `${r.name}:${r.connectsTo.length}`).join(' '));
  assert.strictEqual(reachable(hub).size, hub.length);
  assert.ok(hub.find(r => r.name === 'Spine')!.connectsTo.includes('Gate'), 'the way in is kept');
  assert.ok(hub.filter(r => r.name.startsWith('Room') && !r.connectsTo.includes('Spine')).every(r => r.connectsTo.some(n => n.startsWith('Room'))));
}

// Doors: a key behind its own lock is a gap; a missing connection is too.
const locked = { between: ['Lamp Room', 'Cellar'], state: 'locked', key: { item: 'a brass key', room: 'Cellar' } };
run = canned({ doors: [locked] }, { doors: [{ between: ['Shore', 'Jetty'], state: 'none' }, { between: ['Jetty', 'Lamp Room'], state: 'none' }, { ...locked, key: { item: 'a brass key', room: 'Shore' } }] });
const doors = (await writeDoors(ctx, skeleton, plan, run.adapter, quiet, quiet))!;
assert.match(run.asked[1]!, /can't be reached without passing that lock/);
assert.match(run.asked[1]!, /No decision for/);
assert.strictEqual(doors.find(d => d.state === 'locked')?.key?.room, 'Shore');

// Placement: a lead in the same room as what it points to is a gap.
run = canned({ place: { boss: 'Cellar', 'boss-2': 'Cellar', log: 'Cellar' }, rooms: {} }, { place: { boss: 'Cellar', 'boss-2': 'Cellar', log: 'Lamp Room' }, rooms: { Jetty: { trap: true }, Cellar: { encounter: 'high', variants: ['crab', 'not-on-the-roster'] } } });
const placement = (await writePlacement(ctx, skeleton, [], plan, doors, roster, run.adapter, quiet, quiet))!;
assert.match(run.asked[1]!, /Lead "l1" sits in "Cellar"/);
assert.strictEqual(placement.rooms.Cellar?.encounter, 'high');
assert.deepStrictEqual(placement.rooms.Cellar?.variants, ['crab'], 'only kinds the roster has');
assert.strictEqual(placement.rooms.Shore?.encounter, 'none');

// The boss beside the entrance is a gap.
run = canned({ place: { boss: 'Jetty', 'boss-2': 'Cellar', log: 'Cellar' }, rooms: { Jetty: { trap: true } } }, { place: { boss: 'Cellar', 'boss-2': 'Cellar', log: 'Lamp Room' }, rooms: { Jetty: { trap: true } } });
await writePlacement(ctx, skeleton, [], plan, doors, roster, run.adapter, quiet, quiet);
assert.match(run.asked[1]!, /at or beside the entrance/);

// Placement: an unguarded guardian's room is a gap — a fight in the room the party arrives in never counts.
run = canned({ place: { boss: 'Cellar', 'boss-2': 'Cellar', log: 'Lamp Room' }, rooms: { Shore: { encounter: 'low' } } }, { place: { boss: 'Cellar', 'boss-2': 'Cellar', log: 'Lamp Room' }, rooms: { Jetty: { encounter: 'low' } } });
await writePlacement(ctx, skeleton, [], plan, doors, roster, run.adapter, quiet, quiet);
assert.match(run.asked[1]!, /guardian's room "Jetty"/);
// Never managed: the engine guards it — a light fight from the roster.
run = canned({ place: { boss: 'Cellar', 'boss-2': 'Cellar', log: 'Lamp Room' }, rooms: {} }, { place: { boss: 'Cellar', 'boss-2': 'Cellar', log: 'Lamp Room' }, rooms: {} });
assert.strictEqual((await writePlacement(ctx, skeleton, [], plan, doors, roster, run.adapter, quiet, quiet)).rooms.Jetty?.encounter, 'low');

// Repetition: a four-word run in three rooms is a motif; one of small words only is not.
const reps = repeatedPhrases([['Wet ropes coil on the slick stone floor.'], ['Old nets lie on the slick stone floor.'], ['Gulls cry over the slick stone floor.'], ['It is in the dark.']]);
assert.deepStrictEqual([...reps.keys()], ['the slick stone floor']);

// Placement fallback: everyone somewhere, never the entrance or a stairwell, the boss last.
const fb = fallbackPlacement(skeleton as Skeleton, plan as PlanRoom[]);
assert.strictEqual(fb.place.boss, 'Cellar');
assert.ok(Object.values(fb.place).every(r => r !== 'Shore'));
// Failed with an answer: its fights kept, the boss still placed, nobody spread.
const kept = fallbackPlacement(skeleton as Skeleton, plan as PlanRoom[], { place: { log: 'Lamp Room' }, rooms: { Shore: { encounter: 'low', treasure: 'none', trap: false } } });
assert.strictEqual(kept.rooms.Shore!.encounter, 'low');
assert.deepStrictEqual(kept.place, { boss: 'Cellar', log: 'Lamp Room' });

// Combat setting: exactly that share of the rooms bar the entrance fight — the lightest dropped first, quiet ones filled.
const five = ['Gate', 'A', 'B', 'C', 'D'].map((name, i) => ({ name, role: i ? undefined : 'entrance' }) as PlanRoom);
const slotsOf = (e: Record<string, 'low' | 'moderate' | 'high'>): Record<string, RoomSlot> => Object.fromEntries(five.map(r => [r.name, { encounter: e[r.name] ?? 'none' as const, treasure: 'none' as const, trap: false }]));
let slots = slotsOf({ Gate: 'high', A: 'low', B: 'high', C: 'moderate' });
fitCombat(five, slots, 'light', roster);
assert.deepStrictEqual(five.map(r => slots[r.name]!.encounter), ['none', 'none', 'high', 'none', 'none']);
// The guardian's fight is the way in: it goes quiet last.
const walled = five.map((r, i) => ({ ...r, phase: i < 2 ? 'entrance' : 'between', connectsTo: i === 0 ? ['A'] : i === 1 ? ['Gate', 'B', 'C', 'D'] : ['A'] }) as PlanRoom);
slots = slotsOf({ A: 'low', B: 'high', C: 'moderate' });
fitCombat(walled, slots, 'light', roster);
assert.deepStrictEqual(walled.map(r => slots[r.name]!.encounter), ['none', 'low', 'none', 'none', 'none']);
slots = slotsOf({});
fitCombat(five, slots, 'maximum', roster);
assert.deepStrictEqual(five.map(r => slots[r.name]!.encounter), ['none', 'moderate', 'moderate', 'moderate', 'moderate']);
assert.deepStrictEqual(slots.A!.variants, ['crab'], 'a filled room fights from the whole roster');
fitCombat(five, slots, 'none', roster);
assert.ok(!slots.A!.variants, 'a quiet room names no kinds');
assert.ok(Object.values(slots).every(x => x.encounter === 'none'));
// Rooms: a contents member that fails both tries keeps its last answer; prose drops what it may not show instead of failing.
const room = { name: 'Lamp Room', size: 'small', purpose: 'p', connectsTo: [], phase: 'between', signature: 's' } as PlanRoom;
const brief: RoomBrief = { room, doors: [], encounter: 'low', treasure: 'minor', trap: false, creatures: [], things: [{ id: 'log', item: 'a salt-stained logbook' }], searches: [], elsewhere: [] };
const noLog = { loot: [{ name: 'Crate', contents: ['3 silver pieces (sp)'] }] };
run = canned(noLog, noLog);
const salvaged = await writeContents(ctx, skeleton, brief, run.adapter, quiet);
assert.strictEqual(salvaged?.loot?.[0]?.name, 'Crate', 'a failed contents member keeps its loot');
assert.strictEqual(run.asked.length, 2);

assert.strictEqual(thingKey('the Brass Sextant (a ship-finder), polished'), 'brass sextant');
run = canned({ description: 'A round room under the lamp.', dressing: ['Gulls cry outside.', 'A crate holds 3 silver pieces (sp) among straw.', 'Salt crusts the glass.'],
  spotlight: ['Salt crusts the glass.', 'A gull feather is stuck to the glass.'], hiddenDressing: [{ text: 'The brass sextant lies under a loose board.', hideDC: 14 }, { text: 'Scratches on the sill.', hideDC: 12 }] });
const prose = (await writeProse(ctx, skeleton, { ...brief, things: [], hidden: ['3 silver pieces (sp)'], thingsElsewhere: ['the Brass Sextant (a ship-finder)'] }, run.adapter, quiet))!;
assert.deepStrictEqual(prose.dressing, ['Gulls cry outside.', 'Salt crusts the glass.'], 'a detail naming a find is dropped');
assert.deepStrictEqual(prose.spotlight, ['Salt crusts the glass.'], 'a spotlight not copied from the dressing is dropped');
assert.deepStrictEqual((prose.hiddenDressing as { text: string }[]).map(h => h.text), ['Scratches on the sill.'], "another room's thing is never found here");
assert.strictEqual(run.asked.length, 1, 'all of it fixed without a retry');

console.log('manifestStages selfcheck: OK — gaps named in the retry, locks walked, leads kept apart, fallback placement holds, combat share fitted.');
