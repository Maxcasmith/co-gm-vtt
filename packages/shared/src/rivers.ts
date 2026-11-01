import type { Landmass } from "./landmass.ts";
import { DESERT_HEAT } from "./landmass.ts";
import { MinHeap, hexKey, hexNeighbours, type Hex } from "./worldMap.ts";

// Rivers on a landmass, derived from its heat map like the terrain — never stored. They run along hex
// edges, corner to corner. A corner is where three hexes meet, so it's named by those three; its height
// is theirs averaged (sea counts as 0). Priority flood from the coast gives every inland corner exactly
// one corner downhill, filling hollows on the way, so every river reaches the sea and rivers only ever
// merge, never split. Rain (the moisture noise, next to none in hot desert, more on high ground) adds up
// downstream; an edge carrying enough of it is a river, wider as tributaries join.

/** Rain reaching the sea for a river system to be drawn at all (sets how many mouths a continent has);
 * then the rain through an edge for it to be drawn — a stream (size 1), a river (2), a great river (3). */
export const RIVER_FLOW = 150, STREAM_FLOW = 40, RIVER_FLOW_2 = 200, RIVER_FLOW_3 = 600;

// hexNeighbours' order (a ring). A literal: worldMap.ts imports this file, so nothing of its runs at load.
const DIRS: Hex[] = [{ q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }];
const add = (a: Hex, d: Hex): Hex => ({ q: a.q + d.q, r: a.r + d.r });
const edgeKey = (a: Hex, b: Hex) => { const x = hexKey(a), y = hexKey(b); return x < y ? `${x}|${y}` : `${y}|${x}`; };

/** The two hexes beside both of two neighbouring hexes — the far ends of the edge between them. */
export function edgeEnds(a: Hex, b: Hex): [Hex, Hex] {
  const i = DIRS.findIndex(d => a.q + d.q === b.q && a.r + d.r === b.r);
  return [add(a, DIRS[(i + 5) % 6]!), add(a, DIRS[(i + 1) % 6]!)];
}

export interface Rivers {
  /** Size of the river between two neighbouring hexes: 0 none, else 1–3. */
  between(a: Hex, b: Hex): number;
}

const cache = new WeakMap<Landmass, Rivers>();
const NONE = new Map<string, number>();

/** One river network per landmass, each piece of land worked out the first time a hex on it is asked
 * (a landmass can own a few hexes cut off from the rest, so it's per connected piece, not per owner). */
export function riversOf(landmass: Landmass): Rivers {
  let rivers = cache.get(landmass);
  if (rivers) return rivers;
  const byHex = new Map<string, Map<string, number>>();
  const edgesAt = (h: Hex): Map<string, number> => {
    let edges = byHex.get(hexKey(h));
    if (!edges) {
      const owner = landmass.sample(h).owner;
      if (!owner) { byHex.set(hexKey(h), NONE); return NONE; }
      const built = buildRivers(landmass, owner, h);
      for (const k of built.land) byHex.set(k, built.edges);
      edges = built.edges;
    }
    return edges;
  };
  rivers = { between: (a, b) => { const e = edgesAt(a); return (e === NONE ? edgesAt(b) : e).get(edgeKey(a, b)) ?? 0; } };
  cache.set(landmass, rivers);
  return rivers;
}

interface Corner { hexes: [Hex, Hex, Hex]; height: number; rain: number; coast: boolean; next: number[] }

