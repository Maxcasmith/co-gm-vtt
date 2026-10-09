import type { DieThrow } from '../types.ts';

export type V3 = [number, number, number];

// Non-null `!` on array reads below: every index comes from a loop bounded by that same array (or a face list built
// from it), so it is always in range — noUncheckedIndexedAccess just can't see that.

/** A die's solid: unit-ish vertices and its logical faces (pentagons stay pentagons), each wound outward. */
export interface DieSolid {
  vertices: V3[];
  faces: number[][];
}

const PHI = (1 + Math.sqrt(5)) / 2;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * The faces of a convex solid from its vertices alone: every plane through three vertices with all the others behind
 * it is a face; the vertices on it are sorted around its centre, counter-clockwise seen from outside. O(n³) — fine
 * for n ≤ 20, and it means no die's face table is hand-typed.
 */
function hullFaces(vertices: V3[]): number[][] {
  const eps = 1e-6;
  const seen = new Set<string>();
  const faces: number[][] = [];
  const n = vertices.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    let normal = norm(cross(sub(vertices[j]!, vertices[i]!), sub(vertices[k]!, vertices[i]!)));
    if (Math.hypot(...normal) < eps) continue;
    let d = dot(normal, vertices[i]!);
    const side = vertices.map(v => dot(normal, v) - d);
    if (side.some(s => s > eps)) {
      if (side.some(s => s < -eps)) continue; // vertices on both sides: not a face
      normal = [-normal[0], -normal[1], -normal[2]]; d = -d;
    }
    const on = vertices.map((_, idx) => idx).filter(idx => Math.abs(dot(normal, vertices[idx]!) - d) < eps);
    const key = on.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const c = on.reduce<V3>((acc, idx) => [acc[0] + vertices[idx]![0] / on.length, acc[1] + vertices[idx]![1] / on.length, acc[2] + vertices[idx]![2] / on.length], [0, 0, 0]);
    const u = norm(sub(vertices[on[0]!]!, c));
    const w = cross(normal, u);
    on.sort((a, b) => {
      const pa = sub(vertices[a]!, c), pb = sub(vertices[b]!, c);
      return Math.atan2(dot(pa, w), dot(pa, u)) - Math.atan2(dot(pb, w), dot(pb, u));
    });
    faces.push(on);
  }
  return faces;
}

/** Pentagonal trapezohedron (d10): ring of 10 at z = ±a, apexes at ±h — h = a(1 + cos36°)/(1 − cos36°) keeps each kite planar. */
function d10Vertices(): V3[] {
  const a = 0.1, c = Math.cos(Math.PI / 5);
  const h = (a * (1 + c)) / (1 - c);
  const ring: V3[] = Array.from({ length: 10 }, (_, i) => [Math.cos((i * Math.PI) / 5), Math.sin((i * Math.PI) / 5), i % 2 ? -a : a]);
  return [[0, 0, h], [0, 0, -h], ...ring];
}

function signs(...axes: number[][]): V3[] {
  const out: V3[] = [];
  const rec = (i: number, acc: number[]) => {
    if (i === axes.length) { out.push(acc as V3); return; }
    for (const v of axes[i]!) rec(i + 1, [...acc, v]);
  };
  rec(0, []);
  return out;
}

const VERTICES: Record<DieThrow['sides'], () => V3[]> = {
  4: () => [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]],
  6: () => signs([-1, 1], [-1, 1], [-1, 1]),
  8: () => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
  10: d10Vertices,
  12: () => [
    ...signs([-1, 1], [-1, 1], [-1, 1]),
    ...signs([0], [-1 / PHI, 1 / PHI], [-PHI, PHI]),
    ...signs([-1 / PHI, 1 / PHI], [-PHI, PHI], [0]),
    ...signs([-PHI, PHI], [0], [-1 / PHI, 1 / PHI]),
  ],
  20: () => [...signs([0], [-1, 1], [-PHI, PHI]), ...signs([-1, 1], [-PHI, PHI], [0]), ...signs([-PHI, PHI], [0], [-1, 1])],
  100: d10Vertices,
};

const solids = new Map<DieThrow['sides'], DieSolid>();

/** The die's solid, scaled so its circumradius is 1. */
export function dieSolid(sides: DieThrow['sides']): DieSolid {
  let s = solids.get(sides);
  if (!s) {
    const raw = VERTICES[sides]();
    const r = Math.max(...raw.map(v => Math.hypot(...v)));
    const vertices = raw.map(v => [v[0] / r, v[1] / r, v[2] / r] as V3);
    s = { vertices, faces: hullFaces(vertices) };
    solids.set(sides, s);
  }
  return s;
}

/** What each face (d4: each vertex) reads, in face order. d10 shows 0 for 10, d100 the tens 00–90. */
export function faceLabels(sides: DieThrow['sides']): string[] {
  if (sides === 10) return Array.from({ length: 10 }, (_, i) => String(i));
  if (sides === 100) return Array.from({ length: 10 }, (_, i) => `${i}0`);
  return Array.from({ length: sides }, (_, i) => String(i + 1));
}

/** The label a value is shown by (d10 10 → "0", d100 100 → "00"). */
export function labelFor(sides: DieThrow['sides'], value: number): string {
  if (sides === 10) return String(value % 10);
  if (sides === 100) return value % 100 === 0 ? '00' : String(value);
  return String(value);
}
