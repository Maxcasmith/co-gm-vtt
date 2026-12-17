// What a press on the map does with each editor tool (docs/CO-GM.md, chunk 2b): a gesture that follows the drag and
// ends as the ops the server applies.
import { describe, expect, it } from 'vitest';
import type { Dungeon } from 'shared';
import { endGesture, moveGesture, startGesture, type EditorState } from './arenaPress.ts';

const map = { id: 'm', name: 'm', width: 10, height: 8, cells: [], rooms: [], entities: [
  { id: 'crate', type: 'object', name: 'crate', discovered: true, x: 2, y: 2, width: 2, height: 1, layerId: 'base', transform: { x: 2, y: 2, w: 2, h: 1, rot: 0 } },
  { id: 'door1', type: 'door', name: 'door', discovered: true, x: 6, y: 1, layerId: 'base' },
], layers: [{ id: 'base', name: 'Base', tiles: {} }] } as unknown as Dungeon;
const state = (extra: Partial<EditorState>): EditorState => ({ tool: 'select', layerId: 'base', selectedId: null, tile: { theme: 'crypt', material: 'stone' }, prop: null, image: null, snap: false, ...extra });
const run = (s: EditorState, path: { x: number; y: number }[]) => {
  let g = startGesture(map, s, path[0]!);
  for (const p of path.slice(1)) g = moveGesture(g, p);
  return endGesture(g);
};

describe('paint and erase', () => {
  it('paints every cell the stroke crosses, in one op', () => {
    const { ops } = run(state({ tool: 'paint' }), [{ x: 1.5, y: 1.5 }, { x: 2.5, y: 1.5 }, { x: 2.6, y: 1.6 }, { x: 2.5, y: 2.5 }]);
    expect(ops).toEqual([{ op: 'paint', layerId: 'base', cells: [{ gx: 1, gy: 1 }, { gx: 2, gy: 1 }, { gx: 2, gy: 2 }], tile: { theme: 'crypt', material: 'stone' } }]);
  });
  it('erases the same way, and skips cells off the map', () => {
    const { ops } = run(state({ tool: 'erase' }), [{ x: 9.5, y: 0.5 }, { x: 10.5, y: 0.5 }]);
    expect(ops).toEqual([{ op: 'erase', layerId: 'base', cells: [{ gx: 9, gy: 0 }] }]);
  });
  it('paints nothing with no tile picked', () => {
    expect(run(state({ tool: 'paint', tile: null }), [{ x: 1, y: 1 }]).ops).toEqual([]);
  });
});

describe('props and images', () => {
  const crate = { setting: 'fantasy', tone: 'standard', category: 'containers', noun: 'iron-crate', url: '/api/props/fantasy/standard/iron-crate/sprite_01.png', sizeXY: [1, 1] as [number, number], cover: 'half' as const, emission: 0 };

  it('a dragged box places the picked prop at exactly that box, with its cover', () => {
    const { ops, selectedId } = run(state({ tool: 'prop', prop: crate }), [{ x: 1, y: 1 }, { x: 3.5, y: 2 }]);
    expect(ops).toEqual([{ op: 'place', entity: expect.objectContaining({ type: 'object', name: 'Iron Crate', layerId: 'base', spriteSrc: crate.url, cover: 'half', transform: { x: 1, y: 1, w: 2.5, h: 1, rot: 0 } }) }]);
    expect(selectedId).toBe((ops[0] as { entity: { id: string } }).entity.id); // what was just placed is selected
  });
  it('an image is a flat prop (walk and see across it)', () => {
    const { ops } = run(state({ tool: 'image', image: { file: 'a.webp', url: '/api/campaigns/g/gm/uploads/a.webp', width: 10, height: 5 } }), [{ x: 0, y: 0 }, { x: 10, y: 8 }]);
    expect(ops[0]).toMatchObject({ op: 'place', entity: { cover: 'none', spriteSrc: '/api/campaigns/g/gm/uploads/a.webp', transform: { x: 0, y: 0, w: 10, h: 8, rot: 0 } } });
  });
  it('places nothing with nothing picked', () => {
    expect(run(state({ tool: 'prop' }), [{ x: 1, y: 1 }, { x: 2, y: 2 }]).ops).toEqual([]);
  });
});

describe('click tools', () => {
  it('a door, a hidden trap, a chest and stairs go on the clicked cell', () => {
    const at = [{ x: 4.4, y: 5.7 }];
    expect(run(state({ tool: 'door' }), at).ops[0]).toMatchObject({ op: 'place', entity: { type: 'door', x: 4, y: 5, doorState: 'closed' } });
    expect(run(state({ tool: 'trap' }), at).ops[0]).toMatchObject({ op: 'place', entity: { type: 'trap', x: 4, y: 5, discovered: false, trap: { save: { ability: 'dex' } } } });
    expect(run(state({ tool: 'loot' }), at).ops[0]).toMatchObject({ op: 'place', entity: { type: 'loot', x: 4, y: 5, contents: [] } });
    expect(run(state({ tool: 'stairs' }), at).ops[0]).toMatchObject({ op: 'place', entity: { type: 'stairs', x: 4, y: 5 } });
  });
  it('a light goes on the clicked cell', () => {
    expect(run(state({ tool: 'light' }), [{ x: 3.2, y: 1.9 }]).ops).toEqual([{ op: 'light:add', light: { gx: 3, gy: 1, rangeFt: 20 } }]);
  });
});

