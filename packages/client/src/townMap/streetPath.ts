import type { PlayerTownMap, TownPoint } from 'shared';

// The party's walk between two places: along the main streets, which all meet at the places'
// junctions (api townMap.ts). Lanes are dead ends off the streets, so they're never on the way.

const dist = (a: TownPoint, b: TownPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const key = (p: TownPoint) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;

/** `from` → nearest street point → shortest way along the streets → nearest to `to` → `to`. */
export function streetPath(town: Pick<PlayerTownMap, 'streets'>, from: TownPoint, to: TownPoint): TownPoint[] {
  const pts = new Map<string, TownPoint>();
  const links = new Map<string, Map<string, number>>();
  for (const line of town.streets) line.forEach((p, k) => {
    pts.set(key(p), p);
    if (!links.has(key(p))) links.set(key(p), new Map());
    if (!k) return;
    const q = line[k - 1]!, d = dist(p, q);
    links.get(key(p))!.set(key(q), d);
    links.get(key(q))!.set(key(p), d);
  });
  const nearest = (at: TownPoint) => [...pts.keys()].reduce<string | null>((best, k) => best && dist(pts.get(best)!, at) <= dist(pts.get(k)!, at) ? best : k, null);
  const start = nearest(from), goal = nearest(to);
  if (!start || !goal) return [from, to];

  // Dijkstra — a town has tens of street points, so a linear scan for the next one is plenty.
  const cost = new Map([[start, 0]]);
  const prev = new Map<string, string>();
  const open = new Set([start]);
  while (open.size) {
    const here = [...open].reduce((a, b) => cost.get(a)! <= cost.get(b)! ? a : b);
    open.delete(here);
    if (here === goal) break;
    for (const [next, d] of links.get(here)!) {
      const c = cost.get(here)! + d;
      if (c < (cost.get(next) ?? Infinity)) { cost.set(next, c); prev.set(next, here); open.add(next); }
    }
  }
  if (!cost.has(goal)) return [from, to];
  const way = [goal];
  while (way[0] !== start) way.unshift(prev.get(way[0]!)!);
  return [from, ...way.map(k => pts.get(k)!), to];
}

export const pathLength = (path: TownPoint[]) => path.reduce((sum, p, i) => sum + (i ? dist(path[i - 1]!, p) : 0), 0);

/** The point `d` metres along `path`. */
export function pointAlong(path: TownPoint[], d: number): TownPoint {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, seg = dist(a, b);
    if (d <= seg) return seg ? { x: a.x + (b.x - a.x) * d / seg, y: a.y + (b.y - a.y) * d / seg } : a;
    d -= seg;
  }
  return path.at(-1)!;
}
