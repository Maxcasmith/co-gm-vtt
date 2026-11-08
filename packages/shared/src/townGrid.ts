// A town map's movement grid: the town's shapes (streets, buildings, water, walls, gates) turned into hexes, so tokens
// walk a town on a grid like a dungeon's — but hexes, so a walk across town runs straight instead of zig-zagging the
// way 8-way squares do. Pointy-top, the world map's own hex maths (worldMap.ts). Worked out from the saved town map
// whenever it's needed — nothing about it is stored, so towns saved before it existed still work. Server and client
// run the same code, so the client's drag preview agrees with the server's check.
//
// A cell is `{ gx, gy }` in offset coordinates (row gy, column gx, odd rows shifted half a hex east), so the grid is a
// plain `cells[gy][gx]` array (1 = walkable). `townPath` walks it.
import { hexNeighbours, hexToPixel, pixelToHex, type Hex } from "./worldMap.ts";
import { TOWN_LANE_HALF, TOWN_STREET_HALF, pointInPolygon, segmentDistance, type TownBuilding, type TownGate, type TownPoint } from "./townMap.ts";

/** A hex's size (centre to corner), in metres. Across its flats it's √3 × this ≈ 3.1 m, so a 5 m lane stays walkable. */
export const TOWN_HEX_M = 1.8;
/** Centre to centre of two neighbouring hexes — one step. */
export const TOWN_STEP_M = TOWN_HEX_M * Math.sqrt(3);
/** What one step counts as, in feet — on the clock and on the drag label. Three times the drawn ~10 ft: the layout packs a
 * town tighter than a real one (Max, 2026-11-07: three minutes across a town felt like a hamlet; 30 ft settled 2026-11-08), so a walk is counted
 * at real-town length without re-laying out every saved town. */
export const TOWN_STEP_FT = 30;
/** Walking pace, metres a second — a step's cost on the clock. */
export const TOWN_WALK_MPS = 1.4;
/** A wall's thickness either side of its line, in metres. */
const WALL_HALF = 1.5;
/** Open ground kept around the town's outermost shapes. */
const MARGIN_M = 15;

export type TownCell = { gx: number; gy: number };

/** Where something happens when a token steps onto it. `building` is the index into the town's `buildings`. */
export type TownZone =
  | { kind: "door"; building: number; gx: number; gy: number }
  | { kind: "gate"; toward: string; gx: number; gy: number };

export interface TownGrid {
  /** `cells[gy][gx]`: 1 walkable, 0 blocked. */
  cells: number[][];
  /** `buildings[gy][gx]`: the building whose footprint holds the cell, -1 for none — a drop on a house means its door. */
  buildings: number[][];
  /** The town-map point at the centre of cell 0,0. */
  minX: number;
  minY: number;
  zones: TownZone[];
}

/** Just what the grid is worked out from — a saved town map or a player's copy of one. */
export interface TownShapes {
  streets: TownPoint[][];
  lanes: TownPoint[][];
  buildings: TownBuilding[];
  water: TownPoint[][];
  walls?: TownPoint[][] | undefined;
  gates: TownGate[];
}

type Origin = Pick<TownGrid, "minX" | "minY">;
const toHex = (c: TownCell): Hex => ({ q: c.gx - Math.floor(c.gy / 2), r: c.gy });
const toCell = (h: Hex): TownCell => ({ gx: h.q + Math.floor(h.r / 2), gy: h.r });

export const townCellOf = (grid: Origin, p: TownPoint): TownCell => toCell(pixelToHex(p.x - grid.minX, p.y - grid.minY, TOWN_HEX_M));
export function townPointOf(grid: Origin, c: TownCell): TownPoint {
  const p = hexToPixel(toHex(c), TOWN_HEX_M);
  return { x: grid.minX + p.x, y: grid.minY + p.y };
}
/** The six cells around `c`. */
export const townNeighbours = (c: TownCell): TownCell[] => hexNeighbours(toHex(c)).map(toCell);
/** Steps between two cells, walls aside. */
export function townDistance(a: TownCell, b: TownCell): number {
  const x = toHex(a), y = toHex(b), dq = x.q - y.q, dr = x.r - y.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}
export const townZoneAt = (grid: TownGrid, gx: number, gy: number): TownZone | undefined =>
  grid.zones.find(z => z.gx === gx && z.gy === gy);
/** Game seconds a walk of `steps` cells takes. */
export const townWalkSecs = (steps: number) => Math.round((steps * TOWN_STEP_FT * 0.3048) / TOWN_WALK_MPS);

