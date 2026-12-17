import { describe, expect, it } from 'vitest';
import type { TownMap } from 'shared';
import { dragTo, endDrag, finishLine, fromProp, startDrag, tapTown, toProp, type TownHand } from './townPress.ts';

const town: TownMap = {
  slug: 'ferrytown', name: 'Ferrytown', tier: 'town', seed: 's', radius: 170, hubs: [],
  streets: [[{ x: -50, y: 20 }, { x: 50, y: 20 }]], lanes: [], walls: [], water: [[{ x: 60, y: 60 }, { x: 90, y: 60 }, { x: 90, y: 90 }]],
  buildings: [{ x: 0, y: 0, w: 10, h: 8, a: 0 }, { x: 30, y: 0, w: 6, h: 6, a: Math.PI / 2, place: 'mill' }],
  gates: [{ x: 0, y: -160, toward: 'north' }],
};
const hand = (patch: Partial<TownHand> = {}): TownHand => ({ tool: 'select', selected: null, npc: null, draft: [], mark: 'well', toward: '', ...patch });
const TOL = 1;

describe('town boxes and the arena handles', () => {
  it('turn a building into an arena box and back', () => {
    const b = { x: 30, y: 0, w: 6, h: 4, a: Math.PI / 2 };
    const p = toProp(b);
    expect(p.rot).toBeCloseTo(90);
    const back = fromProp(p);
    expect(back.x).toBeCloseTo(30); expect(back.y).toBeCloseTo(0); expect(back.w).toBeCloseTo(6); expect(back.a).toBeCloseTo(Math.PI / 2);
  });
});

describe('dragging', () => {
  it('draws a new building from a drag, or a house-sized one from a click', () => {
    let d = startDrag(town, hand({ tool: 'building' }), { x: 100, y: 100 }, TOL)!;
    d = dragTo(town, d, { x: 112, y: 106 });
    expect(endDrag(d)).toEqual([{ op: 'building', box: { x: 106, y: 103, w: 12, h: 6, a: 0 } }]);
    const click = startDrag(town, hand({ tool: 'building' }), { x: 100, y: 100 }, TOL)!;
    expect(endDrag(click)).toEqual([{ op: 'building', box: { x: 100, y: 100, w: 10, h: 8, a: 0 } }]);
  });

  it('moves the building under the pointer, and selects it', () => {
    let d = startDrag(town, hand(), { x: 1, y: 1 }, TOL)!;
    expect(d.at).toBe(0);
    d = dragTo(town, d, { x: 6, y: 4 });
    const [op] = endDrag(d);
    expect(op).toMatchObject({ op: 'building', at: 0, box: { w: 10, h: 8 } });
    expect((op as { box: { x: number } }).box.x).toBeCloseTo(5);
  });

  it('resizes a selected building from its corner', () => {
    let d = startDrag(town, hand({ selected: 0 }), { x: 5, y: 4 }, TOL)!;
    expect(d.handle).toBe('se');
    d = dragTo(town, d, { x: 9, y: 4 });
    const box = (endDrag(d)[0] as { box: { w: number; h: number } }).box;
    expect(box.w).toBeCloseTo(14);
    expect(box.h).toBeCloseTo(8);
  });

  it('leaves an empty press to the camera, and a press that never moved changes nothing', () => {
    expect(startDrag(town, hand(), { x: 200, y: 200 }, TOL)).toBeNull();
    expect(startDrag(town, hand({ tool: 'gate' }), { x: 0, y: 0 }, TOL)).toBeNull();
    expect(endDrag(startDrag(town, hand(), { x: 1, y: 1 }, TOL)!)).toEqual([]);
  });
});

describe('tapping', () => {
  it('selects a building, or nothing', () => {
    expect(tapTown(town, hand(), { x: 30, y: 1 }, TOL).patch).toEqual({ selected: 1 });
    expect(tapTown(town, hand({ selected: 1 }), { x: 200, y: 0 }, TOL).patch).toEqual({ selected: null });
  });

  it('adds points to a line, and finishing it draws it', () => {
    let h = hand({ tool: 'lane' });
    h = { ...h, ...tapTown(town, h, { x: 0, y: 0 }, TOL).patch };
    h = { ...h, ...tapTown(town, h, { x: 0, y: 30 }, TOL).patch };
    expect(h.draft).toHaveLength(2);
    expect(finishLine(h)).toEqual({ ops: [{ op: 'line', kind: 'lane', points: [{ x: 0, y: 0 }, { x: 0, y: 30 }] }], patch: { draft: [] } });
    expect(finishLine(hand({ tool: 'lane', draft: [{ x: 0, y: 0 }] })).ops).toEqual([]);
  });

  it('a click on a point already laid finishes the line; on the only point, it adds nothing', () => {
    const two = hand({ tool: 'street', draft: [{ x: 0, y: 0 }, { x: 0, y: 30 }] });
    expect(tapTown(town, two, { x: 0.5, y: 30 }, TOL)).toEqual({ ops: [{ op: 'line', kind: 'street', points: two.draft }], patch: { draft: [] } });
    expect(tapTown(town, hand({ tool: 'street', draft: [{ x: 0, y: 0 }] }), { x: 0, y: 0 }, TOL)).toEqual({ ops: [], patch: {} });
  });

  it('puts a gate down facing out from the centre, or as the GM names it, and a point of interest', () => {
    expect(tapTown(town, hand({ tool: 'gate' }), { x: 150, y: 0 }, TOL).ops).toEqual([{ op: 'gate', x: 150, y: 0, toward: 'east' }]);
    expect(tapTown(town, hand({ tool: 'gate', toward: 'the coast road' }), { x: 150, y: 0 }, TOL).ops[0]).toMatchObject({ toward: 'the coast road' });
    expect(tapTown(town, hand({ tool: 'poi', mark: 'bell' }), { x: 3, y: 30 }, TOL).ops).toEqual([{ op: 'poi', mark: 'bell', x: 3, y: 30 }]);
  });

  it('erases what is under the pointer: a building, a line, water, a gate', () => {
    const erase = (x: number, y: number) => tapTown(town, hand({ tool: 'erase' }), { x, y }, TOL).ops;
    expect(erase(30, 0)).toEqual([{ op: 'unbuild', at: 1 }]);
    expect(erase(-20, 21)).toEqual([{ op: 'unline', kind: 'street', at: 0 }]);
    expect(erase(85, 70)).toEqual([{ op: 'unline', kind: 'water', at: 0 }]);
    expect(erase(1, -159)).toEqual([{ op: 'ungate', at: 0 }]);
    expect(erase(-150, -100)).toEqual([]);
  });

  it('a click on a building deselects the one picked before it when erasing', () => {
    expect(tapTown(town, hand({ tool: 'erase', selected: 0 }), { x: 0, y: 0 }, TOL).patch).toEqual({ selected: null });
  });
});
