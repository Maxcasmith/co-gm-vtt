import type { ArenaCell, DungeonEntity, PropTransform } from 'shared';

// The arena editor's geometry (docs/CO-GM.md, chunk 2b), in cells (fractions allowed). A transform's box is its
// top-left before turning; `rot` is clockwise degrees about its centre, 0 = as drawn.

export interface Pt { x: number; y: number }
export type Handle = 'move' | 'rotate' | 'nw' | 'ne' | 'sw' | 'se';

/** Smallest side a box can be dragged to. */
export const MIN_SIDE = 0.25;
/** How far above the top edge the turn handle sits, in cells. */
export const ROTATE_HANDLE_OFFSET = 0.6;
/** A press that moves less than this is a click. */
const CLICK = 0.05;

/** Whole numbers stay whole: no float dust, no -0. */
const tidy = (n: number) => Math.round(n * 1e9) / 1e9 + 0;
const rad = (deg: number) => (deg * Math.PI) / 180;
const turn = (p: Pt, deg: number): Pt => {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};
const centre = (t: PropTransform): Pt => ({ x: t.x + t.w / 2, y: t.y + t.h / 2 });
/** `p` in the box's own frame: origin at its centre, axes along its sides. */
const local = (t: PropTransform, p: Pt): Pt => {
  const c = centre(t);
  return turn({ x: p.x - c.x, y: p.y - c.y }, -t.rot);
};

/** The box between a drag's two ends; a click places one cell's worth centred on it. */
export function boxFromDrag(a: Pt, b: Pt): PropTransform {
  if (Math.abs(a.x - b.x) < CLICK && Math.abs(a.y - b.y) < CLICK) return { x: tidy(a.x - 0.5), y: tidy(a.y - 0.5), w: 1, h: 1, rot: 0 };
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: tidy(Math.max(MIN_SIDE, Math.abs(a.x - b.x))), h: tidy(Math.max(MIN_SIDE, Math.abs(a.y - b.y))), rot: 0 };
}

/** Every cell between two cells, inclusive, row by row. */
export function cellsInRect(a: ArenaCell, b: ArenaCell): ArenaCell[] {
  const out: ArenaCell[] = [];
  for (let gy = Math.min(a.gy, b.gy); gy <= Math.max(a.gy, b.gy); gy++) {
    for (let gx = Math.min(a.gx, b.gx); gx <= Math.max(a.gx, b.gx); gx++) out.push({ gx, gy });
  }
  return out;
}

/** An item's box: its transform, or its grid cells for one placed on the grid (a door, a map's own prop). */
export const boxOf = (e: DungeonEntity): PropTransform => e.transform ?? { x: e.x, y: e.y, w: e.width ?? 1, h: e.height ?? 1, rot: 0 };

function inside(t: PropTransform, p: Pt): boolean {
  const l = local(t, p);
  return Math.abs(l.x) <= t.w / 2 && Math.abs(l.y) <= t.h / 2;
}

/** The topmost item (drawn last; a person over any prop) under the point. Creatures are the fight's, not the editor's. */
export function hitItem(entities: readonly DungeonEntity[], p: Pt): DungeonEntity | undefined {
  const under = entities.filter(e => e.type !== 'creature' && inside(boxOf(e), p));
  return under.filter(e => e.type === 'npc').at(-1) ?? under.at(-1);
}

/** A quarter turn of a prop, clockwise (1) or back (-1): a free box turns about its centre; a map's own grid prop turns
 * its sprite and swaps its footprint's sides (width and height are the footprint after turning). */
export function quarterTurn(e: DungeonEntity, dir: 1 | -1): Partial<DungeonEntity> {
  const by = (deg: number) => (((deg + 90 * dir) % 360) + 360) % 360;
  if (e.transform) return { transform: { ...e.transform, rot: tidy(by(e.transform.rot)) } };
  return { rotation: by(e.rotation ?? 0), width: e.height ?? 1, height: e.width ?? 1 };
}

export const CORNERS = { nw: [-1, -1], ne: [1, -1], sw: [-1, 1], se: [1, 1] } as const;

/** Which handle of a selected box `p` is on, within `tol` cells; null when off the box. */
export function handleAt(t: PropTransform, p: Pt, tol: number): Handle | null {
  const l = local(t, p);
  for (const [name, [sx, sy]] of Object.entries(CORNERS) as [Handle, readonly [number, number]][]) {
    if (Math.hypot(l.x - (sx * t.w) / 2, l.y - (sy * t.h) / 2) <= tol) return name;
  }
  if (Math.hypot(l.x, l.y - (-t.h / 2 - ROTATE_HANDLE_OFFSET)) <= tol) return 'rotate';
  return Math.abs(l.x) <= t.w / 2 && Math.abs(l.y) <= t.h / 2 ? 'move' : null;
}

