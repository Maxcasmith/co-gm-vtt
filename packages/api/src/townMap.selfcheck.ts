// Runnable check for the town layout — `npx tsx src/townMap.selfcheck.ts` from packages/api.
// Asserts, across tiers and water: no two streets or lanes cross, no buildings overlap each other
// or a street, nothing stands in the water, every hub has a building, the same seed gives the same
// town, and a new place takes an empty building (or a new one) without moving anything else.
import assert from 'node:assert';
import { pointInPolygon, type TownMap, type TownPoint } from 'shared';
import { claimBuilding, layoutTown, namedNeighbour, segmentsCross, townEntrance, type TownInput } from './townMap.ts';

// Arrival uses the last hex of the approach, including bends in a longer march.
{
  const gates = [{ x: -100, y: 0, toward: 'west' }, { x: 100, y: 0, toward: 'east' }];
  const town = { slug: 'city', gates };
  const map = {
    locations: { city: { hex: { q: 0, r: 0 } } } as Parameters<typeof townEntrance>[1]['locations'],
    marches: { blue: { from: { q: -3, r: 0 }, walked: [{ q: 1, r: 0 }, { q: 0, r: 0 }], remaining: [], startedAt: 0 } },
  };
  assert.deepStrictEqual(townEntrance(town, map, 'blue'), { x: 100, y: 0 }, 'uses final approach, not march origin');
  map.marches.blue.walked = [{ q: -1, r: 0 }, { q: 0, r: 0 }];
  assert.deepStrictEqual(townEntrance(town, map, 'blue'), { x: -100, y: 0 }, 'west road arrival');
  assert.deepStrictEqual(townEntrance(town, map, 'red'), { x: -100, y: 0 }, 'legacy arrival uses an entrance');
  assert.strictEqual(townEntrance({ ...town, gates: [] }, map, 'blue'), null, 'no gate is safe');
}

const KINDS = ['inn', 'tavern', 'temple', 'market', 'smithy', 'guildhall', 'barracks', 'docks', 'manor', 'shop', 'workshop', 'square', 'stables', 'shrine', 'warehouse', undefined];
const input = (tier: TownInput['tier'], water: TownInput['water'], n: number, seed: string): TownInput => ({
  slug: 'saundersfoot', name: 'Saundersfoot', tier, seed, water,
  hubs: Array.from({ length: n }, (_, i) => ({ slug: `place-${i}`, kind: KINDS[i % KINDS.length] })),
  gates: [{ toward: 'north-east', angle: -Math.PI / 4 }, { toward: 'west', angle: Math.PI }, { toward: 'south', angle: Math.PI / 2 }],
});

const corners = (b: { x: number; y: number; w: number; h: number; a: number }): TownPoint[] => {
  const c = Math.cos(b.a), s = Math.sin(b.a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({ x: b.x + (u! * b.w / 2) * c - (v! * b.h / 2) * s, y: b.y + (u! * b.w / 2) * s + (v! * b.h / 2) * c }));
};
const edgesOf = (poly: TownPoint[]) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]!] as const);
/** Overlap for two convex polygons: an edge crossing, or one inside the other. Shrunk a hair so
 * touching doesn't count (the layout's own test is separating-axis on the exact shapes). */
function overlap(a: TownPoint[], b: TownPoint[]): boolean {
  if (edgesOf(a).some(([p, q]) => edgesOf(b).some(([r, s]) => segmentsCross(p, q, r, s)))) return true;
  return pointInPolygon(a[0]!, b) || pointInPolygon(b[0]!, a);
}
const shrink = (b: { x: number; y: number; w: number; h: number; a: number }) => corners({ ...b, w: b.w - 0.3, h: b.h - 0.3 });
const segments = (t: TownMap) => [...t.streets, ...t.lanes].flatMap((l, li) => l.slice(1).map((p, k) => ({ li, p: l[k]!, q: p })));

function check(t: TownMap, label: string): void {
  const segs = segments(t);
  for (const a of segs) for (const b of segs) {
    if (a.li !== b.li) assert.ok(!segmentsCross(a.p, a.q, b.p, b.q), `${label}: lines ${a.li} and ${b.li} cross`);
  }
  const shapes = t.buildings.map(shrink);
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
    assert.ok(!overlap(shapes[i]!, shapes[j]!), `${label}: buildings ${i} and ${j} overlap`);
  }
  for (const [i, s] of shapes.entries()) {
    for (const g of segs) assert.ok(!edgesOf(s).some(([p, q]) => segmentsCross(p, q, g.p, g.q)), `${label}: building ${i} sits on a street`);
    for (const w of t.water) assert.ok(!s.some(p => pointInPolygon(p, w)), `${label}: building ${i} is in the water`);
  }
  for (const h of t.hubs) assert.strictEqual(t.buildings.filter(b => b.place === h.slug).length, 1, `${label}: ${h.slug} has one building`);
  assert.ok(t.gates.length > 0, `${label}: at least one gate`);
  assert.strictEqual(!!t.walls?.length, t.tier !== 'town', `${label}: walls on cities only`);
  const wallSegs = (t.walls ?? []).flatMap(run => run.slice(1).map((p, k) => [run[k]!, p] as const));
  for (const [i, sh] of t.buildings.map(shrink).entries()) {
    assert.ok(!edgesOf(sh).some(([p, q]) => wallSegs.some(([r, s]) => segmentsCross(p, q, r, s))), `${label}: building ${i} (${t.buildings[i]!.place ?? 'empty'}) straddles the wall`);
  }
}

