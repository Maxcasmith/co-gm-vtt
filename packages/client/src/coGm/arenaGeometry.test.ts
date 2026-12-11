// The arena editor's geometry (docs/CO-GM.md, chunk 2b): boxes dragged out, items hit and grabbed, and the drag that
// moves, turns or resizes them — all in cells, fractions allowed.
import { describe, expect, it } from 'vitest';
import type { DungeonEntity } from 'shared';
import { boxFromDrag, cellsInRect, dragTransform, handleAt, hitItem, ROTATE_HANDLE_OFFSET, quarterTurn } from './arenaGeometry.ts';

const item = (id: string, extra: Partial<DungeonEntity>) => ({ id, type: 'object', name: id, discovered: true, x: 0, y: 0, ...extra }) as DungeonEntity;

describe('boxFromDrag', () => {
  it('is the box between where the drag started and ended, whichever way it went', () => {
    expect(boxFromDrag({ x: 4.5, y: 3 }, { x: 2, y: 1.25 })).toEqual({ x: 2, y: 1.25, w: 2.5, h: 1.75, rot: 0 });
  });
  it('a click with no drag places one cell\'s worth', () => {
    expect(boxFromDrag({ x: 2.3, y: 1.7 }, { x: 2.3, y: 1.7 })).toEqual({ x: 1.8, y: 1.2, w: 1, h: 1, rot: 0 });
  });
});

describe('cellsInRect', () => {
  it('lists every cell between two cells, inclusive', () => {
    expect(cellsInRect({ gx: 2, gy: 1 }, { gx: 1, gy: 2 })).toEqual([{ gx: 1, gy: 1 }, { gx: 2, gy: 1 }, { gx: 1, gy: 2 }, { gx: 2, gy: 2 }]);
  });
});

describe('hitItem', () => {
  const rug = item('rug', { transform: { x: 1, y: 1, w: 4, h: 4, rot: 0 } });
  const crate = item('crate', { transform: { x: 2, y: 2, w: 1, h: 1, rot: 0 } });
  const door = item('door', { type: 'door', x: 8, y: 8 });
  const plank = item('plank', { transform: { x: 0, y: 5, w: 4, h: 0.5, rot: 90 } }); // centre (2, 5.25), turned upright

  it('picks the topmost item under the point (drawn last)', () => {
    expect(hitItem([rug, crate], { x: 2.5, y: 2.5 })?.id).toBe('crate');
    expect(hitItem([rug, crate], { x: 4, y: 4 })?.id).toBe('rug');
  });
  it('reads a turned box as turned', () => {
    expect(hitItem([plank], { x: 2.1, y: 6.5 })?.id).toBe('plank');
    expect(hitItem([plank], { x: 0.5, y: 5.25 })).toBeUndefined();
  });
  it('reads a grid item by its cells; skips creatures; misses empty floor', () => {
    expect(hitItem([door], { x: 8.5, y: 8.5 })?.id).toBe('door');
    expect(hitItem([item('z', { type: 'creature', x: 3, y: 3 })], { x: 3.5, y: 3.5 })).toBeUndefined();
    expect(hitItem([rug], { x: 9, y: 9 })).toBeUndefined();
  });
});

describe('handles', () => {
  const t = { x: 2, y: 2, w: 2, h: 1, rot: 0 };
  it('finds a corner, the turn handle above the top edge, or the body', () => {
    expect(handleAt(t, { x: 4, y: 3 }, 0.2)).toBe('se');
    expect(handleAt(t, { x: 2, y: 2 }, 0.2)).toBe('nw');
    expect(handleAt(t, { x: 3, y: 2 - ROTATE_HANDLE_OFFSET }, 0.2)).toBe('rotate');
    expect(handleAt(t, { x: 3, y: 2.5 }, 0.2)).toBe('move');
    expect(handleAt(t, { x: 9, y: 9 }, 0.2)).toBeNull();
  });
});

describe('dragTransform', () => {
  const t = { x: 2, y: 2, w: 2, h: 1, rot: 0 };
  it('moves by the drag', () => {
    expect(dragTransform(t, 'move', { x: 3, y: 2.5 }, { x: 4.5, y: 3 })).toEqual({ ...t, x: 3.5, y: 2.5 });
  });
  it('resizes from a corner, the opposite corner staying put', () => {
    expect(dragTransform(t, 'se', { x: 4, y: 3 }, { x: 5, y: 4 })).toEqual({ x: 2, y: 2, w: 3, h: 2, rot: 0 });
    expect(dragTransform(t, 'nw', { x: 2, y: 2 }, { x: 1, y: 1.5 })).toEqual({ x: 1, y: 1.5, w: 3, h: 1.5, rot: 0 });
  });
  it('turns to face the pointer, about the centre (0° when straight up)', () => {
    const turned = dragTransform(t, 'rotate', { x: 3, y: 1 }, { x: 5, y: 2.5 }); // straight right of the centre (3, 2.5)
    expect(turned.rot).toBeCloseTo(90);
    expect({ x: turned.x, y: turned.y, w: turned.w, h: turned.h }).toEqual({ x: 2, y: 2, w: 2, h: 1 });
  });
  it('never shrinks a box past a quarter cell', () => {
    expect(dragTransform(t, 'se', { x: 4, y: 3 }, { x: 0, y: 0 })).toMatchObject({ w: 0.25, h: 0.25 });
  });
});

const grid = { id: 'b', type: 'object', name: 'Bench', discovered: true, x: 1, y: 1, width: 2, height: 1 } as DungeonEntity;

describe('quarterTurn', () => {
  it('turns a grid prop and swaps its sides, wrapping past 0', () => {
    expect(quarterTurn(grid, 1)).toEqual({ rotation: 90, width: 1, height: 2 });
    expect(quarterTurn(grid, -1)).toEqual({ rotation: 270, width: 1, height: 2 });
  });
  it('turns a free box about its centre', () => {
    expect(quarterTurn({ ...grid, transform: { x: 1, y: 1, w: 2, h: 1, rot: 300 } }, 1)).toEqual({ transform: { x: 1, y: 1, w: 2, h: 1, rot: 30 } });
  });
});
