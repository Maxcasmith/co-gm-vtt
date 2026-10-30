// Standalone invariant check for generateBuildingLayout — no test framework in this repo, so this
// is the one runnable check: `tsx src/dungeon/buildingLayout.selfcheck.ts` from packages/api.
// Asserts, over many randomized manifests: no room dropped, no overlaps, every room in bounds,
// every room reachable from the entrance.
import { ROOM_SHAPES, generateBuildingLayout, loopRegions, outlineOf, type RoomShape } from './buildingLayout.ts';
import { inRoom } from 'shared';
import assert from 'node:assert/strict';
import type { DungeonManifest, ManifestRoom } from './manifest.ts';

function schoolManifest(): DungeonManifest {
  const rooms: ManifestRoom[] = [
    { name: 'Entrance', size: 'medium', role: 'entrance', connectsTo: ['Main Hallway'] },
    { name: 'Main Hallway', size: 'medium', isHallway: true, connectsTo: ['Entrance', 'Classroom A', 'Classroom B', 'Gym', 'Cafeteria', 'Back Hallway'] },
    { name: 'Classroom A', size: 'medium', connectsTo: ['Main Hallway'] },
    { name: 'Classroom B', size: 'medium', connectsTo: ['Main Hallway'] },
    { name: 'Gym', size: 'large', connectsTo: ['Main Hallway', 'Locker Room'] },
    { name: 'Locker Room', size: 'small', connectsTo: ['Gym'] },
    { name: 'Cafeteria', size: 'large', connectsTo: ['Main Hallway', 'Kitchen'] },
    { name: 'Kitchen', size: 'small', connectsTo: ['Cafeteria'] },
    { name: 'Back Hallway', size: 'small', isHallway: true, connectsTo: ['Main Hallway', 'Fire Exit', 'Janitor Closet'] },
    { name: 'Fire Exit', size: 'small', role: 'exit', connectsTo: ['Back Hallway'] },
    { name: 'Janitor Closet', size: 'small', connectsTo: ['Back Hallway'] },
    // no connectsTo at all — must still get placed, not dropped
    { name: 'Storage', size: 'small' },
    // dangling reference — must be dropped without crashing
    { name: 'Rooftop', size: 'small', connectsTo: ['Nonexistent Room'] },
  ];
  return { rooms, structureType: 'building', theme: 'medieval', threads: [], illumination: 1, materials: [] };
}

// Two rooms share a floor cell — a room in another's notch sits inside its box, so cells, never boxes.
function overlaps(cells: number[][], a: { x: number; y: number; width: number; height: number; notches?: { x: number; y: number; w: number; h: number }[] }, b: typeof a): boolean {
  for (let y = a.y; y < a.y + a.height; y++) for (let x = a.x; x < a.x + a.width; x++) if (cells[y]![x] === 1 && inRoom(a, x, y) && inRoom(b, x, y)) return true;
  return false;
}

function reachableFrom(cells: number[][], sx: number, sy: number, width: number, height: number): Set<string> {
  const seen = new Set<string>();
  const stack: [number, number][] = [[sx, sy]];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    const key = `${x},${y}`;
    if (seen.has(key) || x < 0 || y < 0 || x >= width || y >= height || cells[y]?.[x] !== 1) continue;
    seen.add(key);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return seen;
}

const ITERATIONS = 50;
const manifest = schoolManifest();
const expectedNames = new Set(manifest.rooms.map(r => r.name)); // every room, including the dangling-ref one, must be placed via fallback

