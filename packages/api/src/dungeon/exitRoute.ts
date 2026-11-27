// Leaving a dungeon (Max, 2026-10-20): a group may walk out from anywhere, but only if a route back to the entrance is
// clear — no locked or sealed door on it (a shut, unlocked one is just opened), and no room on it holding a discovered,
// living creature that attacks on sight. Blocked, the leaver is told why and stays: the narrator writes "no, but".
// Separate from index.ts because hostility.ts imports roomAt from there.
import type { Dungeon, DungeonEntity } from 'shared';
import { inRoom, roomCells } from 'shared';
import { roomAt } from './index.ts';
import { onPartySide } from './narrateEvents.ts';
import { HOSTILITY_MAX, hostilityOf } from './hostility.ts';
import { openPoll, openPollOf } from '../polls.ts';
import { postChat, type ChatAudience } from '../partyGroups.ts';

const key = (x: number, y: number) => `${x},${y}`;

/** What stands in the way of walking from `from` out of the dungeon — through the entrance, or a way out opened in play
 * (DungeonRoom.wayOut, the Director's EXIT) — null when the way is clear. */
export function exitBlocker(dungeon: Dungeon, from: { gx: number; gy: number }): string | null {
  const entrance = dungeon.rooms.find(r => r.role === 'entrance');
  // No entrance on record (an arena, a dungeon from before roles were kept): nothing to check against.
  if (!entrance) return null;
  const dead = new Set((dungeon.facts ?? []).flatMap(f => f.kind === 'creature_dead' ? [f.entityId] : []));

  // Cell → why it can't be passed.
  const blocked = new Map<string, string>();
  const cellsOf = (e: DungeonEntity) => Array.from({ length: (e.width ?? 1) * (e.height ?? 1) }, (_, i) => key(e.x + (i % (e.width ?? 1)), e.y + Math.floor(i / (e.width ?? 1))));
  for (const e of dungeon.entities) {
    if (e.type === 'door' && (e.doorState === 'locked' || e.doorState === 'sealed')) for (const c of cellsOf(e)) blocked.set(c, `the ${e.name} is ${e.doorState === 'sealed' ? 'sealed shut' : 'locked'}`);
  }
  for (const e of dungeon.entities) {
    if (e.type !== 'creature' || !e.discovered || dead.has(e.id) || onPartySide(e) || hostilityOf(dungeon, e) < HOSTILITY_MAX) continue;
    const room = roomAt(dungeon, e.x, e.y);
    if (!room) continue;
    for (const { x, y } of roomCells(room)) if (!blocked.has(key(x, y))) blocked.set(key(x, y), `${e.name} holds the ${room.name}`);
  }

  // Stairs are the one way between floors: standing on one leads onto its pair.
  const stairsTo = new Map<string, DungeonEntity>();
  for (const s of dungeon.entities) {
    const to = s.type === 'stairs' && s.linkTo ? dungeon.entities.find(t => t.id === s.linkTo) : undefined;
    if (to) for (const c of cellsOf(s)) stairsTo.set(c, to);
  }
  const ways = [entrance, ...dungeon.rooms.filter(r => r.wayOut && r !== entrance)];
  const inEntrance = (x: number, y: number) => ways.some(w => inRoom(w, x, y));

  // Breadth-first to the nearest way out; `honour` false walks through every block, to find which ones stand on the way.
  const search = (honour: boolean): string[] | null => {
    const parent = new Map<string, string | null>([[key(from.gx, from.gy), null]]);
    const queue: [number, number][] = [[from.gx, from.gy]];
    while (queue.length) {
      const [x, y] = queue.shift()!;
      if (inEntrance(x, y)) {
        const path: string[] = [];
        for (let at: string | null = key(x, y); at; at = parent.get(at) ?? null) path.unshift(at);
        return path;
      }
      const to = stairsTo.get(key(x, y));
      const next: [number, number][] = [...(to ? [[to.x, to.y] as [number, number]] : [])];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) next.push([x + dx, y + dy]);
      for (const [nx, ny] of next) {
        const k = key(nx, ny);
        if (parent.has(k) || dungeon.cells[ny]?.[nx] !== 1 || (honour && blocked.has(k))) continue;
        parent.set(k, key(x, y));
        queue.push([nx, ny]);
      }
    }
    return null;
  };

  if (!blocked.has(key(from.gx, from.gy)) && search(true)) return null;
  const route = search(false);
  // Walled off entirely: not the route check's to judge — the map has no way out from here at all.
  if (!route) return null;
  const reasons = [...new Set(route.flatMap(c => blocked.get(c) ?? []))];
  return reasons.join('; ') || null;
}

/** Every leaver needs a clear way out (Max, 2026-10-20): what stops whom, or null when all of them can go. */
export function exitBlockedFor(dungeon: Dungeon, leavers: string[]): string | null {
  const stopped = leavers.flatMap(name => {
    const at = dungeon.positions?.[name];
    const why = at ? exitBlocker(dungeon, at) : null;
    return why ? [leavers.length > 1 ? `${name}: ${why}` : why] : [];
  });
  return stopped.length ? stopped.join(' | ') : null;
}

/** What a leave vote is about: its poll kind, and the place as the question and chat name it. */
export interface LeaveFrom { kind: string; name: string }
const DUNGEON: LeaveFrom = { kind: 'dungeon-leave', name: 'the dungeon' };

/** "We leave the dungeon" (Max, 2026-11-01) — or the town (2026-11-27) — asks the party first: the first ask opens a
 * Yes/No majority vote, any ask while it's open is ignored, and only a Yes walks them out (`leave`, the DUNGEON_EXIT or
 * LEAVE path again). No — or no majority — closes the vote and the next ask opens a fresh one. Runs in the background;
 * returns what the narrator is told. */
export function leaveVote(cid: string, audience: ChatAudience, leave: () => Promise<void>, from: LeaveFrom = DUNGEON): string {
  if (openPollOf(cid, from.kind)) return `a vote on leaving ${from.name} is already open — they are still inside`;
  void openPoll(cid, { kind: from.kind, question: `Leave ${from.name}?`, options: ['Yes', 'No'], rule: 'majority' })
    .then(async r => {
      if (r.winner === 'Yes') return leave();
      await postChat(cid, { text: `The party chose to stay${r.outcome === 'cancelled' ? ' (no majority)' : ''}.`, senderName: 'System', timestamp: Date.now() }, audience);
    });
  return `the party is voting on leaving ${from.name} now — they are still inside until it passes`;
}
