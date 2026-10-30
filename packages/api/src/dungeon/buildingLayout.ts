import { randomUUID } from 'crypto';
import type { DungeonEntity, DungeonRoom } from 'shared';
import type { DoorState, DungeonManifest, ManifestRoom } from './manifest.ts';
import {
  SIZE_RANGE,
  carveCorridor,
  randInt,
  repairConnectivity,
  separateAdjacentRooms,
  fixDiagonalPinches,
  type GeneratorResult,
  type DoorRect,
} from './generator.ts';

const DEFAULT_WIDTH = 50;
const DEFAULT_HEIGHT = 50;
const MARGIN = 1; // keep a border wall around the whole building
const MIN_OVERLAP = 2; // shared wall must be at least this long to fit a door
const FLOOR_GAP = 4; // solid-wall buffer between two floors' blocks on the combined canvas
const MAX_HALL = 14; // a hallway's longest run, however many rooms it joins — past it the plan is a spine with rooms hung off it

interface Rect { x: number; y: number; w: number; h: number }
interface Cell { x: number; y: number }

// Undirected adjacency, name -> set of names. The LLM often lists an edge from only one side.
function buildGraph(rooms: ManifestRoom[]): Map<string, Set<string>> {
  const byName = new Map(rooms.map(r => [r.name, r]));
  const graph = new Map(rooms.map(r => [r.name, new Set<string>()]));
  for (const room of rooms) {
    for (const other of room.connectsTo ?? []) {
      if (other === room.name || !byName.has(other)) continue; // dangling name — drop it
      graph.get(room.name)!.add(other);
      graph.get(other)!.add(room.name);
    }
  }
  return graph;
}

// Destination rooms are boxy; hallways are strips whose length grows with how much hangs off them, up to MAX_HALL.
function footprint(room: ManifestRoom, degree: number, horizontal: boolean): { w: number; h: number } {
  if (room.isStairwell) return { w: 2, h: 2 }; // a flight of stairs is a fixed 2x2, whatever "size" claims
  if (!room.isHallway) {
    const [lo, hi] = SIZE_RANGE[room.size];
    return { w: randInt(lo, hi), h: randInt(lo, hi) };
  }
  const thickness = randInt(2, 3);
  const length = Math.max(6, Math.min(MAX_HALL, degree * 4));
  return horizontal ? { w: length, h: thickness } : { w: thickness, h: length };
}

// Room shapes: the box with notches cut back to wall, each drawn one way here relative to the room's corner; shapeCuts'
// eight flips and turns give every orientation. DungeonRoom stays the bounding box and keeps the cuts as `notches` —
// another room may sit in one, so "is this cell in that room" is always shared rooms.ts's inRoom.
export const ROOM_SHAPES = {
  // a quadrant gone from the top-right
  L: (w: number, h: number): Rect[] => [{ x: w - Math.floor(w / 2), y: 0, w: Math.floor(w / 2), h: Math.floor(h / 2) }],
  // a bar across the top, a stem down the middle
  T: (w: number, h: number): Rect[] => {
    const side = Math.floor((w - Math.max(2, Math.ceil(w / 3))) / 2), bar = Math.floor(h / 2);
    return [{ x: 0, y: bar, w: side, h: h - bar }, { x: w - side, y: bar, w: side, h: h - bar }];
  },
  // the top band runs left, the bottom band right, overlapping in the middle third
  Z: (w: number, h: number): Rect[] => {
    const side = Math.floor(w / 3), top = Math.floor(h / 2);
    return [{ x: w - side, y: 0, w: side, h: top }, { x: 0, y: top, w: side, h: h - top }];
  },
  // a bite from the middle of the right side, both arms left standing
  C: (w: number, h: number): Rect[] => {
    const arm = Math.max(2, Math.floor(h / 3)), depth = Math.floor((w - 1) / 2);
    return [{ x: w - depth, y: arm, w: depth, h: h - 2 * arm }];
  },
  // a full bowl over a narrow stem
  P: (w: number, h: number): Rect[] => {
    const stem = Math.max(2, Math.floor(w / 3)), bowl = Math.floor(h / 2) + 1;
    return [{ x: stem, y: bowl, w: w - stem, h: h - bowl }];
  },
  // a corner gone from every side
  '+': (w: number, h: number): Rect[] => {
    const cw = Math.floor(w / 3), ch = Math.floor(h / 3);
    return [{ x: 0, y: 0, w: cw, h: ch }, { x: w - cw, y: 0, w: cw, h: ch }, { x: 0, y: h - ch, w: cw, h: ch }, { x: w - cw, y: h - ch, w: cw, h: ch }];
  },
};
export type RoomShape = keyof typeof ROOM_SHAPES;

