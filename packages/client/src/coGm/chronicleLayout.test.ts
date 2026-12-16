// The Chronicle graph's hand-rolled layout: linked pages settle near each other, unlinked ones apart, nothing on top of
// anything else, and the same graph lays out the same way each time.
import { describe, expect, it } from 'vitest';
import { fitView, layoutGraph, panView, viewBox, zoomView } from './chronicleLayout.ts';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const NODES = ['a', 'b', 'c', 'd', 'e', 'f'].map((key, i) => ({ key, group: i < 3 ? 'npc' : 'location' }));
// Two little clusters: a-b-c and d-e-f, joined by nothing.
const EDGES = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'c' }, { from: 'd', to: 'e' }, { from: 'e', to: 'f' }, { from: 'd', to: 'f' }];

describe('the graph layout', () => {
  it('keeps linked pages closer than unlinked ones, and none on top of another', () => {
    const at = layoutGraph(NODES, EDGES, { width: 800, height: 600 });
    const within = dist(at.get('a')!, at.get('b')!);
    const across = dist(at.get('a')!, at.get('e')!);
    expect(within).toBeLessThan(across);
    for (const n of NODES) for (const m of NODES) if (n !== m) expect(dist(at.get(n.key)!, at.get(m.key)!)).toBeGreaterThan(10);
  });

  it('lays out the same graph the same way', () => {
    expect([...layoutGraph(NODES, EDGES, { width: 800, height: 600 })]).toEqual([...layoutGraph(NODES, EDGES, { width: 800, height: 600 })]);
  });

  it('ignores a link to a page not in the graph', () => {
    expect(() => layoutGraph(NODES, [...EDGES, { from: 'a', to: 'gone' }], { width: 800, height: 600 })).not.toThrow();
  });

  it('frames every point', () => {
    expect(viewBox(fitView([{ x: 0, y: 0 }, { x: 100, y: 50 }], 10))).toBe('-10 -10 120 70');
    expect(viewBox(fitView([]))).toBe('0 0 100 100');
  });
});

describe('panning and zooming the graph', () => {
  const fitted = { x: 0, y: 0, w: 800, h: 600 };

  it('zooms round the point under the cursor, which stays put', () => {
    const at = { x: 200, y: 150 };
    const v = zoomView(fitted, at, 0.5, fitted);
    expect(v).toEqual({ x: 100, y: 75, w: 400, h: 300 });
    // The cursor's point sits at the same fraction of the view before and after.
    expect((at.x - v.x) / v.w).toBeCloseTo((at.x - fitted.x) / fitted.w);
  });

  it('stops zooming in past an eighth of the whole, and out past four times it', () => {
    let v = fitted;
    for (let i = 0; i < 40; i++) v = zoomView(v, { x: 400, y: 300 }, 0.5, fitted);
    expect(v.w).toBe(100);
    for (let i = 0; i < 40; i++) v = zoomView(v, { x: 400, y: 300 }, 2, fitted);
    expect(v.w).toBe(3200);
  });

  it('follows a drag: the graph moves with the pointer', () => {
    expect(panView(fitted, 30, -10)).toEqual({ x: -30, y: 10, w: 800, h: 600 });
  });
});