let shapedSeen = 0;
for (let i = 0; i < ITERATIONS; i++) {
  const { cells, rooms, doors } = generateBuildingLayout(manifest, { width: 50, height: 50 });

  // Every door rect must sit on carved floor, in bounds, and no two doors may share a cell —
  // a dedup failure (the undirected graph edge counted from both sides) would double up exactly
  // one of these.
  const doorCells = new Set<string>();
  for (const door of doors ?? []) {
    for (let dy = 0; dy < door.height; dy++) {
      for (let dx = 0; dx < door.width; dx++) {
        const x = door.x + dx, y = door.y + dy;
        if (x < 0 || y < 0 || x >= 50 || y >= 50 || cells[y]?.[x] !== 1) {
          throw new Error(`iteration ${i}: door at (${x},${y}) isn't carved floor`);
        }
        // A door opens floor to floor — a shaped room's notch must never leave one facing wall.
        const [ax, ay, bx, by] = door.width === 1 ? [x - 1, y, x + 1, y] : [x, y - 1, x, y + 1];
        if (cells[ay]?.[ax] !== 1 || cells[by]?.[bx] !== 1) throw new Error(`iteration ${i}: door at (${x},${y}) opens onto wall`);
        const key = `${x},${y}`;
        if (doorCells.has(key)) throw new Error(`iteration ${i}: two doors both claim (${x},${y})`);
        doorCells.add(key);
      }
    }
  }

  for (const room of rooms) {
    let floor = 0;
    for (let y = room.y; y < room.y + room.height; y++) for (let x = room.x; x < room.x + room.width; x++) if (cells[y]![x] === 1 && inRoom(room, x, y)) floor++;
    if (room.shape) shapedSeen++;
    if (floor < room.width * room.height - (room.notches ?? []).reduce((n, c) => n + c.w * c.h, 0) - 2) throw new Error(`iteration ${i}: "${room.name}" lost floor outside its notches`);
  }

  const gotNames = new Set(rooms.map(r => r.name));
  for (const name of expectedNames) {
    if (!gotNames.has(name)) throw new Error(`iteration ${i}: room "${name}" was dropped`);
  }

  for (let a = 0; a < rooms.length; a++) {
    const ra = rooms[a]!;
    if (ra.x < 0 || ra.y < 0 || ra.x + ra.width > 50 || ra.y + ra.height > 50) {
      throw new Error(`iteration ${i}: room "${ra.name}" out of bounds (${ra.x},${ra.y} ${ra.width}x${ra.height})`);
    }
    for (let b = a + 1; b < rooms.length; b++) {
      if (overlaps(cells, ra, rooms[b]!)) throw new Error(`iteration ${i}: rooms "${ra.name}" and "${rooms[b]!.name}" overlap`);
    }
  }

  const entrance = rooms.find(r => r.role === 'entrance')!;
  const reached = reachableFrom(cells, entrance.x + Math.floor(entrance.width / 2), entrance.y + Math.floor(entrance.height / 2), 50, 50);
  for (const room of rooms) {
    let ok = false;
    for (let y = room.y; y < room.y + room.height && !ok; y++) {
      for (let x = room.x; x < room.x + room.width && !ok; x++) {
        if (reached.has(`${x},${y}`)) ok = true;
      }
    }
    if (!ok) throw new Error(`iteration ${i}: room "${room.name}" not reachable from entrance`);
  }
}

if (!shapedSeen) throw new Error('no room ever came out L, T or Z shaped');

// Every shape that holds at a size stays one connected piece with its centre floor (outlineOf), and the big room gives
// at least 20 distinct masks across the six shapes and their turns.
const masks = new Set<string>();
for (const [w, h] of [[5, 5], [6, 9], [13, 10]] as const) {
  for (const shape of Object.keys(ROOM_SHAPES) as RoomShape[]) {
    for (let turn = 0; turn < 8; turn++) {
      const o = outlineOf(shape, w, h, turn);
      if (!o) continue;
      const cells = Array.from({ length: h }, () => new Array<number>(w).fill(0));
      for (const c of o.floor) cells[c.y]![c.x] = 1;
      if (reachableFrom(cells, o.floor[0]!.x, o.floor[0]!.y, w, h).size !== o.floor.length) throw new Error(`${shape} turn ${turn} at ${w}x${h} falls apart`);
      if (o.floor.length === w * h || o.floor.length < w * h / 2) throw new Error(`${shape} turn ${turn} at ${w}x${h} cut ${w * h - o.floor.length} of ${w * h} cells`);
      if (w === 13) masks.add(cells.map(r => r.join('')).join('/'));
    }
  }
}
if (masks.size < 20) throw new Error(`expected 20+ distinct shaped rooms, got ${masks.size}`);

// Rooms that open onto each other never share an outline, and two plain ones only meet at different sizes.
// A ring of eight same-size rooms, wide enough to take any shape: every pair is a would-be twin.
{
  const ring: ManifestRoom[] = Array.from({ length: 8 }, (_, i) => ({ name: `R${i}`, size: 'large', connectsTo: [`R${(i + 1) % 8}`] }));
  ring[0]!.role = 'entrance';
  for (let i = 0; i < ITERATIONS; i++) {
    const { rooms } = generateBuildingLayout({ rooms: ring } as unknown as DungeonManifest, { width: 60, height: 60 });
    const byName = new Map(rooms.map(r => [r.name, r]));
    for (const a of rooms) for (const n of a.connectsTo ?? []) {
      const b = byName.get(n)!;
      if ((a.shape ?? 'rect') === (b.shape ?? 'rect') && (a.shape || a.width * a.height === b.width * b.height)) throw new Error(`outline iteration ${i}: ${a.name} and ${b.name} open onto each other and are both ${a.shape ?? 'plain'}`);
    }
  }
}