/** `turn` 0-7: bit 1 flips left-right, bit 2 top-bottom, bit 4 swaps the axes (a horizontal shape stood upright). */
export function shapeCuts(shape: RoomShape, w: number, h: number, turn: number): Rect[] {
  const base = turn & 4 ? ROOM_SHAPES[shape](h, w).map(c => ({ x: c.y, y: c.x, w: c.h, h: c.w })) : ROOM_SHAPES[shape](w, h);
  return base.map(c => ({ ...c, x: turn & 1 ? w - c.x - c.w : c.x, y: turn & 2 ? h - c.y - c.h : c.y }));
}

const SHAPED_SHARE = 0.6; // of the rooms big enough to take a shape
const MIN_SHAPED = 5; // a notch out of anything narrower leaves a 2-cell sliver

/** A room's outline: one of ROOM_SHAPES, or 'rect' left whole. */
export type RoomOutline = RoomShape | 'rect';

interface Outline { shape: RoomOutline; w: number; h: number; notches: Rect[]; floor: Cell[] }

/**
 * A shape cut from a w×h box, or null where it doesn't hold: every notch at least 2×2 (a pocket another room can sit in,
 * never a 1-cell sliver), the floor one piece, never a run of floor 1 cell wide, and the centre still floor —
 * corridors, repair and the entrance's flood fill all start there.
 */
export function outlineOf(shape: RoomOutline, w: number, h: number, turn = 0): Outline | null {
  const notches = shape === 'rect' ? [] : shapeCuts(shape, w, h, turn);
  if (notches.some(n => n.w < 2 || n.h < 2)) return null;
  const solid = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => !notches.some(n => x >= n.x && x < n.x + n.w && y >= n.y && y < n.y + n.h)));
  const floor: Cell[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid[y]![x]) floor.push({ x, y });
  if (!solid[Math.floor(h / 2)]![Math.floor(w / 2)]) return null;
  const at = (x: number, y: number) => !!solid[y]?.[x];
  if (notches.length && floor.some(c => (!at(c.x - 1, c.y) && !at(c.x + 1, c.y)) || (!at(c.x, c.y - 1) && !at(c.x, c.y + 1)))) return null;
  const seen = new Set([`${floor[0]!.x},${floor[0]!.y}`]);
  for (const k of seen) {
    const [x, y] = k.split(',').map(Number) as [number, number];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (at(x + dx, y + dy)) seen.add(`${x + dx},${y + dy}`);
  }
  return seen.size === floor.length ? { shape, w, h, notches, floor } : null;
}

/** Width of a 'none' connection — an open way through, not a door. */
const OPEN_WAY_CELLS = 4;

const center = (r: Rect) => ({ x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) });
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** A wall cell with one room's floor on one side and another's on the other: where a door between them can go. */
interface Seam { vertical: boolean; line: number; at: number }

// The longest straight run of seams — a door needs MIN_OVERLAP of them in a row.
function longestRun(seams: Seam[]): { vertical: boolean; line: number; from: number; len: number } | null {
  const sorted = [...seams].sort((a, b) => Number(a.vertical) - Number(b.vertical) || a.line - b.line || a.at - b.at);
  let best: { vertical: boolean; line: number; from: number; len: number } | null = null;
  let run: { vertical: boolean; line: number; from: number; len: number } | null = null;
  for (const s of sorted) {
    if (run && run.vertical === s.vertical && run.line === s.line && run.from + run.len === s.at) run.len++;
    else run = { vertical: s.vertical, line: s.line, from: s.at, len: 1 };
    if (!best || run.len > best.len) best = { ...run };
  }
  return best;
}

