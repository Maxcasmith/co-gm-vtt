// Standalone check for the world's landmasses — `tsx src/landmass.selfcheck.ts` from packages/shared.
// Asserts, over several seeds: deterministic per seed, 4–7 continents plus 20+ islands, the
// starting continent owns hex 0,0 and is about the old map's size, nothing else touches it, and
// its heat map gives it some mountains and hills without burying it in them. Climate: the start sits in
// the temperate band (not under snow), and across the seeds the world has both snowy ground and deserts.
import { createLandmass, isSnowy, islandChains, landTerrain, seaAnchors } from './landmass.ts';
import { createTerrain, terrainHours, hexNeighbours, hexSpace, routeHours } from './worldMap.ts';

function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }

const world = { snow: 0, desert: 0 };
for (const seed of ['one', 'two', 'three', 'four', 'five']) {
  const land = createLandmass(seed), again = createLandmass(seed);
  check(JSON.stringify(land.seeds) === JSON.stringify(again.seeds), `${seed}: seeds deterministic`);

  const continents = land.seeds.filter(s => s.kind === 'continent');
  check(continents.length >= 4 && continents.length <= 7, `${seed}: ${continents.length} continents, want 4–7`);
  check(land.seeds.filter(s => s.kind === 'island').length >= 20, `${seed}: islands`);
  check(land.sample({ q: 0, r: 0 }).owner === 'c0', `${seed}: the start hex is on the starting continent`);

  // Walk the starting continent's box: its size, its terrain mix, and nothing else's land inside it.
  const counts: Record<string, number> = {};
  let c0 = 0, intruders = 0, snowyLow = 0;
  for (let r = -80; r <= 80; r++) for (let q = -120; q <= 120; q++) {
    const p = hexSpace({ q, r });
    if (Math.abs(p.x) > 90 || Math.abs(p.y) > 70) continue;
    const s = land.sample({ q, r });
    check(JSON.stringify(s) === JSON.stringify(again.sample({ q, r })), `${seed}: sample deterministic at ${q},${r}`);
    if (!s.owner) continue;
    if (s.owner !== 'c0') { if (!s.owner.startsWith('i')) intruders++; continue; }
    c0++;
    const t = landTerrain(s);
    counts[t] = (counts[t] ?? 0) + 1;
    if (isSnowy(s) && t !== 'mountain') snowyLow++;
    check(land.terrainAt({ q, r }) === t, `${seed}: terrainAt matches the heat map`);
  }
  check(c0 > 5000 && c0 < 12000, `${seed}: starting continent is ${c0} hexes, want ~110×80`);
  check(intruders === 0, `${seed}: another continent reaches into the start's box (${intruders} hexes)`);
  const share = (t: string) => (counts[t] ?? 0) / c0;
  check(share('mountain') > 0.03 && share('mountain') < 0.25, `${seed}: mountain share ${share('mountain').toFixed(2)}`);
  check(share('hills') > 0.03, `${seed}: hills share ${share('hills').toFixed(2)}`);
  check(share('plains') > 0.25, `${seed}: plains share ${share('plains').toFixed(2)}`);
  // Snowy peaks are fine at home; snowy lowland isn't.
  check(snowyLow / c0 < 0.05, `${seed}: the starting continent's low ground is ${(snowyLow / c0).toFixed(2)} snowy`);
  const s0 = land.sample({ q: 0, r: 0 });
  // The start town's hex: a town is pinned to low ground, so it has the valley's warmth (createTerrain).
  check(!isSnowy({ owner: s0.owner, heat: s0.lowHeat }) && s0.heat < 0.8, `${seed}: start heat ${s0.heat.toFixed(2)}, want temperate`);
  for (let r = -240; r <= 240; r += 4) for (let q = -280; q <= 280; q += 4) {
    const s = land.sample({ q, r });
    if (isSnowy(s)) world.snow++;
    if (s.owner && landTerrain(s) === 'desert') world.desert++;
  }
}
check(world.snow > 0 && world.desert > 0, `the worlds have snowy (${world.snow}) and desert (${world.desert}) hexes`);
// Snow is a flag on the terrain, not a terrain: a snowy hex costs its terrain's snowy hours (terrainHours).
{
  const land = createLandmass('one'), terrainAt = createTerrain({ seed: 'one', anchors: [], roads: [], landmass: land });
  let hex = null;
  for (let r = -240; r <= 240 && !hex; r += 2) for (let q = -280; q <= 280 && !hex; q += 2) if (terrainAt.snowy({ q, r })) hex = { q, r };
  check(hex, 'one: a snowy hex somewhere');
  const t = terrainAt(hex!), from = hexNeighbours(hex!).find(n => terrainAt(n) !== 'water')!;
  check(t !== 'water' && routeHours(terrainAt, from, [hex!]) === terrainHours(t, true), `one: snowy ${t} costs ${routeHours(terrainAt, from, [hex!])}h`);
}
// Difficult terrain doesn't stack: snow doubles open ground, up to forest's 4, and never slows forest or mountain more.
check(terrainHours('road', true) === 2 && terrainHours('plains', true) === 4 && terrainHours('forest', true) === 4 && terrainHours('mountain', true) === 8, 'snowy hours');
// Island chains hold each island at most once (small lone ones in none); each sea's label sits on open water between two continents.
for (const seed of ['one', 'two', 'three']) {
  const land = createLandmass(seed), isles = land.seeds.filter(s => s.kind === 'island').map(s => s.id).sort();
  const chains = islandChains(land), seas = seaAnchors(land);
  const inChains = chains.flatMap(c => c.islands);
  check(new Set(inChains).size === inChains.length && inChains.every(id => isles.includes(id)), `${seed}: no island in two chains`);
  check(chains.every(c => c.islands.length > 1 || Math.max(...land.seeds.filter(s => s.id === c.id).map(s => s.rx)) >= 7), `${seed}: a lone chain is a big island`);
  check(chains.length >= 2 && chains.length < isles.length, `${seed}: ${chains.length} chains of ${isles.length} islands`);
  check(seas.length >= 2, `${seed}: ${seas.length} seas`);
  check(seas.every(s => !land.sampleAt(s.x, s.y).owner), `${seed}: sea labels on water`);
}
console.log('landmass selfcheck OK');
