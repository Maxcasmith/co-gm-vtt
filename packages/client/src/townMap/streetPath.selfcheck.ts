// Runnable check for the party's street walk — `npx tsx src/townMap/streetPath.selfcheck.ts`
// from packages/client. Takes the shorter way round the streets, never cuts across.
import assert from 'node:assert';
import { pathLength, pointAlong, streetPath } from './streetPath.ts';

// A square of streets, A(0,0) B(100,0) C(100,100) D(0,100), with a long detour A–E–C via (−200,50).
const A = { x: 0, y: 0 }, B = { x: 100, y: 0 }, C = { x: 100, y: 100 }, D = { x: 0, y: 100 }, E = { x: -200, y: 50 };
const town = { streets: [[A, B], [B, C], [C, D], [D, A], [A, E, C]] };

const path = streetPath(town, { x: -5, y: -5 }, { x: 105, y: 105 });
assert.strictEqual(path.length, 5, 'from, A, B or D, C, to — not the detour');
assert.ok(!path.includes(E), 'skips the long way round');
assert.strictEqual(pathLength([A, B, C]), 200);
assert.deepStrictEqual(pointAlong([A, B, C], 150), { x: 100, y: 50 });
assert.deepStrictEqual(pointAlong([A, B, C], 999), C);
assert.deepStrictEqual(streetPath({ streets: [] }, A, C), [A, C], 'no streets: straight line');
console.log('streetPath ok');