/** The box after dragging `handle` from `from` to `to`: moved, turned to face the pointer, or resized from a corner
 * with the opposite corner held. */
export function dragTransform(t: PropTransform, handle: Handle, from: Pt, to: Pt): PropTransform {
  if (handle === 'move') return { ...t, x: tidy(t.x + to.x - from.x), y: tidy(t.y + to.y - from.y) };
  const c = centre(t);
  if (handle === 'rotate') {
    const deg = (Math.atan2(to.x - c.x, -(to.y - c.y)) * 180) / Math.PI;
    return { ...t, rot: tidy(((deg % 360) + 360) % 360) };
  }
  const [sx, sy] = CORNERS[handle];
  const fixed = heldCorner(t, handle);
  const q = turn({ x: to.x - fixed.x, y: to.y - fixed.y }, -t.rot);
  return sized(t, handle, Math.max(MIN_SIDE, sx * q.x), Math.max(MIN_SIDE, sy * q.y));
}

type Corner = keyof typeof CORNERS;

/** Where the corner opposite `handle` is: the one a resize holds still. */
function heldCorner(t: PropTransform, handle: Corner): Pt {
  const [sx, sy] = CORNERS[handle];
  const c = centre(t), off = turn({ x: (-sx * t.w) / 2, y: (-sy * t.h) / 2 }, t.rot);
  return { x: c.x + off.x, y: c.y + off.y };
}

/** The box at a new size, the corner opposite `handle` held. */
function sized(t: PropTransform, handle: Corner, w: number, h: number): PropTransform {
  const [sx, sy] = CORNERS[handle];
  const fixed = heldCorner(t, handle);
  const half = turn({ x: (sx * w) / 2, y: (sy * h) / 2 }, t.rot);
  return { x: tidy(fixed.x + half.x - w / 2), y: tidy(fixed.y + half.y - h / 2), w: tidy(w), h: tidy(h), rot: t.rot };
}

/** What the turn handle steps by with Snap to grid on, in degrees. */
const SNAP_TURN = 15;

/** Snap to grid's boxFromDrag: every cell from the press to the release, filled; a click fills its cell. */
export function snapBoxFromDrag(a: Pt, b: Pt): PropTransform {
  const ax = Math.floor(a.x), ay = Math.floor(a.y), bx = Math.floor(b.x), by = Math.floor(b.y);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx) + 1, h: Math.abs(ay - by) + 1, rot: 0 };
}

/** Snap to grid's dragTransform. Square to the grid, a move puts the box's left and top edges on grid lines and a resize
 * the dragged corner, at least a cell from the held one. At any other angle its edges can't line up: a move snaps its
 * centre to the nearest half cell, a resize its sides to whole cells. */
export function snapTransform(t: PropTransform, handle: Handle, from: Pt, to: Pt): PropTransform {
  const free = dragTransform(t, handle, from, to);
  if (handle === 'rotate') return { ...free, rot: (Math.round(free.rot / SNAP_TURN) * SNAP_TURN) % 360 };
  const square = t.rot % 90 === 0;
  if (handle === 'move') {
    const c = centre(free);
    const snap = (mid: number, side: number) => (square ? Math.round(tidy(mid - side / 2)) + side / 2 : Math.round(mid * 2) / 2);
    // The sides as they lie on the map: a box on its side is as wide as it is high.
    const [across, down] = t.rot % 180 === 0 ? [t.w, t.h] : [t.h, t.w];
    return { ...free, x: tidy(snap(c.x, across) - t.w / 2), y: tidy(snap(c.y, down) - t.h / 2) };
  }
  if (!square) return sized(t, handle, Math.max(1, Math.round(free.w)), Math.max(1, Math.round(free.h)));
  const held = heldCorner(t, handle), c = centre(t);
  const line = (p: number, fixed: number, mid: number) => (mid > fixed
    ? Math.max(Math.round(p), Math.ceil(tidy(fixed + 1)))
    : Math.min(Math.round(p), Math.floor(tidy(fixed - 1))));
  return dragTransform(t, handle, from, { x: line(to.x, held.x, c.x), y: line(to.y, held.y, c.y) });
}
