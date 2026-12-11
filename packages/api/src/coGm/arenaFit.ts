import { MAX_ARENA_SIDE, tileKey, type Dungeon } from 'shared';
import { GmRefusal } from './refusal.ts';

// Scenes that grow and shrink with what's drawn on them (docs/CO-GM.md, chunk 2b): no set size. A tile painted past an
// edge grows the scene to reach it; an erase that empties an edge trims it. Growing left or up (or trimming the left or
// top edge) moves the map's cell 0,0, so everything on it shifts by the same amount — `shifted` adds it up, and each
// screen showing the map moves its camera by the change, so nothing moves under anyone's eyes.

/** Every cell-bearing thing on the map moved `dx`, `dy` cells. */
function shift(d: Dungeon, dx: number, dy: number): void {
  if (!dx && !dy) return;
  for (const layer of d.layers ?? []) {
    layer.tiles = Object.fromEntries(Object.entries(layer.tiles).map(([key, tile]) => {
      const [gx, gy] = key.split(',').map(Number) as [number, number];
      return [tileKey(gx + dx, gy + dy), tile];
    }));
  }
  for (const e of d.entities) {
    e.x += dx; e.y += dy;
    if (e.transform) e.transform = { ...e.transform, x: e.transform.x + dx, y: e.transform.y + dy };
  }
  for (const r of d.rooms) { r.x += dx; r.y += dy; }
  for (const l of d.pointLights ?? []) { l.gx += dx; l.gy += dy; }
  for (const h of d.hazardCells ?? []) { h.gx += dx; h.gy += dy; }
  for (const p of Object.values(d.positions ?? {})) { p.gx += dx; p.gy += dy; }
  d.shifted = { x: (d.shifted?.x ?? 0) + dx, y: (d.shifted?.y ?? 0) + dy };
}

/**
 * Sizes the map to what's on it: its tiles, items, lights, hazards and whoever stands there. An empty map is 0×0. During
 * a fight on it the combat holds cells of its own, so the left and top edges stay put: growing that way is refused, and
 * those edges aren't trimmed.
 */
export function fitArena(d: Dungeon, fighting: boolean): void {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (x: number, y: number, w = 1, h = 1) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h); };
  for (const layer of d.layers ?? []) for (const key of Object.keys(layer.tiles)) take(...(key.split(',').map(Number) as [number, number]));
  for (const e of d.entities) take(e.x, e.y, e.width ?? 1, e.height ?? 1);
  for (const l of d.pointLights ?? []) take(l.gx, l.gy);
  for (const h of d.hazardCells ?? []) take(h.gx, h.gy);
  for (const p of Object.values(d.positions ?? {})) take(p.gx, p.gy);
  if (x0 === Infinity) x0 = y0 = x1 = y1 = 0;
  if (fighting) {
    if (x0 < 0 || y0 < 0) throw new GmRefusal("The scene can't grow left or up during a fight");
    x0 = 0; y0 = 0;
  }
  if (x1 - x0 > MAX_ARENA_SIDE || y1 - y0 > MAX_ARENA_SIDE) throw new GmRefusal(`A scene is at most ${MAX_ARENA_SIDE} cells a side`);
  shift(d, -x0, -y0);
  d.width = x1 - x0; d.height = y1 - y0;
  // A scene's one room is the whole of it.
  const whole = d.rooms.length === 1 ? d.rooms[0] : undefined;
  if (whole?.id === 'arena') Object.assign(whole, { x: 0, y: 0, width: d.width, height: d.height });
}