/** Where a drop on `c` sends a token: the door of the building it's on, else the cell itself. */
export function townDropTarget(grid: TownGrid, c: TownCell): TownCell {
  const b = grid.buildings[c.gy]?.[c.gx] ?? -1;
  const door = b >= 0 && grid.zones.find(z => z.kind === "door" && z.building === b);
  return door ? { gx: door.gx, gy: door.gy } : c;
}

/** The cells walked from `from` to `to`, `to` last and `from` left out — [] when they're the same cell, null when no
 * way leads there. Every shortest route is as long as any other; the one kept hugs the straight line between the two. */
export function townPath(grid: TownGrid, from: TownCell, to: TownCell): TownCell[] | null {
  const open = (c: TownCell) => grid.cells[c.gy]?.[c.gx] === 1;
  if (!open(to)) return null;
  if (from.gx === to.gx && from.gy === to.gy) return [];
  const key = (c: TownCell) => `${c.gx},${c.gy}`;
  const dist = new Map<string, number>([[key(from), 0]]);
  const queue = [from];
  let found = false;
  for (let i = 0; i < queue.length && !found; i++) {
    const d = dist.get(key(queue[i]!))!;
    for (const n of townNeighbours(queue[i]!)) {
      if (dist.has(key(n)) || !open(n)) continue;
      dist.set(key(n), d + 1);
      queue.push(n);
      if (n.gx === to.gx && n.gy === to.gy) { found = true; break; }
    }
  }
  if (!found) return null;
  // Walk back from the end, each step to the neighbour one nearer the start that lies closest to the straight line.
  const a = townPointOf(grid, from), b = townPointOf(grid, to);
  const off = (c: TownCell) => segmentDistance(townPointOf(grid, c), a, b);
  const path: TownCell[] = [];
  let at = to;
  for (let d = dist.get(key(to))!; d > 0; d--) {
    path.push(at);
    at = townNeighbours(at).filter(n => dist.get(key(n)) === d - 1).sort((x, y) => off(x) - off(y))[0]!;
  }
  return path.reverse();
}

/** A walk's corners only: drops every cell a straight line can skip over open ground, so a drawn walk glides instead of
 * stepping hex to hex. Points, `from` first. */
export function townWalkLine(grid: TownGrid, from: TownCell, path: TownCell[]): TownPoint[] {
  const clear = (p: TownPoint, q: TownPoint) => {
    const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / (TOWN_HEX_M / 2));
    for (let k = 1; k < n; k++) {
      const c = townCellOf(grid, { x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n });
      if (grid.cells[c.gy]?.[c.gx] !== 1) return false;
    }
    return true;
  };
  const pts = path.map(c => townPointOf(grid, c));
  const out = [townPointOf(grid, from)];
  for (let i = 0; i < pts.length; i++) {
    const next = pts[i + 1];
    if (next && clear(out[out.length - 1]!, next)) continue;
    out.push(pts[i]!);
  }
  return out;
}

/** The index of the building `p` lies in, -1 for none — a click or hover on a roof. */
export const townBuildingAt = (buildings: TownBuilding[], p: TownPoint): number => buildings.findIndex(b => inBuilding(p, b));

/** Whether `p` lies inside a rotated building. */
function inBuilding(p: TownPoint, b: TownBuilding): boolean {
  const dx = p.x - b.x, dy = p.y - b.y, c = Math.cos(b.a), s = Math.sin(b.a);
  return Math.abs(dx * c + dy * s) <= b.w / 2 && Math.abs(-dx * s + dy * c) <= b.h / 2;
}

