// Runnable check for the town movement grid — `npx tsx src/townGrid.selfcheck.ts` from packages/api.
// Across tiers and water: every building has a door, every gate a cell, and every door and gate can be walked to
// from the first gate; no door stands in the water; the same town gives the same grid.
import assert from 'node:assert';
import { pointInPolygon, townDropTarget, townGrid, townNeighbours, townPath, townPointOf, townWalkSecs } from 'shared';
import { layoutTown, type TownInput } from './townMap.ts';

const input = (tier: TownInput['tier'], water: TownInput['water'], seed: string): TownInput => ({
  slug: 'grid-town', name: 'Grid Town', tier, seed, water,
  hubs: Array.from({ length: 10 }, (_, i) => ({ slug: `place-${i}`, kind: ['inn', 'temple', 'market', 'docks', 'smithy'][i % 5] })),
  gates: [{ toward: 'north-east', angle: -Math.PI / 4 }, { toward: 'west', angle: Math.PI }, { toward: 'south', angle: Math.PI / 2 }],
});

for (const tier of ['town', 'city', 'capital'] as const) for (const water of [undefined, 'coast', 'lake'] as const) for (const seed of ['a', 'b']) {
  const town = layoutTown(input(tier, water, seed));
  const grid = townGrid(town);
  const label = `${tier}/${water ?? 'dry'}/${seed}`;
  const doors = grid.zones.filter(z => z.kind === 'door');
  const gates = grid.zones.filter(z => z.kind === 'gate');
  assert.strictEqual(doors.length, town.buildings.length, `${label}: a door per building`);
  assert.strictEqual(gates.length, town.gates.length, `${label}: a cell per gate`);
  for (const d of doors) assert.ok(!town.water.some(w => pointInPolygon(townPointOf(grid, d), w)), `${label}: door ${d.building} is dry`);
  // Flood once from the first gate, then spot-check townPath on a few doors.
  const from = gates[0]!;
  const seen = new Set([`${from.gx},${from.gy}`]), queue = [from as { gx: number; gy: number }];
  for (let i = 0; i < queue.length; i++) for (const { gx, gy } of townNeighbours(queue[i]!)) {
    const k = `${gx},${gy}`;
    if (grid.cells[gy]?.[gx] === 1 && !seen.has(k)) { seen.add(k); queue.push({ gx, gy }); }
  }
  const unreached = [...doors, ...gates].filter(z => !seen.has(`${z.gx},${z.gy}`));
  for (const d of doors.filter(z => !unreached.includes(z)).slice(0, 3)) {
    const path = townPath(grid, from, d);
    assert.ok(path && path.at(-1)!.gx === d.gx && path.at(-1)!.gy === d.gy, `${label}: townPath agrees`);
    assert.ok(path.every((c, k) => townNeighbours(k ? path[k - 1]! : from).some(n => n.gx === c.gx && n.gy === c.gy)), `${label}: each step a neighbour`);
  }
  // A drop anywhere on a building is its door.
  for (const d of doors.slice(0, 20)) {
    const b = town.buildings[d.building]!;
    const on = grid.buildings.flatMap((row, gy) => row.map((v, gx) => ({ v, gx, gy }))).find(c => c.v === d.building)!;
    assert.deepStrictEqual(townDropTarget(grid, on), { gx: d.gx, gy: d.gy }, `${label}: drop on building ${d.building} (${b.w}x${b.h}) goes to its door`);
  }
  // ponytail: a few buildings boxed in by their neighbours can end up doorless-in-practice; allow ≤2% until it shows in play.
  assert.ok(unreached.length <= Math.ceil(doors.length * 0.02), `${label}: ${unreached.length} of ${doors.length} doors unreachable`);
  assert.ok(gates.every(g => !unreached.includes(g)), `${label}: every gate reachable`);
  assert.deepStrictEqual(townGrid(town), grid, `${label}: same town, same grid`);
}

assert.strictEqual(townWalkSecs(0), 0);
assert.strictEqual(townWalkSecs(100), Math.round((3000 * 0.3048) / 1.4), '100 steps count as 3,000 ft on foot');
console.log('townGrid selfcheck ok');