function buildRivers(landmass: Landmass, owner: string, from: Hex): { land: Iterable<string>; edges: Map<string, number> } {
  // Every hex of this landmass, by flood fill from the one asked about.
  const land = new Map<string, { h: Hex; elevation: number; rain: number }>();
  const seen = new Set<string>([hexKey(from)]);
  const stack = [from];
  while (stack.length) {
    const h = stack.pop()!;
    const s = landmass.sample(h);
    if (s.owner !== owner) continue;
    const dry = s.heat > DESERT_HEAT ? 0.1 : 1;
    land.set(hexKey(h), { h, elevation: s.elevation, rain: Math.max(0, 0.35 + s.moisture) * (0.5 + s.elevation) * dry });
    for (const n of hexNeighbours(h)) { const k = hexKey(n); if (!seen.has(k)) { seen.add(k); stack.push(n); } }
  }

  // Corners: each land hex's six, keyed by their three hexes. One touching the sea is a coast corner.
  // A corner sits at the average of its three hex centres, and axial coordinates are linear, so the
  // sum of the three is unique to it — a number key, far cheaper than naming the three.
  const corners = new Map<number, Corner>();
  const cornerKey = (hs: Hex[]) => (hs[0]!.q + hs[1]!.q + hs[2]!.q + 50000) * 200000 + hs[0]!.r + hs[1]!.r + hs[2]!.r + 50000;
  // Sorted, so ties in the flood break the same way whichever hex was asked about first.
  for (const k of [...land.keys()].sort()) {
    const { h } = land.get(k)!;
    for (let i = 0; i < 6; i++) {
      const d1 = DIRS[i]!, d2 = DIRS[(i + 1) % 6]!;
      const hexes: [Hex, Hex, Hex] = [h, add(h, d1), add(h, d2)];
      const ck = cornerKey(hexes);
      if (corners.has(ck)) continue;
      const on = [land.get(hexKey(hexes[1])), land.get(hexKey(hexes[2]))];
      // Its neighbours share two of its hexes: h's corners either side, and the one across the edge
      // between the other two (their third hex is h + d1 + d2).
      const prev = DIRS[(i + 5) % 6]!, after = DIRS[(i + 2) % 6]!;
      corners.set(ck, {
        hexes,
        height: (land.get(k)!.elevation + (on[0]?.elevation ?? 0) + (on[1]?.elevation ?? 0)) / 3,
        rain: (land.get(k)!.rain + (on[0]?.rain ?? 0) + (on[1]?.rain ?? 0)) / 3,
        coast: !on[0] || !on[1],
        next: [cornerKey([h, add(h, prev), hexes[1]]), cornerKey([h, hexes[2], add(h, after)]), cornerKey([hexes[1], hexes[2], add(hexes[1], d2)])],
      });
    }
  }

  // Priority flood from the coast: lowest first, so each inland corner is reached from the corner it
  // drains to. A hollow is filled to its rim (level never drops), so water always finds a way out.
  const down = new Map<number, number>();
  const level = new Map<number, number>();
  const order: number[] = [];
  const heap = new MinHeap<number>();
  for (const [k, c] of corners) if (c.coast) { level.set(k, c.height); heap.push(k, c.height); }
  while (heap.size) {
    const k = heap.pop()!;
    order.push(k);
    for (const n of corners.get(k)!.next) {
      const c = corners.get(n);
      if (!c || c.coast || level.has(n)) continue;
      const l = Math.max(c.height, level.get(k)!);
      level.set(n, l); down.set(n, k); heap.push(n, l);
    }
  }

  // Rain gathers downstream: highest corners first, each passing its flow to the one below.
  const flow = new Map<number, number>();
  for (const k of order) flow.set(k, corners.get(k)!.rain);
  for (let i = order.length - 1; i >= 0; i--) {
    const k = order[i]!, to = down.get(k);
    if (to !== undefined) flow.set(to, flow.get(to)! + flow.get(k)!);
  }
  // Each corner's mouth (coast-first order, so the corner below is already done). Only systems that
  // reach the sea as a river are drawn — their streams too, so they reach up into the hills.
  const mouth = new Map<number, number>();
  for (const k of order) { const to = down.get(k); mouth.set(k, to === undefined ? k : mouth.get(to)!); }
  const edges = new Map<string, number>();
  for (const k of order) {
    const to = down.get(k), f = flow.get(k)!;
    if (to === undefined || f < STREAM_FLOW || flow.get(mouth.get(k)!)! < RIVER_FLOW) continue;
    // The edge from k to `to` runs between the two hexes they share.
    const a = corners.get(k)!.hexes, b = new Set(corners.get(to)!.hexes.map(hexKey));
    const shared = a.filter(h => b.has(hexKey(h)));
    edges.set(edgeKey(shared[0]!, shared[1]!), f >= RIVER_FLOW_3 ? 3 : f >= RIVER_FLOW_2 ? 2 : 1);
  }
  return { land: land.keys(), edges };
}
