// Scenes sized by what's drawn (arenaFit.ts): during a fight the left and top edges hold still.
import { describe, expect, it } from 'vitest';
import type { Dungeon } from 'shared';
import { fitArena } from './arenaFit.ts';

const map = (tiles: string[], extra: Partial<Dungeon> = {}): Dungeon => ({
  id: 'm', name: 'm', width: 4, height: 4, cells: [], rooms: [{ id: 'arena', name: 'm', x: 0, y: 0, width: 4, height: 4 }], entities: [],
  layers: [{ id: 'base', name: 'Base', tiles: Object.fromEntries(tiles.map(k => [k, { theme: 't', material: 'm' }])) }], ...extra,
} as Dungeon);

describe('fitArena', () => {
  it('an empty scene is 0×0', () => {
    const d = map([]);
    fitArena(d, false);
    expect(d).toMatchObject({ width: 0, height: 0 });
  });

  it('shifts everything when it grows left or up, tokens too', () => {
    const d = map(['-1,0', '2,3'], { positions: { Aria: { gx: 2, gy: 3 } } });
    fitArena(d, false);
    expect(d).toMatchObject({ width: 4, height: 4, shifted: { x: 1, y: 0 }, positions: { Aria: { gx: 3, gy: 3 } } });
    expect(d.rooms[0]).toMatchObject({ x: 0, y: 0, width: 4, height: 4 });
  });

  it('during a fight refuses to grow left or up, and keeps an emptied left or top edge', () => {
    expect(() => fitArena(map(['-1,0']), true)).toThrow(/during a fight/);
    const d = map(['2,2']);
    fitArena(d, true);
    expect(d).toMatchObject({ width: 3, height: 3 });
    expect(d.shifted).toBeUndefined();
  });
});
