import { compassHeading, pointInPolygon, segmentDistance, TOWN_LINES, type PoiMark, type PropTransform, type TownBox, type TownLine, type TownMap, type TownOp, type TownPoint } from 'shared';
import { dragTransform, handleAt, type Handle } from './arenaGeometry.ts';

// What a press on the GM's town map does with each town editor tool (docs/CO-GM.md, chunk 4b). A drag on a building
// (select) or anywhere (building) is the editor's; every other press is the camera's to pan, and a tap is tapTown's.
// Buildings move, turn and resize with the arena editor's own handles (arenaGeometry.ts), worked in units of
// HANDLE_SCALE metres so the turn handle stands clear of the roof.

export type TownTool = 'select' | 'building' | TownLine | 'gate' | 'poi' | 'erase';

export interface TownHand {
  tool: TownTool;
  /** The building picked (a `town.buildings` index). */
  selected: number | null;
  /** The NPC token picked (a slug), never along with a building. */
  npc: string | null;
  /** The line being drawn, a point per click — a click on one of its points, or Finish, draws it. */
  draft: TownPoint[];
  mark: PoiMark;
  /** What a new gate's road leads to; '' faces it out from the centre ("east"). */
  toward: string;
}

export interface TownDrag {
  start: TownPoint;
  /** The building being changed, null for a new one. */
  at: number | null;
  handle: Handle | null;
  /** The box as it stands now — null until the pointer moves (a press that never moved changes nothing). */
  box: TownBox | null;
}

export const TOWN_START: TownHand = { tool: 'select', selected: null, npc: null, draft: [], mark: 'well', toward: '' };

/** Metres per arena-handle unit. */
export const HANDLE_SCALE = 4;
/** A clicked-down building: about a house. */
const HOUSE = { w: 10, h: 8 };
const MIN_SIDE = 2;
const r2 = (n: number) => Math.round(n * 100) / 100 + 0;

export const toProp = (b: TownBox): PropTransform =>
  ({ x: (b.x - b.w / 2) / HANDLE_SCALE, y: (b.y - b.h / 2) / HANDLE_SCALE, w: b.w / HANDLE_SCALE, h: b.h / HANDLE_SCALE, rot: (b.a * 180) / Math.PI });
export const fromProp = (t: PropTransform): TownBox =>
  ({ x: r2((t.x + t.w / 2) * HANDLE_SCALE), y: r2((t.y + t.h / 2) * HANDLE_SCALE), w: r2(t.w * HANDLE_SCALE), h: r2(t.h * HANDLE_SCALE), a: (t.rot * Math.PI) / 180 });
const unit = (p: TownPoint) => ({ x: p.x / HANDLE_SCALE, y: p.y / HANDLE_SCALE });

/** The topmost building under `p`. */
export function buildingAt(town: TownMap, p: TownPoint): number {
  for (let i = town.buildings.length - 1; i >= 0; i--) if (handleAt(toProp(town.buildings[i]!), unit(p), 0) === 'move') return i;
  return -1;
}

/** A press that starts a drag — on a building with Select (a handle of the picked one first), anywhere with Building.
 * `tol`: how near a handle counts, in metres. */
export function startDrag(town: TownMap, hand: TownHand, p: TownPoint, tol: number): TownDrag | null {
  if (hand.tool === 'building') return { start: p, at: null, handle: null, box: null };
  if (hand.tool !== 'select') return null;
  const picked = hand.selected !== null ? town.buildings[hand.selected] : undefined;
  const handle = picked && handleAt(toProp(picked), unit(p), tol / HANDLE_SCALE);
  if (handle) return { start: p, at: hand.selected, handle, box: null };
  const at = buildingAt(town, p);
  return at < 0 ? null : { start: p, at, handle: 'move', box: null };
}

export function dragTo(town: TownMap, drag: TownDrag, p: TownPoint): TownDrag {
  if (drag.at === null) {
    const w = Math.max(MIN_SIDE, Math.abs(p.x - drag.start.x)), h = Math.max(MIN_SIDE, Math.abs(p.y - drag.start.y));
    return { ...drag, box: { x: r2((p.x + drag.start.x) / 2), y: r2((p.y + drag.start.y) / 2), w: r2(w), h: r2(h), a: 0 } };
  }
  const b = town.buildings[drag.at]!;
  return { ...drag, box: fromProp(dragTransform(toProp(b), drag.handle!, unit(drag.start), unit(p))) };
}

/** The change a finished drag makes: the building drawn or changed — a house-sized one for a click with Building. */
export function endDrag(drag: TownDrag): TownOp[] {
  if (drag.at === null) return [{ op: 'building', box: drag.box ?? { x: drag.start.x, y: drag.start.y, ...HOUSE, a: 0 } }];
  return drag.box ? [{ op: 'building', at: drag.at, box: drag.box }] : [];
}

/** What a tap does: picks a building, adds a point to the line being drawn (or, on one of its points, finishes it),
 * puts down a gate or a point of interest, or erases what's under it. */
export function tapTown(town: TownMap, hand: TownHand, p: TownPoint, tol: number): { ops: TownOp[]; patch: Partial<TownHand> } {
  const none = { ops: [], patch: {} };
  switch (hand.tool) {
    case 'select': { const at = buildingAt(town, p); return { ops: [], patch: { selected: at < 0 ? null : at } }; }
    case 'building': return none;
    case 'gate': return { ops: [{ op: 'gate', x: r2(p.x), y: r2(p.y), toward: hand.toward.trim() || compassHeading(p.x, p.y) }], patch: {} };
    case 'poi': return { ops: [{ op: 'poi', mark: hand.mark, x: r2(p.x), y: r2(p.y) }], patch: {} };
    case 'erase': {
      const ops = eraseAt(town, p, tol);
      // Indices shift once something goes: nothing stays picked.
      return { ops, patch: ops.length ? { selected: null } : {} };
    }
    default:
      // A click on a point already laid finishes the line; too short yet, it adds nothing.
      if (hand.draft.some(q => Math.hypot(q.x - p.x, q.y - p.y) <= tol)) return finishLine(hand);
      return { ops: [], patch: { draft: [...hand.draft, { x: r2(p.x), y: r2(p.y) }] } };
  }
}

function eraseAt(town: TownMap, p: TownPoint, tol: number): TownOp[] {
  const b = buildingAt(town, p);
  if (b >= 0) return [{ op: 'unbuild', at: b }];
  for (const kind of TOWN_LINES) {
    const list = kind === 'street' ? town.streets : kind === 'lane' ? town.lanes : kind === 'wall' ? town.walls ?? [] : town.water;
    const at = list.findIndex(line => kind === 'water'
      ? pointInPolygon(p, line)
      : line.some((q, k) => k > 0 && segmentDistance(p, line[k - 1]!, q) <= Math.max(tol, 4)));
    if (at >= 0) return [{ op: 'unline', kind, at }];
  }
  const gate = town.gates.findIndex(g => Math.hypot(g.x - p.x, g.y - p.y) <= Math.max(tol, 4));
  return gate >= 0 ? [{ op: 'ungate', at: gate }] : [];
}

/** The line being drawn, drawn — once it has the points it needs (three for water, two for the rest). */
export function finishLine(hand: TownHand): { ops: TownOp[]; patch: Partial<TownHand> } {
  const kind = hand.tool as TownLine;
  if (!TOWN_LINES.includes(kind) || hand.draft.length < (kind === 'water' ? 3 : 2)) return { ops: [], patch: {} };
  return { ops: [{ op: 'line', kind, points: hand.draft }], patch: { draft: [] } };
}
