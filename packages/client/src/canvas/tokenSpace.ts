import { SIZE_CELLS, gap3dFt, type CreatureSize } from 'shared';

/** Cells a side a token covers — 1 for a hero or a Medium creature, 2 for a Large one (shared SIZE_CELLS). */
export function sizeCells(size: CreatureSize | undefined): number {
  return SIZE_CELLS[size ?? 'Medium'];
}

/** The pixel centre of a token's whole square, from its top-left cell (pan not included). */
export function tokenCentre(pos: { gx: number; gy: number }, size: CreatureSize | undefined, cellSz: number): { x: number; y: number } {
  const half = sizeCells(size) / 2;
  return { x: (pos.gx + half) * cellSz, y: (pos.gy + half) * cellSz };
}

/** Cells from a hero to a creature, nearest cell to nearest cell — range for a big target counts to its edge — and height
 * (a flyer: shared gap3dFt, the same the server checks). */
export function cellsTo(from: { gx: number; gy: number }, to: { gx: number; gy: number }, size: CreatureSize | undefined, fromElevFt = 0, toElevFt = 0): number {
  return gap3dFt(from, 'Medium', fromElevFt, to, size, toElevFt) / 5;
}
