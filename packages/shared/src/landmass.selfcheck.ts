// Standalone check for the world's landmasses — `tsx src/landmass.selfcheck.ts` from packages/shared.
// Asserts, over several seeds: deterministic per seed, 4–7 continents plus 20+ islands, the
// starting continent owns hex 0,0 and is about the old map's size, nothing else touches it, and
// its heat map gives it some mountains and hills without burying it in them. Climate: the start sits in
// the temperate band (not under snow), and across the seeds the world has both snowfields and deserts.
import { createLandmass, landTerrain } from './landmass.ts';
import { hexSpace } from './worldMap.ts';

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
  let c0 = 0, intruders = 0;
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
    check(land.terrainAt({ q, r }) === t, `${seed}: terrainAt matches the heat map`);
  }
  check(c0 > 5000 && c0 < 12000, `${seed}: starting continent is ${c0} hexes, want ~110×80`);
  check(intruders === 0, `${seed}: another continent reaches into the start's box (${intruders} hexes)`);
  const share = (t: string) => (counts[t] ?? 0) / c0;
  check(share('mountain') > 0.03 && share('mountain') < 0.25, `${seed}: mountain share ${share('mountain').toFixed(2)}`);
  check(share('hills') > 0.03, `${seed}: hills share ${share('hills').toFixed(2)}`);
  check(share('plains') > 0.25, `${seed}: plains share ${share('plains').toFixed(2)}`);
  check(share('snow') < 0.05, `${seed}: the starting continent is ${share('snow').toFixed(2)} snow`);
  const s0 = land.sample({ q: 0, r: 0 });
  check(land.terrainAt({ q: 0, r: 0 }) !== 'snow' && s0.heat < 0.8, `${seed}: start heat ${s0.heat.toFixed(2)}, want temperate`);
  for (let r = -240; r <= 240; r += 4) for (let q = -280; q <= 280; q += 4) {
    const t = land.terrainAt({ q, r });
    if (t === 'snow' || t === 'desert') world[t]++;
  }
}
check(world.snow > 0 && world.desert > 0, `the worlds have snow (${world.snow}) and desert (${world.desert}) hexes`);
console.log('landmass selfcheck OK');