// The plan interlocks (Max, 2026-10-30): over many layouts of the school, rooms sit in other rooms' notches, the rooms
// turn rather than run on in a straight line, and no hallway runs past MAX_HALL.
{
  let nested = 0, straight = 0, steps = 0;
  for (let i = 0; i < ITERATIONS; i++) {
    const { rooms } = generateBuildingLayout(manifest, { width: 50, height: 50 });
    const box = (r: typeof rooms[number], x: number, y: number) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
    nested += rooms.filter(r => rooms.some(o => o !== r && o.notches && box(o, r.x + Math.floor(r.width / 2), r.y + Math.floor(r.height / 2)) || o !== r && o.notches?.length && [[r.x, r.y], [r.x + r.width - 1, r.y], [r.x, r.y + r.height - 1], [r.x + r.width - 1, r.y + r.height - 1]].some(([x, y]) => box(o, x!, y!)))).length;
    for (const r of rooms) if (r.isHallway && Math.max(r.width, r.height) > 14) throw new Error(`iteration ${i}: hallway "${r.name}" runs ${Math.max(r.width, r.height)}`);
    // Three rooms joined in a row, each further the same way than the last: a straight run.
    const byName = new Map(rooms.map(r => [r.name, r]));
    const mid = (r: typeof rooms[number]) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    const way = (a: typeof rooms[number], b: typeof rooms[number]) => { const p = mid(a), q = mid(b); return Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) ? (q.x > p.x ? 'E' : 'W') : (q.y > p.y ? 'S' : 'N'); };
    for (const b of rooms) for (const an of b.connectsTo ?? []) for (const cn of b.connectsTo ?? []) {
      if (an >= cn) continue;
      const a = byName.get(an)!, c = byName.get(cn)!;
      steps++;
      if (way(a, b) === way(b, c) || way(c, b) === way(b, a)) straight++;
    }
  }
  console.log(`  interlock: ${nested} rooms tucked into a notch over ${ITERATIONS} layouts, ${straight}/${steps} straight runs of three`);
  if (nested < ITERATIONS) throw new Error(`only ${nested} rooms ever sat in a notch`);
}

// Loops the plan never drew: a long chain of large rooms gets doors between rooms that share a long wall — never into the
// entrance phase, past a locked door or into the sealed room.
{
  const chain: ManifestRoom[] = Array.from({ length: 12 }, (_, i) => ({ name: `C${i}`, size: 'large', phase: i < 2 ? 'entrance' : 'challenge', connectsTo: i < 11 ? [`C${i + 1}`] : [] }));
  chain[0]!.role = 'entrance';
  chain[6]!.doors = [{ toRoom: 'C7', state: 'locked', keyName: 'Iron Key' }];
  const manifest = { rooms: chain, puzzle: { seal: { label: 'Sealed door', beyond: 'C4' } } } as unknown as DungeonManifest;
  const regions = loopRegions(manifest);
  assert.ok(!regions.has('C0') && !regions.has('C1') && !regions.has('C4'), 'the way in and the sealed room take no loop');
  assert.notStrictEqual(regions.get('C5'), regions.get('C7'), 'a locked door splits regions');
  assert.notStrictEqual(regions.get('C3'), regions.get('C5'), 'so does the seal');
  let looped = 0;
  for (let i = 0; i < ITERATIONS; i++) {
    const { rooms } = generateBuildingLayout(manifest, { width: 70, height: 70 });
    for (const r of rooms) for (const n of r.connectsTo ?? []) {
      const a = Number(r.name.slice(1)), b = Number(n.slice(1));
      if (Math.abs(a - b) === 1) continue;
      looped++;
      assert.strictEqual(regions.get(r.name), regions.get(n), `iteration ${i}: loop ${r.name}-${n} crosses regions`);
    }
  }
  console.log(`  loops: ${looped / 2} added over ${ITERATIONS} chain layouts`);
  assert.ok(looped > 0, 'a chain never got a loop');
}

// ---------------------------------------------------------------------------
// Multi-floor: two floor blocks stitched side by side, joined only by a stairs pair.
// ---------------------------------------------------------------------------

