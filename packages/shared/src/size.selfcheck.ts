// Runnable check for creature size on the map (types/combat.ts): `tsx src/size.selfcheck.ts` from packages/shared.
import { capSize, covers, footprint, gapFt } from './types/combat.ts';
import { findPath } from './types/dungeon.ts';

function check(ok: unknown, msg: string): void { if (!ok) throw new Error(msg); }

check(footprint({ gx: 3, gy: 4 }, 'Medium').length === 1, 'a Medium creature is one cell');
check(JSON.stringify(footprint({ gx: 3, gy: 4 }, 'Large')) === JSON.stringify([{ gx: 3, gy: 4 }, { gx: 4, gy: 4 }, { gx: 3, gy: 5 }, { gx: 4, gy: 5 }]), 'Large: 2x2 right and down from its top-left');
check(footprint({ gx: 0, gy: 0 }, 'Gargantuan').length === 16, 'Gargantuan 4x4');
check(covers({ gx: 3, gy: 4 }, 'Huge', { gx: 5, gy: 6 }) && !covers({ gx: 3, gy: 4 }, 'Huge', { gx: 6, gy: 6 }), 'Huge covers 3x3');
// A Large creature at (3,4) covers 3-4 x 4-5: a Medium one touching it on any side is 5 ft away.
for (const c of [{ gx: 2, gy: 4 }, { gx: 5, gy: 5 }, { gx: 4, gy: 6 }, { gx: 5, gy: 3 }]) check(gapFt({ gx: 3, gy: 4 }, 'Large', c, 'Medium') === 5, `adjacent to Large from ${JSON.stringify(c)}`);
check(gapFt({ gx: 3, gy: 4 }, 'Large', { gx: 7, gy: 4 }, 'Medium') === 15, 'three cells from its right edge');
check(gapFt({ gx: 3, gy: 4 }, 'Medium', { gx: 7, gy: 4 }, 'Medium') === 20, 'one-cell creatures as before');
check(gapFt({ gx: 0, gy: 0 }, 'Huge', { gx: 3, gy: 3 }, 'Huge') === 5, 'two Huge side by side diagonally');
check(gapFt({ gx: 0, gy: 0 }, 'Large', { gx: 1, gy: 1 }, 'Medium') === 0, 'overlapping is 0');
check(capSize('Gargantuan', 'Large') === 'Large' && capSize('Small', 'Large') === 'Small', 'capped to Large');
// A wall down column 4 of an 8x8 room with a one-cell doorway at row 2, and a two-cell gap at rows 5-6 when opened.
const room = (gap: number[]) => Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => x === 4 && !gap.includes(y) ? 0 : 1));
check(findPath(room([2]), 1, 2, 6, 2) !== null, 'a Medium walker takes the one-cell doorway');
check(findPath(room([2]), 1, 2, 6, 2, undefined, undefined, { size: 2 }) === null, 'a Large walker cannot fit through it');
const wide = findPath(room([2, 5, 6]), 1, 2, 6, 2, undefined, undefined, { size: 2 });
check(wide !== null && wide.some(c => c.gy === 5), `a Large walker goes round through the two-cell gap: ${JSON.stringify(wide)}`);
// Goal mode: walk until in reach of a Medium quarry at (6,2) — a Large body stops with its edge beside it, not on top.
const toReach = findPath(room([2, 5, 6]), 1, 2, 6, 2, undefined, undefined, { size: 2, goal: (x, y) => gapFt({ gx: x, gy: y }, 'Large', { gx: 6, gy: 2 }, 'Medium') <= 5 });
const end = toReach?.at(-1);
check(!!end && gapFt(end, 'Large', { gx: 6, gy: 2 }, 'Medium') === 5, `stops in reach: ${JSON.stringify(end)}`);
console.log('size selfcheck OK');
