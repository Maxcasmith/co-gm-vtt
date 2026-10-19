// Runnable check for emitters(): `tsx src/lights.selfcheck.ts` from packages/shared.
import type { Dungeon } from './types/dungeon.ts';
import { emitters, BURNING_EMISSION_FT } from './lights.ts';

function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const dungeon = {
  pointLights: [{ gx: 1, gy: 1, rangeFt: 10 }],
  entities: [
    { id: 'brazier', type: 'object', x: 4, y: 4, width: 3, height: 3, name: 'brazier', discovered: true, emission: 20 },
    { id: 'crate', type: 'object', x: 9, y: 9, name: 'crate', discovered: true },
    { id: 'pyre', type: 'object', x: 2, y: 8, name: 'crate', discovered: true, burning: true },
    { id: 'wisp', type: 'creature', x: 0, y: 0, name: 'wisp', discovered: false, statBlock: { emission: 15 } },
  ],
  hazardCells: [{ gx: 7, gy: 7, emission: 20 }, { gx: 7, gy: 8 }],
} as unknown as Dungeon;

const lights = emitters(dungeon, { wisp: { gx: 5, gy: 0 } });
check(same(lights, [
  { gx: 1, gy: 1, rangeFt: 10 },
  { gx: 5, gy: 5, rangeFt: 20 },
  { gx: 2, gy: 8, rangeFt: BURNING_EMISSION_FT },
  { gx: 5, gy: 0, rangeFt: 15 },
  { gx: 7, gy: 7, rangeFt: 20 },
]), `emitters: ${JSON.stringify(lights)}`);
check(emitters(dungeon).some(l => l.gx === 0 && l.gy === 0 && l.rangeFt === 15), 'creature with no live token lights from its map spot');
console.log('lights selfcheck ok');
