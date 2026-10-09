import assert from 'node:assert';
import { dieSolid, faceLabels, labelFor } from './geometry.ts';
import { d20Throws, damageThrows, parseFormula, splitSum } from './throws.ts';

// Every die's solid has the right number of faces, each wound outward (centroid · normal > 0).
const FACES = { 4: 4, 6: 6, 8: 8, 10: 10, 12: 12, 20: 20, 100: 10 } as const;
for (const [sides, n] of Object.entries(FACES)) {
  const s = dieSolid(Number(sides) as keyof typeof FACES);
  assert.strictEqual(s.faces.length, n, `d${sides} has ${n} faces`);
  for (const f of s.faces) {
    const [a, b, c] = f.map(i => s.vertices[i]!) as [number, number, number][];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nrm = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const cen = f.reduce((acc, i) => acc.map((x, k) => x + s.vertices[i]![k]!), [0, 0, 0]);
    assert.ok(nrm[0]! * cen[0]! + nrm[1]! * cen[1]! + nrm[2]! * cen[2]! > 0, `d${sides} face wound outward`);
  }
}
// d4 labels its vertices, so it needs one label per vertex.
assert.strictEqual(faceLabels(4).length, dieSolid(4).vertices.length);
// Every value a die can roll has a face that shows it (what the relabel looks up).
for (const sides of [4, 6, 8, 10, 12, 20] as const) for (let v = 1; v <= sides; v++) assert.ok(faceLabels(sides).includes(labelFor(sides, v)), `d${sides} shows ${v}`);
for (let v = 0; v <= 100; v += 10) assert.ok(faceLabels(100).includes(labelFor(100, v)), `d100 shows ${v}`);

// Formula parsing.
assert.deepStrictEqual(parseFormula('2d6+1d8+3'), { dice: [6, 6, 8], flat: 3 });
assert.deepStrictEqual(parseFormula('1d10 - 1'), { dice: [10], flat: -1 });
assert.strictEqual(parseFormula('2d7'), null, 'no d7');
assert.strictEqual(parseFormula('1d8 fire'), null);

// A split always adds up to the total and stays on the dice.
for (let sum = 0; sum <= 30; sum++) {
  const faces = splitSum([6, 6, 8], sum);
  const total = faces.reduce((a, d) => a + d.value, 0);
  assert.strictEqual(total, Math.min(Math.max(sum, 3), 20), `split of ${sum}`);
  for (const d of faces) assert.ok(d.value >= 1 && d.value <= d.sides);
}
// The flat part is not on the dice; a crit splits each pass over its own set.
assert.strictEqual(damageThrows('1d8+3', 9).reduce((a, d) => a + d.value, 0), 6);
const crit = damageThrows('2d6', 19, [7, 12]);
assert.strictEqual(crit.length, 4);
assert.strictEqual(crit.slice(0, 2).reduce((a, d) => a + d.value, 0), 7);
assert.strictEqual(crit.slice(2).reduce((a, d) => a + d.value, 0), 12);
assert.deepStrictEqual(damageThrows(undefined, 5), []);

// Advantage throws both d20s; a Lucky reroll shows the replaced die too.
assert.deepStrictEqual(d20Throws({ mode: 'advantage', modeSources: [], dice: [4, 17], keptIndex: 1, modifiers: [], total: 17 }).map(d => d.value), [4, 17]);
assert.deepStrictEqual(d20Throws({ mode: 'normal', modeSources: [], dice: [12], keptIndex: 0, rerolledFrom: 1, modifiers: [], total: 12 }).map(d => d.value), [1, 12]);

