// Prop drawing (canvas/drawProps.ts): a map's own props fitted to their grid footprint as before; a GM-placed prop or
// image (transform) drawn into exactly the box the GM dragged, turned by any angle (docs/CO-GM.md, chunk 2b).
import { describe, expect, it } from 'vitest';
import type { Dungeon, DungeonEntity } from 'shared';
import { drawPropSprite } from './drawProps.ts';
import { layeredTile } from './groundCache.ts';

function recorder() {
  const calls: [string, ...number[]][] = [];
  const ctx = new Proxy({}, {
    get: (_t, name: string) => (...args: unknown[]) => { calls.push([name, ...args.filter((a): a is number => typeof a === 'number')]); },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}
const img = { naturalWidth: 100, naturalHeight: 50, complete: true } as HTMLImageElement;
const entity = (extra: Partial<DungeonEntity>) => ({ id: 'p', type: 'object', name: 'p', discovered: true, x: 1, y: 2, ...extra }) as DungeonEntity;

describe('drawPropSprite', () => {
  it('a GM-placed prop fills the box it was dragged to, turned about its centre', () => {
    const { ctx, calls } = recorder();
    drawPropSprite(ctx, entity({ transform: { x: 1.5, y: 2, w: 3, h: 1, rot: 30 } }), img, 10, 5, 7);
    expect(calls).toContainEqual(['translate', 1.5 * 10 + 15 + 5, 2 * 10 + 5 + 7]);
    expect(calls).toContainEqual(['rotate', (30 * Math.PI) / 180]);
    expect(calls).toContainEqual(['drawImage', 0, 0, 100, 50, -15, -5, 30, 10]); // stretched to the box: what the GM drew
  });

  it('a map\'s own prop is still fitted inside its footprint at its own shape', () => {
    const { ctx, calls } = recorder();
    drawPropSprite(ctx, entity({ width: 2, height: 2 }), img, 10, 0, 0);
    expect(calls).toContainEqual(['translate', 20, 30]);
    expect(calls).toContainEqual(['drawImage', 0, 0, 100, 50, -10, -5, 20, 10]); // contain-fit, never stretched
  });
});

describe('layeredTile', () => {
  const d = (extra: Partial<Dungeon>) => ({ id: 'a', name: 'a', width: 2, height: 1, cells: [[1, 1]], rooms: [], entities: [], tilesetSlug: 'crypt', ...extra }) as Dungeon;

  it('reads the top layer\'s tile: its own tileset folder and material', () => {
    const map = d({ layers: [{ id: 'l1', name: 'l1', tiles: { '0,0': { theme: 'crypt', material: 'stone' } } }, { id: 'l2', name: 'l2', tiles: { '0,0': { theme: 'bog-shrine', material: 'moss' } } }] });
    expect(layeredTile(map, 0, 0)).toEqual({ pack: 'bog-shrine', material: 'moss' });
    expect(layeredTile(map, 0, 1)).toBeUndefined();
  });

  it('a tile with no folder of its own (a generated map turned into layers) uses the map\'s', () => {
    const map = d({ layers: [{ id: 'l1', name: 'l1', tiles: { '1,0': { theme: '', material: 'stone' } } }] });
    expect(layeredTile(map, 0, 1)).toEqual({ pack: 'crypt', material: 'stone' });
  });
});
