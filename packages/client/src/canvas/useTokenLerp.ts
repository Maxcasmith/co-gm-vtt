import { useEffect, useRef } from 'react';
import type { Dungeon } from 'shared';
import { findPath, closedDoorCells } from 'shared';

type Pos = { gx: number; gy: number };
type Anim = { pts: Pos[]; start: number; dur: number };

// Per cell walked — under the server's 220ms combat step (movement.ts), so each step settles before the next lands.
const STEP_MS = 150;
// A long exploration drag speeds up rather than crawling across the room.
const MAX_MS = 700;

/**
 * Tokens glide between cells instead of jumping — every token, yours and everyone else's, in
 * exploration and combat. Draw-only: `drawPos` is where a token is painted this frame (fractional
 * cells); fog, lighting, hit-tests and range checks keep using the real cell in tokenPositions.
 * A multi-cell move walks the findPath route so it never slides through a wall; one with no
 * walkable route snaps, and so does one the server flags `teleport` (stairs, the join-time position sync). A token
 * you drop glides from where you let go of it.
 */
export function useTokenLerp(tokenPositions: Record<string, Pos & { teleport?: boolean }> | undefined, dungeon: Dungeon | null | undefined, onFrame: () => void) {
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
    const t = Math.min(1, (now - a.start) / a.dur) * (a.pts.length - 1);
    const i = Math.min(Math.floor(t), a.pts.length - 2);
    const p = a.pts[i]!, q = a.pts[i + 1]!, f = t - i;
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
        const path = findPath(dungeon.cells, sx, sy, to.gx, to.gy, undefined, closedDoorCells(dungeon, { forMovement: true }));
        if (!path) { anims.current.delete(id); continue; }
        if (path.length) route = path;
      }
      const pts = [{ gx: from.gx, gy: from.gy }, ...route];
      anims.current.set(id, { pts, start: now, dur: Math.min(MAX_MS, STEP_MS * route.length) });
    }
    if (anims.current.size && !raf.current) raf.current = requestAnimationFrame(tick);
  }, [tokenPositions, dungeon?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  /** Where a dragged token is right now (fractional cells), so its drop glides from the cursor instead of from its old cell. */
  function noteDrag(at: (Pos & { id: string }) | null) { dropFrom.current = at; }

  return { drawPos, noteDrag };
}