function townhouseManifest(): DungeonManifest {
  const rooms: ManifestRoom[] = [
    // floor 0 (field omitted on purpose for some rooms — omitted must mean floor 0)
    { name: 'Front Door', size: 'medium', role: 'entrance', connectsTo: ['Parlour'] },
    { name: 'Parlour', size: 'large', connectsTo: ['Front Door', 'Kitchen', 'Lower Stairs'] },
    { name: 'Kitchen', size: 'medium', floor: 0, connectsTo: ['Parlour'] },
    { name: 'Lower Stairs', size: 'small', floor: 0, isStairwell: true, stairsTo: 'Upper Stairs', connectsTo: ['Parlour'] },
    // floor 1
    { name: 'Upper Stairs', size: 'small', floor: 1, isStairwell: true, stairsTo: 'Lower Stairs', connectsTo: ['Landing'] },
    { name: 'Landing', size: 'medium', floor: 1, isHallway: true, connectsTo: ['Upper Stairs', 'Bedroom', 'Study'] },
    { name: 'Bedroom', size: 'large', floor: 1, connectsTo: ['Landing'] },
    { name: 'Study', size: 'medium', floor: 1, connectsTo: ['Landing'] },
  ];
  return { rooms, structureType: 'building', theme: 'medieval', threads: [], illumination: 1, materials: [] };
}

const multi = townhouseManifest();
const upperNames = new Set(multi.rooms.filter(r => (r.floor ?? 0) === 1).map(r => r.name));

for (let i = 0; i < ITERATIONS; i++) {
  const { cells, rooms, stairs } = generateBuildingLayout(multi, { width: 50, height: 50 });
  const w = cells[0]!.length, h = cells.length;

  if (rooms.length !== multi.rooms.length) {
    throw new Error(`multi-floor iteration ${i}: placed ${rooms.length} rooms, expected ${multi.rooms.length}`);
  }

  for (const room of rooms) {
    if (room.x < 0 || room.y < 0 || room.x + room.width > w || room.y + room.height > h) {
      throw new Error(`multi-floor iteration ${i}: room "${room.name}" out of combined bounds (${room.x},${room.y} ${room.width}x${room.height}) on ${w}x${h}`);
    }
    if (room.isStairwell && (room.width !== 2 || room.height !== 2)) {
      throw new Error(`multi-floor iteration ${i}: stairwell "${room.name}" is ${room.width}x${room.height}, expected 2x2`);
    }
  }

  // The two floors must be completely isolated — no walkable path between them.
  const entrance = rooms.find(r => r.role === 'entrance')!;
  const reached = reachableFrom(cells, entrance.x + Math.floor(entrance.width / 2), entrance.y + Math.floor(entrance.height / 2), w, h);
  for (const room of rooms) {
    if (!upperNames.has(room.name)) continue;
    for (let y = room.y; y < room.y + room.height; y++) {
      for (let x = room.x; x < room.x + room.width; x++) {
        if (reached.has(`${x},${y}`)) throw new Error(`multi-floor iteration ${i}: upper-floor room "${room.name}" is walkable from the ground-floor entrance`);
      }
    }
  }

  if (stairs?.length !== 2) throw new Error(`multi-floor iteration ${i}: expected 2 stairs entities, got ${stairs?.length ?? 0}`);
  const s0 = stairs[0]!, s1 = stairs[1]!;
  if (s0.type !== 'stairs' || s1.type !== 'stairs') throw new Error(`multi-floor iteration ${i}: stairs entities have the wrong type`);
  if (s0.linkTo !== s1.id || s1.linkTo !== s0.id) throw new Error(`multi-floor iteration ${i}: stairs linkTo isn't reciprocal`);
  for (const s of stairs) {
    const room = rooms.find(r => r.x === s.x && r.y === s.y && r.isStairwell);
    if (!room) throw new Error(`multi-floor iteration ${i}: stairs entity at (${s.x},${s.y}) doesn't sit on a stairwell room`);
  }
}

// manifest.ts only validates stairsTo one-directionally, so A may name B while B names nobody back.
// Pairing is edge-based, so that still yields exactly one pair.
const oneWay: DungeonManifest = {
  ...multi,
  rooms: multi.rooms.map(r => {
    if (r.name !== 'Upper Stairs') return r;
    const { stairsTo: _dropped, ...rest } = r; // exactOptionalPropertyTypes — omit the key, don't set undefined
    return rest;
  }),
};
const oneWayStairs = generateBuildingLayout(oneWay, { width: 50, height: 50 }).stairs;
if (oneWayStairs?.length !== 2) throw new Error(`one-directional stairsTo: expected 2 stairs entities, got ${oneWayStairs?.length ?? 0}`);

console.log(`buildingLayout multi-floor selfcheck: ${ITERATIONS} iterations OK — no drops, stairwells 2x2, floors isolated, stairs paired reciprocally.`);