export function townGrid(town: TownShapes): TownGrid {
  const roads: Array<{ line: TownPoint[]; half: number }> = [
    ...town.streets.map(line => ({ line, half: TOWN_STREET_HALF })),
    ...town.lanes.map(line => ({ line, half: TOWN_LANE_HALF })),
  ];
  // The grid covers the town's own shapes, not the water — a coast runs far past the town.
  const xs: number[] = [], ys: number[] = [];
  const add = (p: TownPoint, r = 0) => { xs.push(p.x - r, p.x + r); ys.push(p.y - r, p.y + r); };
  for (const { line } of roads) line.forEach(p => add(p));
  for (const b of town.buildings) add(b, Math.max(b.w, b.h));
  for (const run of town.walls ?? []) run.forEach(p => add(p));
  town.gates.forEach(p => add(p));
  if (!xs.length) add({ x: 0, y: 0 });
  const minX = Math.floor(Math.min(...xs) - MARGIN_M), minY = Math.floor(Math.min(...ys) - MARGIN_M);
  const width = Math.ceil((Math.max(...xs) + MARGIN_M - minX) / TOWN_STEP_M) + 1;
  const height = Math.ceil((Math.max(...ys) + MARGIN_M - minY) / (TOWN_HEX_M * 1.5)) + 1;
  const grid = { minX, minY };

  /** Every cell whose centre may lie within `r` of the box around `pts`, clipped to the grid. */
  const around = (pts: TownPoint[], r: number, visit: (gx: number, gy: number, p: TownPoint) => void) => {
    const x0 = Math.min(...pts.map(p => p.x)) - r, x1 = Math.max(...pts.map(p => p.x)) + r;
    const y0 = Math.min(...pts.map(p => p.y)) - r, y1 = Math.max(...pts.map(p => p.y)) + r;
    const gy0 = Math.max(0, Math.floor((y0 - minY) / (TOWN_HEX_M * 1.5))), gy1 = Math.min(height - 1, Math.ceil((y1 - minY) / (TOWN_HEX_M * 1.5)));
    const gx0 = Math.max(0, Math.floor((x0 - minX) / TOWN_STEP_M) - 1), gx1 = Math.min(width - 1, Math.ceil((x1 - minX) / TOWN_STEP_M));
    for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) visit(gx, gy, townPointOf(grid, { gx, gy }));
  };
  const mask = () => Array.from({ length: height }, () => new Uint8Array(width));

  const road = mask(), blocked = mask();
  const footprint = Array.from({ length: height }, () => new Array<number>(width).fill(-1));
  for (const { line, half } of roads) line.forEach((q, k) => {
    if (!k) return;
    const p = line[k - 1]!;
    around([p, q], half, (gx, gy, c) => { if (segmentDistance(c, p, q) <= half) road[gy]![gx] = 1; });
  });
  // Water and walls block, except where a street crosses them — a bridge, a gate.
  for (const poly of town.water) around(poly, 0, (gx, gy, c) => { if (pointInPolygon(c, poly)) blocked[gy]![gx] = 1; });
  for (const run of town.walls ?? []) run.forEach((q, k) => {
    if (!k) return;
    const p = run[k - 1]!;
    around([p, q], WALL_HALF, (gx, gy, c) => { if (segmentDistance(c, p, q) <= WALL_HALF) blocked[gy]![gx] = 1; });
  });
  const cells = Array.from({ length: height }, (_, gy) => Array.from({ length: width }, (_, gx) => (blocked[gy]![gx] && !road[gy]![gx] ? 0 : 1)));
  // Buildings block whatever lies under them.
  town.buildings.forEach((b, i) => around([b], Math.max(b.w, b.h) / 2, (gx, gy, c) => {
    if (inBuilding(c, b)) { footprint[gy]![gx] = i; cells[gy]![gx] = 0; }
  }));

  const zones: TownZone[] = [];
  const free = (c: TownCell) => cells[c.gy]?.[c.gx] === 1;
  // Each building's door: the cell of its footprint on open ground, nearest a road — or, too small to cover a cell
  // centre, the cell its centre falls in (which then counts as its footprint).
  town.buildings.forEach((b, i) => {
    let best: { gx: number; gy: number; score: number } | undefined;
    around([b], Math.max(b.w, b.h) / 2, (gx, gy) => {
      if (footprint[gy]![gx] !== i) return;
      const outside = townNeighbours({ gx, gy }).filter(free);
      if (!outside.length) return;
      const score = outside.some(n => road[n.gy]![n.gx]) ? 0 : 1;
      if (!best || score < best.score) best = { gx, gy, score };
    });
    const door = best ?? townCellOf(grid, b);
    if (door.gx < 0 || door.gy < 0 || door.gx >= width || door.gy >= height) return;
    cells[door.gy]![door.gx] = 1;
    footprint[door.gy]![door.gx] = i;
    zones.push({ kind: "door", building: i, gx: door.gx, gy: door.gy });
  });
  for (const g of town.gates) {
    const { gx, gy } = townCellOf(grid, g);
    if (gx < 0 || gy < 0 || gx >= width || gy >= height) continue;
    cells[gy]![gx] = 1;
    zones.push({ kind: "gate", toward: g.toward, gx, gy });
  }
  return { cells, buildings: footprint, minX, minY, zones };
}
