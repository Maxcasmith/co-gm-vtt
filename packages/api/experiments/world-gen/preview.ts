// PREVIEW — renders shared/landmass.ts for a few seeds as PNGs: the whole world (continents, islands),
// the starting continent hex by hex with terrain, and its elevation heat map. No model calls.   (from packages/api)
//   npx tsx experiments/world-gen/preview.ts   SEEDS=a,b,c   OUT=/some/dir
import sharp from 'sharp';
import { createLandmass, createTerrain, hexSpace, pixelToHex, isSnowy, landTerrain, type Terrain } from 'shared';

const OUT = process.env.OUT ?? '/tmp/world-gen-preview';
const SEEDS = (process.env.SEEDS ?? 'alpha,bravo,charlie,delta').split(',');

const SNOW: [number, number, number] = [222, 228, 234];
const TERRAIN: Record<Terrain, [number, number, number]> = {
  desert: [214, 184, 120], water: [38, 70, 112], beach: [216, 198, 144], road: [200, 173, 127], plains: [170, 190, 110], hills: [150, 135, 90], forest: [60, 110, 60], bog: [95, 110, 85], mountain: [120, 115, 115],
};
// Elevation ramp: sea, then green → yellow → brown → white.
const ramp = (e: number): [number, number, number] => {
  const stops: Array<[number, [number, number, number]]> = [[0, [40, 120, 60]], [0.35, [200, 200, 90]], [0.62, [140, 90, 50]], [1, [250, 250, 250]]];
  for (let i = 1; i < stops.length; i++) {
    const [e1, c1] = stops[i]!, [e0, c0] = stops[i - 1]!;
    if (e <= e1) { const t = (e - e0) / (e1 - e0); return c0.map((v, k) => Math.round(v + (c1[k]! - v) * t)) as [number, number, number]; }
  }
  return stops.at(-1)![1];
};

async function png(file: string, w: number, h: number, px: (x: number, y: number) => [number, number, number]) {
  const buf = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) buf.set(px(x, y), (y * w + x) * 3);
  await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toFile(`${OUT}/${file}`);
}

await import('node:fs/promises').then(fs => fs.mkdir(OUT, { recursive: true }));
for (const seed of SEEDS) {
  const t0 = Date.now();
  const land = createLandmass(seed);
  const extent = Math.max(...land.seeds.map(s => Math.max(Math.abs(s.x), Math.abs(s.y)) + Math.max(s.rx, s.ry))) + 20;

  // World: one pixel per hex-space unit, sampled continuously. Starting continent tinted warmer.
  const W = Math.ceil(extent * 2);
  await png(`${seed}-world.png`, W, W, (x, y) => {
    const s = land.sampleAt(x - extent, y - extent);
    if (!s.owner) return TERRAIN.water;
    const c = isSnowy(s) ? SNOW : TERRAIN[landTerrain(s)];
    return s.owner === 'c0' ? [Math.min(255, c[0] + 40), c[1], c[2]] : c;
  });

  // Starting continent as the hex map draws it (beaches and all): 4 px per hex-space unit, each pixel its hex's colour.
  const terrainAt = createTerrain({ seed, anchors: [], roads: [], landmass: land });
  const c0 = land.seeds[0]!, half = Math.max(c0.rx, c0.ry) + 25, S = 4, CW = Math.ceil(half * 2 * S);
  const hexAt = (x: number, y: number) => pixelToHex(x / S - half, y / S - half, 1 / Math.sqrt(3));
  await png(`${seed}-continent.png`, CW, CW, (x, y) => TERRAIN[terrainAt(hexAt(x, y))]);
  await png(`${seed}-elevation.png`, CW, CW, (x, y) => {
    const s = land.sample(hexAt(x, y));
    return s.owner ? ramp(s.elevation) : TERRAIN.water;
  });

  // Stats: land hexes per landmass over the bounding box, terrain mix on the start.
  const counts = new Map<string, number>(), mix = new Map<string, number>();
  for (let r = -Math.ceil(extent / 0.866); r <= Math.ceil(extent / 0.866); r++) for (let q = -Math.ceil(extent * 1.6); q <= Math.ceil(extent * 1.6); q++) {
    const p = hexSpace({ q, r });
    if (Math.abs(p.x) > extent || Math.abs(p.y) > extent) continue;
    const s = land.sample({ q, r });
    if (!s.owner) continue;
    counts.set(s.owner, (counts.get(s.owner) ?? 0) + 1);
    if (s.owner === 'c0') { const t = landTerrain(s); mix.set(t, (mix.get(t) ?? 0) + 1); }
  }
  const continents = land.seeds.filter(s => s.kind === 'continent').map(s => `${s.id}:${counts.get(s.id) ?? 0}`);
  const islands = land.seeds.filter(s => s.kind === 'island');
  console.log(`${seed}: ${continents.length} continents [${continents.join(' ')}], ${islands.length} islands (${islands.filter(s => counts.get(s.id)).length} surfaced), start ${land.terrainAt({ q: 0, r: 0 })}, c0 mix ${[...mix].map(([k, v]) => `${k} ${Math.round(100 * v / (counts.get('c0') ?? 1))}%`).join(', ')} — ${Date.now() - t0} ms`);
}
console.log(`PNGs in ${OUT}`);
