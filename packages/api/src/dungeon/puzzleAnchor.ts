// Why a puzzle is here (Max, 2026-10-29): it stands between the party and something a story thread needs. Before any
// puzzle is written, the engine picks that thing — the ANCHOR — and the rooms its puzzles go in. Pure: no model call.
//   (a) the key to a story door: a locked door with a thread's creature or thing behind it (a cell, a vault). The key
//       goes into the last puzzle's container, in the room it was already in.
//   (b) a thread's thing (a ledger, a relic): into the last puzzle's container, where it was.
//   (c) a thread's room with no key: the door into it becomes the puzzle's seal.
// The puzzles before the last go in other rooms the party reaches without passing any locked door, so nothing can
// deadlock (Max: puzzles exist at once, and solving one gives what another needs).
import type { DoorPlan, Placement, PlanRoom, Skeleton, SkeletonThread, CastCreature } from './manifestStages.ts';

export type Anchor =
  | { kind: 'key'; item: string; keyRoom: string; door: [string, string]; behind: string; thread: SkeletonThread }
  | { kind: 'thing'; item: string; room: string; thread: SkeletonThread }
  | { kind: 'room'; room: string; near: string; thread: SkeletonThread };

export interface PuzzleSite {
  anchor: Anchor;
  /** The last puzzle's room: where the anchor's key or thing already was, or the room before the sealed one. */
  finalRoom: string;
  /** Rooms for the puzzles before the last, in solve order. */
  nodeRooms: string[];
  /** Rooms reached without passing a locked door (or the seal) — where clues are hidden. */
  near: string[];
  /** Story creatures in those rooms, who may hold a first puzzle's key, and the room each is in. */
  holders: CastCreature[];
  holderRooms: Record<string, string>;
  /** Who the anchor is kept from or holds (the captive behind the door) — never its builder. */
  kept: string[];
}

const neighbours = (rooms: PlanRoom[], r: PlanRoom) => rooms.filter(x => r.connectsTo.includes(x.name) || x.connectsTo.includes(r.name));
const doorBetween = (doors: DoorPlan[], a: string, b: string) => doors.find(d => (d.between[0] === a && d.between[1] === b) || (d.between[0] === b && d.between[1] === a));

/** Breadth-first depth from the entrance. */
function depths(rooms: PlanRoom[]): Map<string, number> {
  const out = new Map<string, number>();
  const start = rooms.find(r => r.role === 'entrance') ?? rooms[0];
  if (!start) return out;
  out.set(start.name, 0);
  const queue = [start];
  while (queue.length) {
    const at = queue.shift()!;
    for (const n of neighbours(rooms, at)) if (!out.has(n.name)) { out.set(n.name, out.get(at.name)! + 1); queue.push(n); }
  }
  return out;
}

/** Rooms reached from the entrance without passing a locked door, nor `cut` (the seal). */
export function nearRooms(rooms: PlanRoom[], doors: DoorPlan[], cut?: [string, string]): Set<string> {
  const start = rooms.find(r => r.role === 'entrance') ?? rooms[0];
  const seen = new Set<string>();
  const walk = (r: PlanRoom) => {
    if (seen.has(r.name)) return;
    seen.add(r.name);
    for (const n of neighbours(rooms, r)) {
      if (doorBetween(doors, r.name, n.name)?.state === 'locked') continue;
      if (cut && ((cut[0] === r.name && cut[1] === n.name) || (cut[1] === r.name && cut[0] === n.name))) continue;
      walk(n);
    }
  };
  if (start) walk(start);
  return seen;
}

/** The anchor: the main thread's (the one the party came for) before any other — the puzzle stands between the party
 * and what they came here to do (Max, 2026-10-30) — then by kind: a story door's key, a story thing, a story room.
 * Undefined: nothing in this story to guard, so no puzzle. */
