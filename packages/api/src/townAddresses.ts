// Street names and house numbers for a town map. Main streets run hub to hub as separate polylines; here the two
// running straightest through each junction are chained into one named street, every lane is a way of its own, and
// every building is numbered along the way it stands on. Pure and seeded, so a town named once stays that way — the
// result is saved with the town (`TownMap.ways`, `TownBuilding.way`/`no`) and never rolled again.
import { seededRandom, segmentDistance, type TownBuilding, type TownMap, type TownPoint, type TownWay } from 'shared';
import { STREET_FIRST, STREET_SECOND, STREET_SUFFIX_MAJOR, STREET_SUFFIX_MINOR } from './townStreetNames.ts';
import { compassHeading } from './worldMap.ts';

const dist = (a: TownPoint, b: TownPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const key = (p: TownPoint) => `${p.x},${p.y}`;
const SUFFIXES = [...STREET_SUFFIX_MAJOR, ...STREET_SUFFIX_MINOR];
/** Two streets meeting at a junction this close to dead straight (radians off a full turn) carry one name through. */
const STRAIGHT = 0.75;

type End = { i: number; start: boolean };
const endKey = (e: End) => `${e.i}:${e.start}`;

/** Main-street polylines chained straight on through their junctions, each chain one path. */
export function chainStreets(streets: TownPoint[][]): TownPoint[][] {
  const at = new Map<string, End[]>();
  streets.forEach((l, i) => {
    for (const start of [true, false]) {
      const k = key(start ? l[0]! : l.at(-1)!);
      (at.get(k) ?? at.set(k, []).get(k)!).push({ i, start });
    }
  });
  const leaving = (e: End) => {
    const l = streets[e.i]!;
    const [a, b] = e.start ? [l[0]!, l[1]!] : [l.at(-1)!, l.at(-2)!];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const link = new Map<string, End>();
  for (const ends of at.values()) {
    const pairs: Array<[number, End, End]> = [];
    for (let a = 0; a < ends.length; a++) for (let b = a + 1; b < ends.length; b++) {
      if (ends[a]!.i === ends[b]!.i) continue;
      const turn = Math.abs(Math.atan2(Math.sin(leaving(ends[a]!) - leaving(ends[b]!)), Math.cos(leaving(ends[a]!) - leaving(ends[b]!))));
      if (turn > Math.PI - STRAIGHT) pairs.push([turn, ends[a]!, ends[b]!]);
    }
    for (const [, a, b] of pairs.sort((x, y) => y[0] - x[0])) {
      if (link.has(endKey(a)) || link.has(endKey(b))) continue;
      link.set(endKey(a), b);
      link.set(endKey(b), a);
    }
  }
  const used = new Set<number>();
  const chains: TownPoint[][] = [];
  for (let first = 0; first < streets.length; first++) {
    if (used.has(first)) continue;
    // Back to the chain's head: the end with nothing linked (or where a loop closes).
    let head: End = { i: first, start: true };
    for (const seen = new Set([first]); ;) {
      const prev = link.get(endKey(head));
      if (!prev || seen.has(prev.i)) break;
      seen.add(prev.i);
      head = { i: prev.i, start: !prev.start };
    }
    const path: TownPoint[] = [];
    for (let e: End | undefined = head; e && !used.has(e.i);) {
      used.add(e.i);
      const l = e.start ? streets[e.i]! : [...streets[e.i]!].reverse();
      path.push(...(path.length ? l.slice(1) : l));
      e = link.get(endKey({ i: e.i, start: !e.start }));
    }
    chains.push(path);
  }
  return chains;
}

/** Where `p` falls along `path`: distance along it, distance off it, and the foot of the perpendicular. */
export function along(p: TownPoint, path: TownPoint[]): { s: number; off: number; foot: TownPoint } {
  let best = { s: 0, off: Infinity, foot: path[0]! }, run = 0;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1]!, b = path[k]!, seg = dist(a, b);
    const off = segmentDistance(p, a, b);
    if (off < best.off) {
      const t = seg ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (seg * seg))) : 0;
      best = { s: run + t * seg, off, foot: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } };
    }
    run += seg;
  }
  return best;
}

export const nearestWay = (ways: TownWay[], p: TownPoint) =>
  ways.map((w, i) => ({ i, ...along(p, w.path) })).sort((a, b) => a.off - b.off)[0];

