// Standalone check for rivers — `tsx src/rivers.selfcheck.ts` from packages/shared.
// Over several seeds, on the starting continent: every river network reaches the sea, there are a
// handful of mouths, the same seed gives the same rivers, and building them is quick.
import { createLandmass } from './landmass.ts';
import { edgeEnds, riversOf } from './rivers.ts';
import { createTerrain, hexKey, hexNeighbours, routeHours, type Hex } from './worldMap.ts';

function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }

for (const seed of ['one', 'two', 'three', 'four', 'five', 'alpha']) {
  const land = createLandmass(seed);
  const t0 = performance.now();
  const rivers = riversOf(land);
  rivers.between({ q: 0, r: 0 }, { q: 1, r: 0 });
  const ms = performance.now() - t0;

  // Walk the start continent; join river edges at their corners and see which networks reach the coast.
  const onLand = (h: Hex) => land.sample(h).owner === 'c0';
  const parent = new Map<string, string>();
  const find = (k: string): string => { const p = parent.get(k) ?? k; if (p === k) return k; const r = find(p); parent.set(k, r); return r; };
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  const coastCorners = new Set<string>();
  const cornerKey = (hs: Hex[]) => hs.map(hexKey).sort().join(' ');
  let edges = 0, mouths = 0, big = 0;
  const seen = new Set<string>();
  for (let r = -80; r <= 80; r++) for (let q = -120; q <= 120; q++) {
    const a = { q, r };
    if (!onLand(a)) continue;
    for (const b of hexNeighbours(a)) {
      const k = [hexKey(a), hexKey(b)].sort().join('|');
      if (seen.has(k)) continue;
      seen.add(k);
      const size = rivers.between(a, b);
      check(size === rivers.between(b, a), `${seed}: river size is the same both ways`);
      if (!size) continue;
      edges++;
      if (size >= 2) big++;
      const [c, d] = edgeEnds(a, b);
      const ck = cornerKey([a, b, c]), dk = cornerKey([a, b, d]);
      join(ck, dk);
      for (const [key, x] of [[ck, c], [dk, d]] as const) if (!onLand(x) || !onLand(b)) { coastCorners.add(key); }
      if (!onLand(c) || !onLand(d)) mouths++;
    }
  }
  const reaching = new Set([...coastCorners].map(find));
  const networks = new Set([...parent.keys()].map(find));
  check([...networks].every(n => reaching.has(n)), `${seed}: ${[...networks].filter(n => !reaching.has(n)).length} river networks never reach the sea`);
  check(mouths >= 3 && mouths <= 8, `${seed}: ${mouths} river mouths on the start continent, want 3–8`);
  check(big > 0, `${seed}: no river grows past the smallest size`);
  check(ms < 400, `${seed}: rivers took ${ms.toFixed(0)} ms`);

  const again = riversOf(createLandmass(seed));
  for (const k of [...seen].slice(0, 4000)) {
    const [a, b] = k.split('|').map(s => { const [q, r] = s.split(',').map(Number); return { q: q!, r: r! }; }) as [Hex, Hex];
    check(again.between(a, b) === rivers.between(a, b), `${seed}: rivers deterministic`);
  }
  console.log(`${seed}: ${edges} river edges, ${mouths} mouths, ${big} big, ${networks.size} networks, built in ${ms.toFixed(0)} ms`);
}
// Rivers are crossed only at bridges: a road on one side and a road or a place on the other.
{
  const land = createLandmass('alpha'), rivers = riversOf(land);
  let edge: [Hex, Hex] | null = null;
  for (let r = -40; r <= 40 && !edge; r++) for (let q = -60; q <= 60 && !edge; q++) {
    const b = hexNeighbours({ q, r }).find(n => rivers.between({ q, r }, n));
    if (b) edge = [{ q, r }, b];
  }
  check(edge, 'alpha: a river near the start');
  const [a, b] = edge!;
  const bare = createTerrain({ seed: 'alpha', anchors: [], roads: [], landmass: land });
  check(bare.river(a, b) > 0 && !bare.crosses(a, b) && routeHours(bare, a, [b]) === null, 'alpha: no crossing without a bridge');
  const bridged = createTerrain({ seed: 'alpha', anchors: [{ hex: b }], roads: [hexKey(a)], landmass: land });
  check(bridged.crosses(a, b) && routeHours(bridged, a, [b]) !== null, 'alpha: a road to a place bridges the river');
}
console.log('rivers selfcheck OK');
