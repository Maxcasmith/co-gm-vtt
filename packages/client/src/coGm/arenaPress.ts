import type { ArenaCell, ArenaOp, ArenaTile, Dungeon, DungeonEntity, GmPaletteProp, GmUpload, PropTransform } from 'shared';
import { boxFromDrag, boxOf, dragTransform, handleAt, hitItem, snapBoxFromDrag, snapTransform, type Handle, type Pt } from './arenaGeometry.ts';

// What a press on the map does with each arena editor tool (docs/CO-GM.md, chunk 2b): startGesture on the press,
// moveGesture as it drags (with a preview to draw), endGesture on release — the ops for the server, and what's selected.

export type ArenaTool = 'select' | 'paint' | 'erase' | 'prop' | 'image' | 'light' | 'door' | 'trap' | 'loot' | 'stairs';

export interface EditorState {
  tool: ArenaTool;
  layerId: string;
  selectedId: string | null;
  tile: ArenaTile | null;
  prop: GmPaletteProp | null;
  image: GmUpload | null;
  /** Snap to grid: props and images are drawn, moved, resized and turned on the grid, unless Shift is held. */
  snap: boolean;
}

export type Preview = { box: PropTransform } | { cells: ArenaCell[] } | { item: { id: string; box: PropTransform } };

export interface Gesture {
  map: Dungeon;
  state: EditorState;
  start: Pt;
  last: Pt;
  cells: ArenaCell[];
  target: { item: DungeonEntity; handle: Handle; locked: boolean } | null;
  preview: Preview | null;
  /** Shift was held at the last move: freehand, whatever `state.snap` says. */
  free: boolean;
}

/** A press that moves less than this is a click. */
const CLICK = 0.05;
/** How close, in cells, a press must be to grab a selected item's handle. */
const HANDLE_TOL = 0.25;
const LIGHT_FT = 20;

const cellOf = (p: Pt): ArenaCell => ({ gx: Math.floor(p.x), gy: Math.floor(p.y) });
const onMap = (map: Dungeon, c: ArenaCell) => c.gx >= 0 && c.gy >= 0 && c.gx < map.width && c.gy < map.height;
const titled = (noun: string) => noun.replace(/[-_]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
const layerOf = (map: Dungeon, e: DungeonEntity) => map.layers?.find(l => l.id === e.layerId) ?? map.layers?.[0];

/** Cells under the stroke from `a` to `b`, sampled every quarter cell so a fast drag leaves no gaps. */
/** The cells a drag crosses. Paint reaches past the edges (the scene grows to fit, api coGm/arenaFit.ts); erase stays on the map. */
function strokeCells(map: Dungeon, a: Pt, b: Pt, into: ArenaCell[], anywhere = false): ArenaCell[] {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 4));
  const out = [...into];
  for (let i = 0; i <= steps; i++) {
    const c = cellOf({ x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps });
    if ((anywhere || onMap(map, c)) && !out.some(o => o.gx === c.gx && o.gy === c.gy)) out.push(c);
  }
  return out;
}

const hasMoved = ({ start, last }: Gesture) => Math.abs(last.x - start.x) >= CLICK || Math.abs(last.y - start.y) >= CLICK;
const snaps = (g: Gesture) => g.state.snap && !g.free;

/** The box a prop or image is being drawn in. */
const drawnBox = (g: Gesture) => (snaps(g) ? snapBoxFromDrag : boxFromDrag)(g.start, g.last);

/** Where the drag has `target`'s box now. A press that hasn't moved leaves it be, off the grid or not. */
function draggedBox(g: Gesture, { item, handle }: NonNullable<Gesture['target']>): PropTransform {
  const box = boxOf(item);
  if (!snaps(g)) return dragTransform(box, handle, g.start, g.last);
  if (!hasMoved(g)) return box;
  if (item.transform) return snapTransform(box, handle, g.start, g.last);
  // A grid item only ever moves, cell to cell (endGesture).
  const from = cellOf(g.start), to = cellOf(g.last);
  return { ...box, x: box.x + to.gx - from.gx, y: box.y + to.gy - from.gy };
}

export function startGesture(map: Dungeon, state: EditorState, at: Pt): Gesture {
  const g: Gesture = { map, state, start: at, last: at, cells: [], target: null, preview: null, free: false };
  if (state.tool === 'paint' || state.tool === 'erase') {
    g.cells = strokeCells(map, at, at, [], state.tool === 'paint');
    g.preview = { cells: g.cells };
  } else if (state.tool === 'select') {
    const selected = state.selectedId ? map.entities.find(e => e.id === state.selectedId) : undefined;
    const handle = selected && handleAt(boxOf(selected), at, HANDLE_TOL);
    // Items on a hidden layer are out of the GM's view, so out of reach too.
    const shown = map.entities.filter(e => !layerOf(map, e)?.hidden);
    const item = handle ? selected : hitItem(shown, at);
    if (item) g.target = { item, handle: handle || 'move', locked: !!layerOf(map, item)?.locked };
  }
  return g;
}