const cases: Array<[TownInput['tier'], TownInput['water'], number]> = [['town', undefined, 10], ['town', 'coast', 12], ['city', 'lake', 13], ['capital', 'coast', 16], ['capital', undefined, 1]];
for (const [tier, water, n] of cases) for (const seed of ['a', 'b', 'c']) {
  const label = `${tier}/${water ?? 'dry'}/${n}/${seed}`;
  const t = layoutTown(input(tier, water, n, seed));
  check(t, label);
  assert.ok(t.buildings.length >= n * 5, `${label}: plenty of empty buildings (${t.buildings.length})`);
  console.log(`${label}: ${t.buildings.length} buildings, ${t.streets.length} streets, ${t.lanes.length} lanes, ${(JSON.stringify(t).length / 1024).toFixed(1)}KB`);
}

// A river along the hex's east and north-east edges (and a size-3 one on the west, alone): water on
// those sides, nothing built in it, the docks on its bank, and the north-east road crossing it.
for (const [tier, seed] of [['town', 'r1'], ['city', 'r2'], ['capital', 'r3']] as const) {
  const label = `${tier}/river/${seed}`;
  const t = layoutTown({ ...input(tier, 'river', 12, seed), rivers: [2, 1, 0, 3, 0, 0] });
  check(t, label);
  const wet = (p: TownPoint) => t.water.some(w => pointInPolygon(p, w));
  const R = t.radius;
  assert.strictEqual(t.water.length, 2, `${label}: two rivers`);
  assert.ok(wet({ x: R * 0.8, y: 0 }) || wet({ x: R * 0.84, y: 0 }) || wet({ x: R * 0.76, y: 0 }), `${label}: river on the east`);
  assert.ok(!wet({ x: 0, y: R * 0.8 }), `${label}: no river on the south`);
  const docks = t.hubs.find(h => h.slug === 'place-7')!;
  assert.ok(t.water.some(w => w.some(p => Math.hypot(p.x - docks.x, p.y - docks.y) < 60)), `${label}: docks on the bank`);
  const gate = t.gates.find(g => g.toward === 'north-east')!;
  const toGate = t.streets.find(l => Math.hypot(l.at(-1)!.x - gate.x, l.at(-1)!.y - gate.y) < 1 || Math.hypot(l[0]!.x - gate.x, l[0]!.y - gate.y) < 1)!;
  assert.ok(toGate.some((p, k) => k > 0 && [0.25, 0.5, 0.75].some(f => wet({ x: toGate[k - 1]!.x + (p.x - toGate[k - 1]!.x) * f, y: toGate[k - 1]!.y + (p.y - toGate[k - 1]!.y) * f }))), `${label}: the north-east road crosses the river`);
  console.log(`${label}: ${t.buildings.length} buildings`);
}

// Same seed, same town.
assert.strictEqual(JSON.stringify(layoutTown(input('city', 'coast', 12, 'x'))), JSON.stringify(layoutTown(input('city', 'coast', 12, 'x'))));

// A place named after another goes beside that one, not wherever the group stands.
{
  const n = layoutTown(input('town', 'coast', 4, 'named'));
  const mill = n.buildings.find(b => b.place === 'place-1')!;
  const names = { 'place-0': 'The Weigh House', 'place-1': 'The Mill', cot: 'the cot behind the Mill', barn: 'Millbrook Barn' };
  assert.strictEqual(namedNeighbour(n, names, 'cot'), mill, 'cot beside the Mill');
  assert.strictEqual(namedNeighbour(n, names, 'barn'), undefined, 'part of a word is no match');
  assert.strictEqual(namedNeighbour(n, names, 'place-0'), undefined, 'names no other place');
}

// Claiming: an empty building near the spot, nothing else moves; once full, a new building.
const t = layoutTown(input('town', 'coast', 10, 'claim'));
const before = JSON.stringify(t.buildings.map(({ place: _, ...b }) => b));
const got = claimBuilding(t, 'new-bakery', t.hubs[0]!);
assert.strictEqual(got.place, 'new-bakery');
assert.strictEqual(JSON.stringify(t.buildings.map(({ place: _, ...b }) => b)), before, 'no building moved');
assert.strictEqual(claimBuilding(t, 'new-bakery', { x: 999, y: 999 }), got, 'claiming twice is a no-op');
let n = 0;
for (const b of t.buildings) if (!b.place) b.place = `filler-${n++}`;
const count = t.buildings.length;
claimBuilding(t, 'late-arrival', t.hubs[0]!);
assert.strictEqual(t.buildings.length, count + 1, 'a full town grows one building');
check(t, 'after growth');

console.log('townMap selfcheck passed');
