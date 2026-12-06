// The GM's arena model (docs/CO-GM.md, chunk 2b): layers of painted tiles and freely placed items, compiled into
// what every rule already reads — `cells` (no tile = wall) and each item's grid footprint.
import { describe, expect, it } from 'vitest';
import { compileArena, coveredCells, footprintOf, topTile, type ArenaLayer, type Dungeon } from 'shared';

const stone = { theme: 'crypt', material: 'stone' };
const moss = { theme: 'crypt', material: 'moss' };
const layer = (id: string, tiles: Record<string, typeof stone>, extra: Partial<ArenaLayer> = {}): ArenaLayer => ({ id, name: id, tiles, ...extra });
const arena = (layers: ArenaLayer[], entities: Dungeon['entities'] = []): Dungeon =>
  ({ id: 'a', name: 'Arena', width: 4, height: 3, cells: [], rooms: [], entities, layers, arena: true }) as Dungeon;
const sorted = (cells: { gx: number; gy: number }[]) => cells.map(c => `${c.gx},${c.gy}`).sort();

describe('tiles', () => {
  it('a cell with a tile on any layer is floor; with none it is a wall', () => {
    const d = compileArena(arena([layer('l1', { '0,0': stone, '1,0': stone }), layer('l2', { '2,2': moss })]));
    expect(d.cells).toEqual([[1, 1, 0, 0], [0, 0, 0, 0], [0, 0, 1, 0]]);
  });

  it('the top layer\'s tile is the one drawn and read', () => {
    const layers = [layer('l1', { '1,1': stone }), layer('l2', { '1,1': moss })];
    expect(topTile(layers, 1, 1)).toEqual(moss);
    expect(topTile(layers, 0, 0)).toBeUndefined();
  });

  it('a hidden layer still counts: hiding is the GM\'s view only', () => {
    const d = compileArena(arena([layer('l1', { '0,0': stone }, { hidden: true })]));
    expect(d.cells[0]![0]).toBe(1);
    expect(topTile(d.layers!, 0, 0)).toEqual(stone);
  });

  it('gives the arena one room over its whole size when it has none, so fights can place everyone', () => {
    const d = compileArena(arena([layer('l1', { '0,0': stone })]));
    expect(d.rooms).toEqual([expect.objectContaining({ x: 0, y: 0, width: 4, height: 3 })]);
  });
});

describe('free transforms', () => {
  it('an unturned box on the grid covers exactly its cells', () => {
    expect(sorted(coveredCells({ x: 1, y: 0, w: 2, h: 1, rot: 0 }))).toEqual(['1,0', '2,0']);
  });

  it('a box covering a cell at least halfway takes it; less than half does not', () => {
    // x 0.5..2.25: cell 0 half covered (taken), cell 1 whole, cell 2 a quarter (not taken)
    expect(sorted(coveredCells({ x: 0.5, y: 0, w: 1.75, h: 1, rot: 0 }))).toEqual(['0,0', '1,0']);
  });

  it('turning a 1x2 box a quarter turn makes it 2x1 about its centre', () => {
    // centre (1, 1.5) → turned, it spans x 0..2, y 1..2
    expect(sorted(coveredCells({ x: 0.5, y: 0.5, w: 1, h: 2, rot: 90 }))).toEqual(['0,1', '1,1']);
  });

  it('a box too small to cover half of any cell still takes the cell its centre is in', () => {
    expect(sorted(coveredCells({ x: 2.1, y: 1.1, w: 0.3, h: 0.3, rot: 0 }))).toEqual(['2,1']);
  });

  it('the footprint is the grid rectangle round the cells it takes', () => {
    expect(footprintOf({ x: 0.5, y: 0, w: 1.75, h: 1, rot: 0 })).toEqual({ x: 0, y: 0, width: 2, height: 1 });
  });

  it('compiling writes each transformed item\'s footprint where every rule reads it', () => {
    const crate = { id: 'c', type: 'object', name: 'crate', discovered: true, x: 0, y: 0, transform: { x: 1, y: 1, w: 2, h: 1, rot: 0 } } as Dungeon['entities'][number];
    const door = { id: 'd', type: 'door', name: 'door', discovered: true, x: 3, y: 0 } as Dungeon['entities'][number];
    const d = compileArena(arena([layer('l1', {})], [crate, door]));
    expect(d.entities[0]).toMatchObject({ x: 1, y: 1, width: 2, height: 1 });
    expect(d.entities[1]).toMatchObject({ x: 3, y: 0 }); // no transform: left as placed
  });
});