// A room-pair's door state/key, if either side of the edge declared one via ManifestRoom.doors
// (see manifest.ts's per-room "doors" schema, validated against real loot names there already —
// this just carries the already-validated name through, unresolved to a real id until placement).
// Only one side typically declares an edge, but if both do and disagree, the more restrictive
// state wins — a lock should never be silently loosened by the other room's laxer entry.
const RESTRICTIVENESS: Record<DoorState, number> = { none: -1, open: 0, closed: 1, locked: 2 };

function lockFor(roomA: ManifestRoom, roomB: ManifestRoom): { doorState: DoorState; keyName?: string; lockpickDC?: number; label?: string; barred?: boolean } | null {
  const fromA = roomA.doors?.find(d => d.toRoom === roomB.name);
  const fromB = roomB.doors?.find(d => d.toRoom === roomA.name);
  const candidates = [fromA, fromB].filter((d): d is NonNullable<typeof d> => !!d);
  if (!candidates.length) return null;
  const winner = candidates.reduce((best, cur) =>
    RESTRICTIVENESS[cur.state ?? 'closed'] > RESTRICTIVENESS[best.state ?? 'closed'] ? cur : best);
  const label = winner.label ?? candidates.find(d => d.label)?.label;
  return {
    doorState: winner.state ?? 'closed',
    ...(winner.keyName ? { keyName: winner.keyName } : {}),
    ...(winner.lockpickDC ? { lockpickDC: winner.lockpickDC } : {}),
    // What the door is comes from whichever side said.
    ...(label ? { label } : {}),
    ...(candidates.some(d => d.barred) ? { barred: true } : {}),
  };
}

/** The most rooms any one room opens onto: past it the place reads as a hub with spokes (floorPlanStage.ts hubGaps). */
export const MAX_LINKS = 5;
const LOOP_WALL = 4; // shared wall a loop's door needs: a long wall two rooms plainly share, not a corner's brush
const LOOP_DISTANCE = 3; // rooms already this close by the plan need no second way between them

/**
 * Which rooms a loop may join, by region: rooms in one region reach each other without passing a locked or barred door
 * or the puzzle's seal, over every floor (stair pairs included), so a door between two of them opens no way round any
 * of those. The entrance phase is in none (the way in stays one), nor is a stairwell or the room behind the seal.
 */
export function loopRegions(manifest: DungeonManifest): Map<string, number> {
  const rooms = manifest.rooms;
  const byName = new Map(rooms.map(r => [r.name, r]));
  const sealed = manifest.puzzle?.seal?.beyond;
  const out = (r: ManifestRoom) => r.phase === 'entrance' || r.role === 'entrance' || r.name === sealed;
  const graph = buildGraph(rooms);
  for (const r of rooms) if (r.stairsTo && graph.has(r.stairsTo)) { graph.get(r.name)!.add(r.stairsTo); graph.get(r.stairsTo)!.add(r.name); }
  const region = new Map<string, number>();
  for (const start of rooms) {
    if (region.has(start.name) || out(start)) continue;
    const id = region.size;
    const queue = [start.name];
    region.set(start.name, id);
    for (const name of queue) for (const n of graph.get(name)!) {
      const lock = lockFor(byName.get(name)!, byName.get(n)!);
      if (region.has(n) || out(byName.get(n)!) || lock?.doorState === 'locked' || lock?.barred) continue;
      region.set(n, id);
      queue.push(n);
    }
  }
  for (const r of rooms) if (r.isStairwell) region.delete(r.name);
  return region;
}

/**
 * Floor-plan layout for ONE floor of a man-made structure. Each room's outline is chosen before it is placed, and it is
 * placed against the room that discovered it (breadth-first from the entrance) wherever the plan reads best: tucked into
 * a shaped room's notch, against more than one room it opens onto (the loops), turning rather than running on in a line,
 * and keeping the whole plan compact (Max, 2026-10-30: interlocking rooms, never a hub with spokes or a row of boxes).
 * Multi-floor stitching is generateBuildingLayout's job, below.
 */