export function pickAnchor(s: Skeleton, rooms: PlanRoom[], doors: DoorPlan[], placement: Placement): Anchor | undefined {
  const d = depths(rooms);
  const threadOf = (id: string) => s.threads.find(t => t.id === id);
  // What a room holds of the story: the threads of the creatures and things placed in it.
  const storyIn = (room: string) => [...s.creatures, ...s.things].filter(x => x.thread && placement.place[x.id] === room).map(x => threadOf(x.thread!)).filter((t): t is SkeletonThread => !!t);
  const main = (ts: SkeletonThread[]) => ts.find(t => t.revealed) ?? ts[0];

  const keys = doors.flatMap(door => {
    if (door.state !== 'locked' || !door.key) return [];
    const [a, b] = door.between;
    const behind = (d.get(a) ?? 0) > (d.get(b) ?? 0) ? a : b;
    const thread = main(storyIn(behind));
    return thread ? [{ kind: 'key' as const, item: door.key.item, keyRoom: door.key.room, door: door.between, behind, thread }] : [];
  });

  const things = s.things.flatMap(t => {
    const room = placement.place[t.id], thread = t.thread ? threadOf(t.thread) : undefined;
    return room && thread && rooms.some(r => r.name === room && r.role !== 'entrance') ? [{ kind: 'thing' as const, item: t.item, room, thread }] : [];
  });

  const sealed = rooms.flatMap(r => {
    const thread = r.role !== 'entrance' ? main(storyIn(r.name)) : undefined;
    const before = neighbours(rooms, r).filter(n => (d.get(n.name) ?? 0) < (d.get(r.name) ?? 0) && doorBetween(doors, n.name, r.name)?.state !== 'locked')[0];
    return thread && before ? [{ kind: 'room' as const, room: r.name, near: before.name, thread }] : [];
  });
  const all: Anchor[] = [...keys, ...things, ...sealed];
  return all.find(x => x.thread.revealed) ?? all[0];
}

/** Where each of `n` puzzles goes for this anchor. The ones before the last are spread over near rooms, farthest from
 * the last first — so the party walks the place to put it together. */
export function puzzleSite(anchor: Anchor, s: Skeleton, rooms: PlanRoom[], doors: DoorPlan[], placement: Placement, n: number, challengeCast: string[] = []): PuzzleSite {
  const finalRoom = anchor.kind === 'key' ? anchor.keyRoom : anchor.kind === 'thing' ? anchor.room : anchor.near;
  const near = nearRooms(rooms, doors, anchor.kind === 'room' ? [anchor.near, anchor.room] : undefined);
  const d = depths(rooms);
  const usable = rooms.filter(r => near.has(r.name) && r.name !== finalRoom && r.role !== 'entrance' && !r.isHallway && !r.isStairwell);
  const pool = usable.length ? usable : rooms.filter(r => near.has(r.name) && r.name !== finalRoom);
  const far = [...pool].sort((a, b) => Math.abs((d.get(b.name) ?? 0) - (d.get(finalRoom) ?? 0)) - Math.abs((d.get(a.name) ?? 0) - (d.get(finalRoom) ?? 0)));
  const nodeRooms = Array.from({ length: n - 1 }, (_, i) => (far[i % Math.max(1, far.length)] ?? rooms.find(r => r.name === finalRoom)!).name);
  // The challenge phase's own cast first: the one to talk round is the one who can help with the puzzle.
  const holders = s.creatures.filter(x => { const r = placement.place[x.id]; return !!r && near.has(r) && r !== finalRoom; })
    .sort((a, b) => Number(challengeCast.includes(b.id)) - Number(challengeCast.includes(a.id)));
  const guarded = anchor.kind === 'key' ? anchor.behind : anchor.kind === 'room' ? anchor.room : undefined;
  const kept = s.creatures.filter(x => guarded && placement.place[x.id] === guarded).map(x => x.name ?? '').filter(Boolean);
  return { anchor, finalRoom, nodeRooms, near: [...near], holders, holderRooms: Object.fromEntries(holders.map(h => [h.id, placement.place[h.id]!])), kept };
}

/** The anchor in a sentence, for the puzzle calls: what is guarded, for which thread. */
export function anchorLine(a: Anchor): string {
  const why = `the thread "${a.thread.name}" (${a.thread.premise})`;
  if (a.kind === 'key') return `${a.item} — the key that opens the way into "${a.behind}", which ${why} needs. It lies in "${a.keyRoom}".`;
  if (a.kind === 'thing') return `${a.item}, which ${why} turns on. It lies in "${a.room}".`;
  return `the way into "${a.room}", which ${why} needs — the door to it from "${a.near}".`;
}