describe('select', () => {
  it('a click picks the item under it, or clears the pick on empty floor', () => {
    expect(run(state({}), [{ x: 2.5, y: 2.5 }])).toEqual({ ops: [], selectedId: 'crate' });
    expect(run(state({ selectedId: 'crate' }), [{ x: 8, y: 7 }])).toEqual({ ops: [], selectedId: null });
  });
  it('drags an item to move it', () => {
    const { ops } = run(state({}), [{ x: 2.5, y: 2.5 }, { x: 5, y: 4 }]);
    expect(ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 4.5, y: 3.5, w: 2, h: 1, rot: 0 } } }]);
  });
  it('drags the selected item\'s corner to resize it', () => {
    const { ops } = run(state({ selectedId: 'crate' }), [{ x: 4, y: 3 }, { x: 5, y: 4 }]);
    expect(ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 2, y: 2, w: 3, h: 2, rot: 0 } } }]);
  });
  it('moves a grid item (a door) cell to cell', () => {
    const { ops } = run(state({}), [{ x: 6.5, y: 1.5 }, { x: 8.4, y: 3.6 }]);
    expect(ops).toEqual([{ op: 'update', id: 'door1', patch: { x: 8, y: 3 } }]);
  });
  it('leaves items on a locked layer alone', () => {
    const locked = { ...map, layers: [{ id: 'base', name: 'Base', tiles: {}, locked: true }] } as Dungeon;
    let g = startGesture(locked, state({}), { x: 2.5, y: 2.5 });
    g = moveGesture(g, { x: 5, y: 4 });
    expect(endGesture(g).ops).toEqual([]);
  });
});

describe('snap to grid', () => {
  const image = { file: 'a.webp', url: '/a.webp', width: 1, height: 1 };
  const drawing = state({ tool: 'image', image, snap: true });
  const off = { ...map, entities: [{ ...map.entities[0]!, transform: { x: 2.3, y: 2.3, w: 2, h: 1, rot: 0 } }, map.entities[1]!] } as Dungeon;

  it('draws over whole cells, the preview as it will land; Shift at the release draws freehand', () => {
    let g = moveGesture(startGesture(map, drawing, { x: 1.4, y: 1.6 }), { x: 3.2, y: 2.1 });
    expect(g.preview).toEqual({ box: { x: 1, y: 1, w: 3, h: 2, rot: 0 } });
    expect(endGesture(g).ops[0]).toMatchObject({ entity: { transform: { x: 1, y: 1, w: 3, h: 2, rot: 0 } } });
    g = moveGesture(g, { x: 3.4, y: 2.6 }, true);
    expect(g.preview).toEqual({ box: { x: 1.4, y: 1.6, w: 2, h: 1, rot: 0 } });
    expect(endGesture(g).ops[0]).toMatchObject({ entity: { transform: { x: 1.4, y: 1.6, w: 2, h: 1, rot: 0 } } });
  });
  it('moves a prop onto the grid, or freely with Shift; a click leaves it where it is', () => {
    const start = startGesture(off, state({ snap: true }), { x: 3, y: 2.8 });
    expect(endGesture(moveGesture(start, { x: 4.1, y: 2.8 })).ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 3, y: 2, w: 2, h: 1, rot: 0 } } }]);
    expect(endGesture(moveGesture(start, { x: 4.1, y: 2.8 }, true)).ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 3.4, y: 2.3, w: 2, h: 1, rot: 0 } } }]);
    const click = moveGesture(start, { x: 3.01, y: 2.8 });
    expect(click.preview).toEqual({ item: { id: 'crate', box: { x: 2.3, y: 2.3, w: 2, h: 1, rot: 0 } } });
    expect(endGesture(click).ops).toEqual([]);
  });
  it('previews a grid item (a door) on the cell it will land on', () => {
    const g = moveGesture(startGesture(map, state({ snap: true }), { x: 6.9, y: 1.5 }), { x: 8.1, y: 3.6 });
    expect(g.preview).toEqual({ item: { id: 'door1', box: { x: 8, y: 3, w: 1, h: 1, rot: 0 } } });
    expect(endGesture(g).ops).toEqual([{ op: 'update', id: 'door1', patch: { x: 8, y: 3 } }]);
  });
});

it('moveGesture gives a preview to draw while the drag goes on', () => {
  const g = moveGesture(startGesture(map, state({ tool: 'prop', prop: { setting: 's', tone: 't', category: 'c', noun: 'n', url: '/api/props/s/t/n/sprite_01.png', sizeXY: [1, 1] } }), { x: 1, y: 1 }), { x: 2, y: 3 });
  expect(g.preview).toEqual({ box: { x: 1, y: 1, w: 1, h: 2, rot: 0 } });
});
