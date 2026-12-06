// Turns a GM arena's layers and free transforms (types/arena.ts) into what the rules read: `cells` (1 floor, 0 wall)
// and each transformed item's grid footprint (x, y, width, height). Run after every edit.
import { tileKey, type ArenaLayer, type ArenaTile, type PropTransform } from './types/arena.ts';
import type { Dungeon } from './types/dungeon.ts';

/** The tile drawn and read at a cell: the top layer's. */
export function topTile(layers: readonly ArenaLayer[], gx: number, gy: number): ArenaTile | undefined {
  const key = tileKey(gx, gy);
  for (let i = layers.length - 1; i >= 0; i--) {
    const tile = layers[i]!.tiles[key];
    if (tile) return tile;
  }
  return undefined;
}

/** Sample points per cell side: an 8x8 grid of sub-cell centres, so a box edge on a half-cell line counts exactly half. */
const SAMPLES = 8;

/** Every cell the turned box covers at least halfway; a box too small to cover half of any takes the cell its centre
 * is in. */
export function coveredCells(t: PropTransform): { gx: number; gy: number }[] {
  const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
  const rad = (t.rot * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  // A point is inside when, turned back by rot about the centre, it falls in the unturned box.
  const inside = (px: number, py: number) => {
    const dx = px - cx, dy = py - cy;
    const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
    return Math.abs(lx) <= t.w / 2 && Math.abs(ly) <= t.h / 2;
  };
  const reach = Math.hypot(t.w, t.h) / 2;
  const out: { gx: number; gy: number }[] = [];
  for (let gy = Math.floor(cy - reach); gy <= Math.ceil(cy + reach); gy++) {
    for (let gx = Math.floor(cx - reach); gx <= Math.ceil(cx + reach); gx++) {
      let hits = 0;
      for (let sy = 0; sy < SAMPLES; sy++) for (let sx = 0; sx < SAMPLES; sx++) {
        if (inside(gx + (sx + 0.5) / SAMPLES, gy + (sy + 0.5) / SAMPLES)) hits++;
      }
      if (hits * 2 >= SAMPLES * SAMPLES) out.push({ gx, gy });
    }
  }
  return out.length ? out : [{ gx: Math.floor(cx), gy: Math.floor(cy) }];
}

/** The grid rectangle round the cells the box takes — the footprint every rule reads.
 * shortcut: a box turned off the quarter-turns gets the rectangle round its cells, a little more than it covers; give
 * entities a cell list if a diagonal wall of props ever blocks where it shouldn't. */
export function footprintOf(t: PropTransform): { x: number; y: number; width: number; height: number } {
  const cells = coveredCells(t);
  const xs = cells.map(c => c.gx), ys = cells.map(c => c.gy);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x + 1, height: Math.max(...ys) - y + 1 };
}

/** Writes the arena's cells, its one room (when it has none) and each transformed item's footprint. Returns `d`. */
export function compileArena(d: Dungeon): Dungeon {
  const layers = d.layers ?? [];
  d.cells = Array.from({ length: d.height }, (_, gy) => Array.from({ length: d.width }, (_, gx) => (topTile(layers, gx, gy) ? 1 : 0)));
  if (!d.rooms.length) d.rooms = [{ id: 'arena', name: d.name, x: 0, y: 0, width: d.width, height: d.height }];
  for (const e of d.entities) if (e.transform) Object.assign(e, footprintOf(e.transform));
  return d;
}