/** "Weirside Cot, Dry Street" / "the Dry Street" → "Dry Street" when it reads as a street name, else null. */
export function streetPart(name: string): string | null {
  const last = name.split(',').at(-1)!.trim().replace(/^the\s+/i, '').replace(/\s*\(.*\)$/, '');
  const words = last.split(/\s+/);
  // Two to four words: "the cot by the Eel Steps" is a description, not a street.
  return words.length >= 2 && words.length <= 4 && SUFFIXES.some(s => s.toLowerCase() === words.at(-1)!.toLowerCase()) && /^[A-Za-z' -]+$/.test(last)
    ? words.map(w => w[0]!.toUpperCase() + w.slice(1)).join(' ')
    : null;
}

/**
 * Names every street and lane and numbers every building — once: a town that already has `ways` is left alone
 * (false). `places` (slug → name) lets a town saved before streets had names keep one a place already uses
 * ("Dry Street"): the way that place's building stands on takes it.
 */
export function nameTown(town: TownMap, places: Record<string, string> = {}): boolean {
  if (town.ways) return false;
  const paths: Array<{ path: TownPoint[]; major: boolean }> = [
    ...chainStreets(town.streets).map(path => ({ path, major: true })),
    ...town.lanes.map(path => ({ path, major: false })),
  ];
  // Main streets count from the end nearer the centre; a lane from where it leaves its street (its first point).
  for (const p of paths) if (p.major && dist(p.path[0]!, { x: 0, y: 0 }) > dist(p.path.at(-1)!, { x: 0, y: 0 })) p.path.reverse();
  const ways: TownWay[] = paths.map(p => ({ name: '', ...p }));

  for (const b of town.buildings) {
    const street = b.place && places[b.place] ? streetPart(places[b.place]!) : null;
    const w = street && nearestWay(ways, b);
    if (w && !ways[w.i]!.name && !ways.some(o => o.name === street)) ways[w.i]!.name = street;
  }
  const rand = seededRandom(`${town.seed}:streets`);
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
  const taken = new Set(ways.filter(w => w.name).map(w => w.name.split(' ').slice(0, -1).join(' ')));
  for (const w of ways) {
    if (w.name) continue;
    for (let tries = 0; tries < 500; tries++) {
      const first = pick(STREET_FIRST), second = pick(STREET_SECOND), suffix = pick(w.major ? STREET_SUFFIX_MAJOR : STREET_SUFFIX_MINOR);
      const stem = `${first} ${second}`;
      if (second === suffix || (taken.has(stem) && tries < 499)) continue;
      taken.add(stem);
      w.name = `${stem} ${suffix}`;
      break;
    }
  }
  town.ways = ways;

  const byWay = new Map<number, Array<{ b: TownBuilding; s: number }>>();
  for (const b of town.buildings) {
    const w = nearestWay(ways, b)!;
    (byWay.get(w.i) ?? byWay.set(w.i, []).get(w.i)!).push({ b, s: w.s });
  }
  for (const [i, list] of byWay) list.sort((a, b) => a.s - b.s).forEach(({ b }, n) => { b.way = i; b.no = n + 1; });
  return true;
}

/** A building added after naming (claimBuilding, once the town is full): the next number on its nearest way. */
export function numberBuilding(town: TownMap, b: TownBuilding): void {
  if (!town.ways?.length) return;
  const w = nearestWay(town.ways, b)!;
  b.way = w.i;
  b.no = Math.max(0, ...town.buildings.filter(o => o.way === w.i && o !== b).map(o => o.no ?? 0)) + 1;
}

export interface Address { no: number; street: string; side: string; major: boolean }

/** A building's address: "4 Dry Street, on its west side". Null before the town is named. */
export function addressOf(town: TownMap, b: TownBuilding): Address | null {
  const way = b.way !== undefined ? town.ways?.[b.way] : undefined;
  if (!way || b.no === undefined) return null;
  const { foot } = along(b, way.path);
  return { no: b.no, street: way.name, side: compassHeading(b.x - foot.x, b.y - foot.y), major: way.major };
}

export const formatAddress = (a: Address) => `${a.no} ${a.street}, ${a.side} side`;

/** The way a name means — its own name, case and "the" aside, or the street part of an address. */
export function wayNamed(town: TownMap, name: string): number | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/^the\s+/, '').replace(/[^a-z ]+/g, '').trim();
  const want = [norm(name), norm(streetPart(name) ?? '')].filter(Boolean);
  const i = town.ways?.findIndex(w => want.includes(norm(w.name)));
  return i === undefined || i < 0 ? undefined : i;
}