function layoutOneFloor(manifestRooms: ManifestRoom[], opts?: { width?: number; height?: number }, regions = new Map<string, number>()): GeneratorResult {
  const width = opts?.width ?? DEFAULT_WIDTH;
  const height = opts?.height ?? DEFAULT_HEIGHT;
  const cells: number[][] = Array.from({ length: height }, () => new Array<number>(width).fill(0));

  if (!manifestRooms.length) return { cells, rooms: [] };

  const graph = buildGraph(manifestRooms);
  const indexOf = new Map(manifestRooms.map((r, i) => [r.name, i]));
  const rects: (Rect | undefined)[] = new Array(manifestRooms.length);
  const outlines: (Outline | undefined)[] = new Array(manifestRooms.length);
  const heading: (string | undefined)[] = new Array(manifestRooms.length); // which way each room went from its parent
  const corridorTo: number[][] = []; // [child, parent] pairs that couldn't share a wall
  // Whose floor each cell is, and how many placed floor cells sit on or around it — a new room's floor must have none,
  // so one wall cell always stands between two rooms.
  const owner: number[][] = Array.from({ length: height }, () => new Array<number>(width).fill(-1));
  const crowd: number[][] = Array.from({ length: height }, () => new Array<number>(width).fill(0));
  const bounds = { x0: width, y0: height, x1: 0, y1: 0 };
  const passage = (j: number) => !!(manifestRooms[j]!.isHallway || manifestRooms[j]!.isStairwell);
  const neighbours = (i: number) => [...graph.get(manifestRooms[i]!.name)!].map(n => indexOf.get(n)!);

  const occupy = (i: number, r: Rect, o: Outline) => {
    rects[i] = r; outlines[i] = o;
    for (const c of o.floor) {
      const x = r.x + c.x, y = r.y + c.y;
      owner[y]![x] = i;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (crowd[y + dy]?.[x + dx] !== undefined) crowd[y + dy]![x + dx]!++;
    }
    bounds.x0 = Math.min(bounds.x0, r.x); bounds.y0 = Math.min(bounds.y0, r.y);
    bounds.x1 = Math.max(bounds.x1, r.x + r.w); bounds.y1 = Math.max(bounds.y1, r.y + r.h);
  };
  const fits = (x: number, y: number, o: Outline) => x >= MARGIN && y >= MARGIN && x + o.w <= width - MARGIN && y + o.h <= height - MARGIN
    && o.floor.every(c => crowd[y + c.y]![x + c.x] === 0);
  // The seams an outline at x,y would share with each placed room, by room.
  const seamsAt = (x: number, y: number, o: Outline) => {
    const by = new Map<number, Seam[]>();
    for (const c of o.floor) {
      for (const [dx, dy] of DIRS) {
        const j = owner[y + c.y + 2 * dy]?.[x + c.x + 2 * dx];
        if (j === undefined || j < 0) continue;
        const wx = x + c.x + dx, wy = y + c.y + dy;
        (by.get(j) ?? by.set(j, []).get(j)!).push(dx ? { vertical: true, line: wx, at: wy } : { vertical: false, line: wy, at: wx });
      }
    }
    return by;
  };

  // The outlines a room may take: passages and narrow rooms stay plain; any other takes a shape SHAPED_SHARE of the time,
  // and always when a placed room it opens onto is plain and its own size. Never a shape a placed room it opens onto has
  // (Max, 2026-10-30: no two Ls, Ts or Zs side by side; two plain rooms only meet at different sizes).
  // ponytail: a room too narrow for any shape (under MIN_SHAPED) can still sit beside a plain twin; widen its footprint if that shows in play.
  const outlinesFor = (i: number, size: { w: number; h: number }): Outline[] => {
    const plain = outlineOf('rect', size.w, size.h)!;
    if (passage(i) || Math.min(size.w, size.h) < MIN_SHAPED) return [plain];
    const near = neighbours(i).filter(j => outlines[j] && !passage(j));
    const twin = near.some(j => outlines[j]!.shape === 'rect' && manifestRooms[j]!.size === manifestRooms[i]!.size);
    if (!twin && Math.random() >= SHAPED_SHARE) return [plain];
    const taken = new Set(near.map(j => outlines[j]!.shape));
    const shaped = (Object.keys(ROOM_SHAPES) as RoomShape[]).filter(s => !taken.has(s))
      .flatMap(s => [0, 1, 2, 3, 4, 5, 6, 7].map(turn => outlineOf(s, size.w, size.h, turn)))
      .filter((o): o is Outline => !!o);
    return shaped.length ? shaped : [plain];
  };

  // Every spot against the parent's floor — its notches' inner walls included — where the room fits with a door's worth
  // of shared wall, scored: more wall shared with rooms already there (a notch holds it on two or three sides), another
  // room it opens onto touched too (a second door, a loop), a turn away from the way the parent came, and the plan kept
  // compact. A little chance on top, so no two plans of one manifest come out alike.
  const bestSpot = (i: number, parentIndex: number, options: Outline[]): { rect: Rect; o: Outline } | null => {
    const parent = rects[parentIndex]!;
    const near = new Set(neighbours(i).filter(j => rects[j]));
    const area = (bounds.x1 - bounds.x0) * (bounds.y1 - bounds.y0);
    let best: { rect: Rect; o: Outline; score: number } | null = null;
    for (const o of options) {
      for (let y = parent.y - o.h - 1; y <= parent.y + parent.h + 1; y++) {
        for (let x = parent.x - o.w - 1; x <= parent.x + parent.w + 1; x++) {
          if (!fits(x, y, o)) continue;
          const seams = seamsAt(x, y, o);
          const door = longestRun(seams.get(parentIndex) ?? [])?.len ?? 0;
          if (door < MIN_OVERLAP) continue;
          let touch = 0, loops = 0;
          for (const [j, ss] of seams) { touch += ss.length; if (j !== parentIndex && near.has(j) && (longestRun(ss)?.len ?? 0) >= MIN_OVERLAP) loops++; }
          const c = center({ x, y, w: o.w, h: o.h }), pc = center(parent);
          const way = Math.abs(c.x - pc.x) >= Math.abs(c.y - pc.y) ? (c.x > pc.x ? 'E' : 'W') : (c.y > pc.y ? 'S' : 'N');
          const grown = (Math.max(bounds.x1, x + o.w) - Math.min(bounds.x0, x)) * (Math.max(bounds.y1, y + o.h) - Math.min(bounds.y0, y)) - area;
          const score = Math.min(door, 6) + touch * 0.6 + loops * 8 - (way === heading[parentIndex] ? 10 : 0) - grown * 0.03 + Math.random() * 4;
          if (!best || score > best.score) best = { rect: { x, y, w: o.w, h: o.h }, o, score };
        }
      }
    }
    if (best) { const c = center(best.rect), pc = center(parent); heading[i] = Math.abs(c.x - pc.x) >= Math.abs(c.y - pc.y) ? (c.x > pc.x ? 'E' : 'W') : (c.y > pc.y ? 'S' : 'N'); }
    return best;
  };

  // Last resort for a room its parent has no wall left for (or that the manifest never connected to anything): the
  // nearest free spot, plain, wired up with a corridor afterwards.
  const anywhere = (o: Outline, near: Rect): Rect | null => {
    const n = center(near);
    let best: Rect | null = null, bestDist = Infinity;
    for (let y = MARGIN; y + o.h <= height - MARGIN; y++) for (let x = MARGIN; x + o.w <= width - MARGIN; x++) {
      const dist = Math.abs(x + o.w / 2 - n.x) + Math.abs(y + o.h / 2 - n.y);
      if (dist < bestDist && fits(x, y, o)) { best = { x, y, w: o.w, h: o.h }; bestDist = dist; }
    }
    return best;
  };

  const sizeFor = (i: number, horizontal: boolean) => footprint(manifestRooms[i]!, graph.get(manifestRooms[i]!.name)!.size, horizontal);

  // A room its parent has no wall left for tries a smaller footprint, then against another placed room it opens onto —
  // only after all that is it hung off a corridor, which cuts straight through whatever lies between.
  const place = (i: number, parentIndex: number): void => {
    const parent = rects[parentIndex]!;
    const room = manifestRooms[i]!;
    // A hallway hanging off a wide parent wants to run the other way, so rooms line both its faces.
    const size = sizeFor(i, parent.w <= parent.h);
    const lo = room.isStairwell ? 2 : SIZE_RANGE[room.size][0];
    const sizes = room.isHallway
      ? [size, { w: size.h, h: size.w }, size.w > size.h ? { w: 6, h: size.h } : { w: size.w, h: 6 }]
      : [size, { w: lo, h: lo }];
    const anchors = [parentIndex, ...neighbours(i).filter(j => j !== parentIndex && rects[j])];
    for (const anchor of anchors) for (const s of sizes) {
      const options = outlinesFor(i, s);
      const spot = bestSpot(i, anchor, options) ?? (options[0]!.shape !== 'rect' ? bestSpot(i, anchor, [outlineOf('rect', s.w, s.h)!]) : null);
      if (spot) { occupy(i, spot.rect, spot.o); return; }
    }
    for (const o of [outlineOf('rect', size.w, size.h)!, outlineOf('rect', 3, 3)!]) {
      const loose = anywhere(o, parent);
      if (!loose) continue;
      occupy(i, loose, o);
      corridorTo.push([i, parentIndex]);
      return;
    }
    console.warn(`[dungeon] building layout had no room left for "${manifestRooms[i]!.name}"`);
  };

  // Only the ground floor tends to have an entrance; an upper floor's anchor is its stairwell.
  const startIndex = Math.max(0, [
    manifestRooms.findIndex(r => r.role === 'entrance'),
    manifestRooms.findIndex(r => r.isStairwell),
  ].find(i => i >= 0) ?? 0);
  // Entrance anchors the plan at the middle of the canvas so the building can grow any direction.
  const first = sizeFor(startIndex, true);
  const firstOutline = outlinesFor(startIndex, first).sort(() => Math.random() - 0.5)[0]!;
  occupy(startIndex, { x: Math.floor((width - first.w) / 2), y: Math.floor((height - first.h) / 2), ...first }, firstOutline);

  // BFS from the entrance; then repeat for anything the graph never reached (a room the LLM left
  // with no connectsTo at all still gets a home, hung off the entrance).
  const queue: number[] = [startIndex];
  for (let seed = 0; seed < manifestRooms.length; seed++) {
    if (!queue.length) {
      if (rects[seed]) continue;
      place(seed, startIndex);
      if (!rects[seed]) continue;
      if (!corridorTo.some(([c]) => c === seed)) corridorTo.push([seed, startIndex]);
      queue.push(seed);
    }
    while (queue.length) {
      const current = queue.shift()!;
      for (const n of neighbours(current)) {
        if (rects[n]) continue;
        place(n, current);
        if (rects[n]) queue.push(n);
      }
    }
  }

  // The wall between every two rooms that ended up side by side, by pair.
  const seams = new Map<string, Seam[]>();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (owner[y]![x]! >= 0) continue;
    for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
      const a = owner[y - dy]?.[x - dx], b = owner[y + dy]?.[x + dx];
      if (a === undefined || b === undefined || a < 0 || b < 0 || a === b) continue;
      const k = [a, b].sort((p, q) => p - q).join('|');
      (seams.get(k) ?? seams.set(k, []).get(k)!).push(dx ? { vertical: true, line: x, at: y } : { vertical: false, line: y, at: x });
    }
  }
  // Loops the plan never drew: two rooms of one region (loopRegions) that ended up sharing a long wall, and that the plan
  // keeps LOOP_DISTANCE or more rooms apart, and whose outlines differ, open onto each other — longest way round first, about one per five rooms
  // (Max, 2026-10-30: a plan the model wrote as one room after another still gets ways around).
  const apart = (a: number, b: number) => {
    const seen = new Map([[a, 0]]);
    for (const [i] of seen) { const d = seen.get(i)!; if (i === b) return d; for (const n of neighbours(i)) if (!seen.has(n)) seen.set(n, d + 1); }
    return Infinity;
  };
  const loops = [...seams].flatMap(([k, ss]) => {
    const [a, b] = k.split('|').map(Number) as [number, number];
    const ra = regions.get(manifestRooms[a]!.name), rb = regions.get(manifestRooms[b]!.name);
    if (ra === undefined || ra !== rb || graph.get(manifestRooms[a]!.name)!.has(manifestRooms[b]!.name)) return [];
    if ((longestRun(ss)?.len ?? 0) < LOOP_WALL) return [];
    if ([a, b].some(i => graph.get(manifestRooms[i]!.name)!.size >= MAX_LINKS)) return [];
    // Rooms that open onto each other never share an outline (outlinesFor), loops included.
    const [oa, ob] = [outlines[a]!.shape, outlines[b]!.shape];
    if (oa === ob && (oa !== 'rect' || manifestRooms[a]!.size === manifestRooms[b]!.size)) return [];
    return [{ a, b }];
  }).map(l => ({ ...l, d: apart(l.a, l.b) })).filter(l => l.d >= LOOP_DISTANCE).sort((x, y) => y.d - x.d);
  let added = 0;
  for (const { a, b } of loops) {
    if (added >= Math.ceil(manifestRooms.length / 5)) break;
    if (apart(a, b) < LOOP_DISTANCE || [a, b].some(i => graph.get(manifestRooms[i]!.name)!.size >= MAX_LINKS)) continue; // an earlier loop got there first
    graph.get(manifestRooms[a]!.name)!.add(manifestRooms[b]!.name);
    graph.get(manifestRooms[b]!.name)!.add(manifestRooms[a]!.name);
    added++;
  }

  const rooms: DungeonRoom[] = [];
  manifestRooms.forEach((manifestRoom, i) => {
    const rect = rects[i], outline = outlines[i];
    if (!rect || !outline) return;
    for (const c of outline.floor) cells[rect.y + c.y]![rect.x + c.x] = 1;
    const connections = [...graph.get(manifestRoom.name)!];
    rooms.push({
      id: randomUUID(),
      name: manifestRoom.name,
      x: rect.x,
      y: rect.y,
      width: rect.w,
      height: rect.h,
      ...(outline.shape !== 'rect' ? { shape: outline.shape, notches: outline.notches } : {}),
      ...(manifestRoom.role ? { role: manifestRoom.role } : {}),
      ...(manifestRoom.phase ? { phase: manifestRoom.phase } : {}),
      ...(manifestRoom.material ? { material: manifestRoom.material } : {}),
      ...(manifestRoom.exposure && manifestRoom.exposure !== 'enclosed' ? { exposure: manifestRoom.exposure } : {}),
      ...(manifestRoom.environmentVfx?.length ? { environmentVfx: manifestRoom.environmentVfx } : {}),
      ...(manifestRoom.isHallway ? { isHallway: true } : {}),
      ...(manifestRoom.floor ? { floor: manifestRoom.floor } : {}),
      ...(manifestRoom.isStairwell ? { isStairwell: true } : {}),
      ...(connections.length ? { connectsTo: connections } : {}),
      ...(manifestRoom.description && manifestRoom.role !== 'entrance' ? { description: manifestRoom.description } : {}),
      ...(manifestRoom.spotlight?.length ? { spotlight: manifestRoom.spotlight } : {}),
      ...(manifestRoom.dressing?.length ? { dressing: manifestRoom.dressing } : {}),
      ...(manifestRoom.hiddenDressing?.length ? { hiddenDressing: manifestRoom.hiddenDressing.map(d => ({ ...d, discovered: false })) } : {}),
    });
  });

  // Every graph edge whose rooms ended up wall-to-wall becomes a door — including edges the BFS tree didn't use and the
  // loops above — punched through the longest straight run of wall between their floors. Rooms that touch without an
  // edge stay walled off.
  const doors: DoorRect[] = [];
  const carvedPairs = new Set<string>();
  for (const [name, near] of graph) {
    const a = indexOf.get(name)!;
    for (const neighborName of near) {
      const b = indexOf.get(neighborName)!;
      const pairKey = [a, b].sort((p, q) => p - q).join('|');
      if (carvedPairs.has(pairKey)) continue;
      carvedPairs.add(pairKey);
      const run = longestRun(seams.get(pairKey) ?? []);
      if (!run || run.len < MIN_OVERLAP) continue;
      const lock = lockFor(manifestRooms[a]!, manifestRooms[b]!);
      // 'none' is an open way through with no Door entity — carved wider, since nothing has to
      // swing in it and a street meeting a parking lot through a door-width gap reads as a wall.
      const len = Math.min(lock?.doorState === 'none' ? OPEN_WAY_CELLS : 2, run.len);
      const s0 = run.from + Math.floor((run.len - len) / 2);
      for (let s = s0; s < s0 + len; s++) {
        if (run.vertical) cells[s]![run.line] = 1;
        else cells[run.line]![s] = 1;
      }
      if (lock?.doorState === 'none') continue;
      const door = run.vertical ? { x: run.line, y: s0, width: 1, height: len } : { x: s0, y: run.line, width: len, height: 1 };
      doors.push(lock ? { ...door, ...lock, doorState: lock.doorState } : door);
    }
  }

  for (const [child, parent] of corridorTo) {
    const from = center(rects[child!]!), to = center(rects[parent!]!);
    carveCorridor(cells, from.x, from.y, to.x, to.y);
  }

  const entranceRoom = rooms.find(r => r.role === 'entrance') ?? rooms[0];
  if (entranceRoom) {
    repairConnectivity(cells, rooms, entranceRoom, width, height);
    // Rooms that open onto each other are MEANT to touch — only pry apart accidental neighbours.
    const connected = (a: DungeonRoom, b: DungeonRoom) => !!graph.get(a.name)?.has(b.name);
    separateAdjacentRooms(cells, rooms, entranceRoom, width, height, connected);
  }
  fixDiagonalPinches(cells, width, height);

  return { cells, rooms, doors };
}

