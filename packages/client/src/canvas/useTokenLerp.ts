import { useEffect, useRef, type RefObject } from 'react';
import type { Dungeon } from 'shared';
import { findPath, closedDoorCells, hasLineOfSight } from 'shared';

type Pos = { gx: number; gy: number };
type Anim = { pts: Pos[]; at: number[]; start: number; dur: number };

// Per cell walked — under the server's 220ms combat step (movement.ts), so each step settles before the next lands.
const STEP_MS = 150;
// A long exploration drag speeds up rather than crawling across the room.
const MAX_MS = 700;

/**
 * Tokens glide between cells instead of jumping — every token, yours and everyone else's, in
 * exploration and combat. Draw-only: `drawPos` is where a token is painted this frame (fractional
 * cells); fog, lighting, hit-tests and range checks keep using the real cell in tokenPositions.
 * A multi-cell move glides in straight lines, bending only where findPath's route turns a wall corner; one with no
 * walkable route snaps, and so does one the server flags `teleport` (stairs, the join-time position sync). A token
 * you drop glides from where you let go of it.
 */
export function useTokenLerp(
  tokenPositions: Record<string, Pos & { teleport?: boolean }> | undefined,
  dungeon: Dungeon | null | undefined,
  onFrame: () => void,
  /** Date.now ms until which a token is busy with an attack swing — its next glide waits for it, so a move never plays over a lunge. */
  holdUntilRef: RefObject<(id: string) => number>,
) {
  const anims = useRef(new Map<string, Anim>());
  const prev = useRef(tokenPositions);
  const dungeonId = useRef(dungeon?.id);
  const dropFrom = useRef<(Pos & { id: string }) | null>(null);
  const raf = useRef(0);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  function drawPos(id: string, pos: Pos, now = performance.now()): Pos {
    const a = anims.current.get(id);
    if (!a) return pos;
    // Constant speed along the line: `at` is each corner's share of the whole length.
    // Clamped at 0: a glide held behind a swing (start ahead) waits at its first point.
    const t = Math.max(0, Math.min(1, (now - a.start) / a.dur));
    let i = 0;
    while (i < a.pts.length - 2 && a.at[i + 1]! < t) i++;
    const p = a.pts[i]!, q = a.pts[i + 1]!, span = a.at[i + 1]! - a.at[i]!;
    const f = span > 0 ? (t - a.at[i]!) / span : 1;
    return { gx: p.gx + (q.gx - p.gx) * f, gy: p.gy + (q.gy - p.gy) * f };
  }

  function tick() {
    const now = performance.now();
    for (const [id, a] of anims.current) if (now - a.start >= a.dur) anims.current.delete(id);
    onFrameRef.current();
    raf.current = anims.current.size ? requestAnimationFrame(tick) : 0;
  }

  useEffect(() => {
    const old = prev.current;
    prev.current = tokenPositions;
    const sameMap = dungeonId.current === dungeon?.id;
    dungeonId.current = dungeon?.id;
    const drop = dropFrom.current;
    dropFrom.current = null;
    if (!sameMap) { anims.current.clear(); return; }

    const now = performance.now();
    for (const [id, to] of Object.entries(tokenPositions ?? {})) {
      const was = old?.[id];
      if (!was || (was.gx === to.gx && was.gy === to.gy)) continue;
      if (to.teleport) { anims.current.delete(id); continue; }
      const from = drop?.id === id ? drop : drawPos(id, was, now);
      const sx = Math.round(from.gx), sy = Math.round(from.gy);
      let route: Pos[] = [to];
      if (dungeon?.cells && Math.max(Math.abs(to.gx - sx), Math.abs(to.gy - sy)) > 1) {
        const doors = closedDoorCells(dungeon, { forMovement: true });
        const path = findPath(dungeon.cells, sx, sy, to.gx, to.gy, undefined, doors);
        if (!path) { anims.current.delete(id); continue; }
        if (path.length) route = straighten({ gx: sx, gy: sy }, path, dungeon.cells, doors);
      }
      const pts = [{ gx: from.gx, gy: from.gy }, ...route];
      const lens = pts.slice(1).map((q, k) => Math.hypot(q.gx - pts[k]!.gx, q.gy - pts[k]!.gy));
      const total = lens.reduce((a, b) => a + b, 0) || 1;
      let run = 0;
      const at = [0, ...lens.map(l => (run += l) / total)];
      const wait = Math.max(0, holdUntilRef.current(id) - Date.now());
      anims.current.set(id, { pts, at, start: now + wait, dur: Math.min(MAX_MS, STEP_MS * total) });
    }
    if (anims.current.size && !raf.current) raf.current = requestAnimationFrame(tick);
  }, [tokenPositions, dungeon?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  /** Where a dragged token is right now (fractional cells), so its drop glides from the cursor instead of from its old cell. */
  function noteDrag(at: (Pos & { id: string }) | null) { dropFrom.current = at; }

  /** Date.now ms when a token's current glide ends — 0 if it isn't moving. Swings wait for it. */
  function movingUntil(id: string): number {
    const a = anims.current.get(id);
    return a ? Date.now() + Math.max(0, a.start + a.dur - performance.now()) : 0;
  }

  return { drawPos, noteDrag, movingUntil };
}

/** Drops every route cell a straight line can skip — the glide cuts across open floor instead of tracing findPath's 8-way staircase. */
function straighten(start: Pos, path: Pos[], cells: number[][], blocked: Set<string>): Pos[] {
  const out: Pos[] = [];
  let from = start;
  for (let i = 0; i < path.length; i++) {
    const next = path[i + 1];
    if (next && hasLineOfSight(cells, from.gx, from.gy, next.gx, next.gy, blocked)) continue;
    out.push(path[i]!);
    from = path[i]!;
  }
  return out;
}