/** `free`: Shift is held, so nothing snaps. */
export function moveGesture(g: Gesture, at: Pt, free = false): Gesture {
  const next: Gesture = { ...g, last: at, free };
  const { tool } = g.state;
  if (tool === 'paint' || tool === 'erase') {
    next.cells = strokeCells(g.map, g.last, at, g.cells, tool === 'paint');
    next.preview = { cells: next.cells };
  } else if (tool === 'prop' || tool === 'image') {
    next.preview = { box: drawnBox(next) };
  } else if (tool === 'select' && g.target && !g.target.locked) {
    next.preview = { item: { id: g.target.item.id, box: draggedBox(next, g.target) } };
  }
  return next;
}

function place(g: Gesture, entity: Omit<DungeonEntity, 'id' | 'discovered' | 'layerId'> & Partial<DungeonEntity>): { ops: ArenaOp[]; selectedId: string } {
  const id = crypto.randomUUID();
  return { ops: [{ op: 'place', entity: { id, discovered: true, layerId: g.state.layerId, ...entity } as DungeonEntity }], selectedId: id };
}

/** A trap as placed: hidden, a Dexterity save against 2d6 piercing, half on a save. The GM changes it in its panel. */
const NEW_TRAP: NonNullable<DungeonEntity['trap']> = {
  kind: 'damage', disarmDC: 15, save: { ability: 'dex', dc: 13, halfOnSave: true },
  effects: [{ type: 'damage', damageType: 'Piercing', scaling: { mode: 'spell-slot', base: '2d6', tiers: [] } }],
} as NonNullable<DungeonEntity['trap']>;

export function endGesture(g: Gesture): { ops: ArenaOp[]; selectedId: string | null } {
  const { state, map, start, last } = g;
  const keep = { ops: [] as ArenaOp[], selectedId: state.selectedId };
  const cell = cellOf(start);
  switch (state.tool) {
    case 'paint':
      if (!state.tile || !g.cells.length) return keep;
      return { ...keep, ops: [{ op: 'paint', layerId: state.layerId, cells: g.cells, tile: state.tile }] };
    case 'erase':
      return g.cells.length ? { ...keep, ops: [{ op: 'erase', layerId: state.layerId, cells: g.cells }] } : keep;
    case 'prop':
      if (!state.prop) return keep;
      return place(g, { type: 'object', name: titled(state.prop.noun), x: 0, y: 0, spriteSrc: state.prop.url, transform: drawnBox(g),
        ...(state.prop.cover ? { cover: state.prop.cover } : {}), ...(state.prop.emission ? { emission: state.prop.emission } : {}) });
    case 'image':
      if (!state.image) return keep;
      return place(g, { type: 'object', name: 'Image', x: 0, y: 0, cover: 'none', spriteSrc: state.image.url, transform: drawnBox(g) });
    case 'door': return onMap(map, cell) ? place(g, { type: 'door', name: 'Door', x: cell.gx, y: cell.gy, doorState: 'closed' }) : keep;
    case 'trap': return onMap(map, cell) ? place(g, { type: 'trap', name: 'Trap', x: cell.gx, y: cell.gy, discovered: false, hideDC: 15, trap: NEW_TRAP }) : keep;
    case 'loot': return onMap(map, cell) ? place(g, { type: 'loot', name: 'Chest', x: cell.gx, y: cell.gy, contents: [] }) : keep;
    case 'stairs': return onMap(map, cell) ? place(g, { type: 'stairs', name: 'Stairs', x: cell.gx, y: cell.gy }) : keep;
    case 'light':
      return onMap(map, cell) ? { ...keep, ops: [{ op: 'light:add', light: { gx: cell.gx, gy: cell.gy, rangeFt: LIGHT_FT } }] } : keep;
    case 'select': {
      const t = g.target;
      if (!hasMoved(g)) return { ops: [], selectedId: t?.item.id ?? null };
      if (!t || t.locked) return { ops: [], selectedId: t?.item.id ?? state.selectedId };
      if (t.item.transform) return { ops: [{ op: 'update', id: t.item.id, patch: { transform: draggedBox(g, t) } }], selectedId: t.item.id };
      // A grid item (a door, a map's own prop) moves cell to cell.
      const to = cellOf(last);
      return { ops: [{ op: 'update', id: t.item.id, patch: { x: t.item.x + to.gx - cell.gx, y: t.item.y + to.gy - cell.gy } }], selectedId: t.item.id };
    }
  }
}