/**
 * Floor-plan layout for man-made structures. Each distinct ManifestRoom.floor gets its own complete
 * layout pass (repair/separate/pinch-fix all run per floor, never on the combined grid — running them
 * after stitching would carve a corridor straight through the wall buffer and undo the isolation),
 * then the blocks are laid out left-to-right in one horizontal strip separated by FLOOR_GAP cells of
 * solid wall. Floors connect only through the paired 'stairs' entities returned alongside.
 *
 * A single-floor manifest — i.e. every manifest that predates floors — takes the fast path and comes
 * back from layoutOneFloor completely untouched.
 */
export function generateBuildingLayout(manifest: DungeonManifest, opts?: { width?: number; height?: number }): GeneratorResult {
  const byFloor = new Map<number, ManifestRoom[]>();
  for (const room of manifest.rooms) {
    const floor = room.floor ?? 0;
    const bucket = byFloor.get(floor);
    if (bucket) bucket.push(room);
    else byFloor.set(floor, [room]);
  }

  const regions = loopRegions(manifest);
  if (byFloor.size <= 1) return layoutOneFloor(manifest.rooms, opts, regions);

  const blocks = [...byFloor.entries()].sort((a, b) => a[0] - b[0]).map(([, rooms]) => layoutOneFloor(rooms, opts, regions));

  // Top-aligned strip: shorter floors just leave wall cells below them.
  const height = Math.max(...blocks.map(b => b.cells.length));
  const width = blocks.reduce((sum, b) => sum + (b.cells[0]?.length ?? 0), 0) + FLOOR_GAP * (blocks.length - 1);
  const cells: number[][] = Array.from({ length: height }, () => new Array<number>(width).fill(0));

  const rooms: DungeonRoom[] = [];
  const doors: DoorRect[] = [];
  let originX = 0;
  for (const block of blocks) {
    block.cells.forEach((row, y) => row.forEach((cell, x) => { if (cell) cells[y]![originX + x] = cell; }));
    for (const room of block.rooms) rooms.push({ ...room, x: room.x + originX });
    for (const door of block.doors ?? []) doors.push({ ...door, x: door.x + originX });
    originX += (block.cells[0]?.length ?? 0) + FLOOR_GAP;
  }

  // Stair pairing is edge-based, not reciprocal-declaration-based: manifest.ts only guarantees that a
  // declared stairsTo points at a real isStairwell room, so A may name B while B names nobody.
  // Dedupe by sorted name pair, same as the door edges above.
  const placedByName = new Map(rooms.map(r => [r.name, r]));
  const pairs = new Map<string, [string, string]>();
  for (const room of manifest.rooms) {
    if (!room.isStairwell || !room.stairsTo) continue;
    pairs.set([room.name, room.stairsTo].sort().join('|'), [room.name, room.stairsTo]);
  }

  const stairs: DungeonEntity[] = [];
  for (const [nameA, nameB] of pairs.values()) {
    const a = placedByName.get(nameA), b = placedByName.get(nameB);
    if (!a || !b) continue; // a room the layout had no space for — skip rather than emit a half-pair
    const idA = randomUUID(), idB = randomUUID();
    stairs.push(
      { id: idA, type: 'stairs', x: a.x, y: a.y, width: 2, height: 2, name: 'Stairs', discovered: true, linkTo: idB },
      { id: idB, type: 'stairs', x: b.x, y: b.y, width: 2, height: 2, name: 'Stairs', discovered: true, linkTo: idA },
    );
  }

  return { cells, rooms, doors, stairs };
}
