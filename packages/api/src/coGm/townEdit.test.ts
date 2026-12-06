// The GM draws a town (docs/CO-GM.md, chunk 4b): buildings placed, moved, turned and taken away like props; streets,
// lanes, walls and water drawn as lines; gates and points of interest; places put in buildings. Each batch lands whole
// or is refused whole.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AI_GROUPS_OFF, townGrid, townPointOf, type GmPlaceForm, type Hex, type TownOp } from 'shared';
import { deleteCampaign, readTownMap, readWorldMap, updateTownMap, writeWorldMeta } from '@/storage.ts';
import { saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { editTown, undoTown } from '@/coGm/townEdit.ts';

const SLUG = '__test-gm-town-edit__';
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (name: string): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '' });
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);
const edit = (...ops: TownOp[]) => editTown(SLUG, 'ferrytown', ops);
const town = async () => (await readTownMap(SLUG, 'ferrytown'))!;
const box = (x: number, y: number) => ({ x, y, w: 10, h: 8, a: 0 });

beforeEach(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Town Edit', campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  for (const n of ['Marrow Vale', 'Ferrytown', 'The Low Ferry', 'Old Mill']) await saveWorld(SLUG, 'location', { form: place(n) });
  await editWorldMap(SLUG, [
    { op: 'paint', hexes: [hex(0, 0), hex(1, 0), hex(2, 0)], terrain: 'plains' },
    { op: 'road', hexes: [hex(2, 0)], on: true },
    { op: 'pin', slug: 'ferrytown', hex: hex(1, 0), kind: 'settlement' },
    { op: 'pin', slug: 'marrow-vale', hex: hex(0, 0), kind: 'region' },
  ]);
});
afterEach(async () => { await deleteCampaign(SLUG); });

describe('drawing a town', () => {
  it('starts the town blank the first time it is edited, gates and all', async () => {
    await edit({ op: 'building', box: box(0, 0) });
    const t = await town();
    expect(t.buildings).toEqual([box(0, 0)]);
    expect(t.gates.map(g => g.toward)).toEqual(['east']);
  });

  it('moves, turns and takes away buildings', async () => {
    await edit({ op: 'building', box: box(0, 0) }, { op: 'building', box: box(30, 0) });
    await edit({ op: 'building', at: 0, box: { x: 5, y: 5, w: 12, h: 6, a: 0.5 } });
    expect((await town()).buildings[0]).toMatchObject({ x: 5, y: 5, w: 12, h: 6, a: 0.5 });
    await edit({ op: 'unbuild', at: 0 });
    expect((await town()).buildings).toEqual([box(30, 0)]);
    // Each batch bumps the town's revision, so what's cached from its shapes is drawn again.
    expect((await town()).rev).toBe(3);
  });

  it('draws and erases streets, lanes, walls and water, and names the streets', async () => {
    await edit(
      { op: 'line', kind: 'street', points: [{ x: -50, y: 0 }, { x: 50, y: 0 }] },
      { op: 'line', kind: 'lane', points: [{ x: 0, y: 0 }, { x: 0, y: 40 }] },
      { op: 'line', kind: 'wall', points: [{ x: -80, y: -80 }, { x: 80, y: -80 }] },
      { op: 'line', kind: 'water', points: [{ x: 60, y: 60 }, { x: 90, y: 60 }, { x: 90, y: 90 }] },
      { op: 'building', box: box(10, 10) },
    );
    let t = await town();
    expect(t.streets).toHaveLength(1);
    expect(t.lanes).toHaveLength(1);
    expect(t.walls).toHaveLength(1);
    expect(t.water).toHaveLength(1);
    expect(t.ways?.map(w => w.name.length > 0)).toEqual([true, true]);
    expect(t.buildings[0]!.no).toBe(1);
    // Drawing more keeps the names a street already has.
    const name = t.ways![0]!.name;
    await edit({ op: 'line', kind: 'lane', points: [{ x: 20, y: 0 }, { x: 20, y: -40 }] });
    t = await town();
    expect(t.ways![0]!.name).toBe(name);
    await edit({ op: 'unline', kind: 'lane', at: 0 }, { op: 'unline', kind: 'water', at: 0 });
    t = await town();
    expect(t.lanes).toHaveLength(1);
    expect(t.water).toEqual([]);
  });

  it('adds, moves and removes gates, and puts points of interest in the street', async () => {
    await edit({ op: 'gate', x: 0, y: -100, toward: 'north' });
    await edit({ op: 'gate', at: 1, x: 0, y: -120, toward: 'the hill road' }, { op: 'poi', mark: 'well', x: 4, y: 4 });
    let t = await town();
    expect(t.gates[1]).toEqual({ x: 0, y: -120, toward: 'the hill road' });
    expect(t.buildings[0]).toMatchObject({ x: 4, y: 4, poi: 'well' });
    await edit({ op: 'ungate', at: 0 });
    t = await town();
    expect(t.gates.map(g => g.toward)).toEqual(['the hill road']);
  });

  it('puts a place in a building, pinning it inside the town, and moves it if put in another', async () => {
    await edit({ op: 'building', box: box(0, 0) }, { op: 'building', box: box(30, 0) }, { op: 'assign', at: 0, place: 'the-low-ferry' });
    expect((await town()).buildings[0]!.place).toBe('the-low-ferry');
    const pinned = (await readWorldMap(SLUG))!.locations['the-low-ferry']!;
    expect(pinned).toMatchObject({ parent: 'ferrytown', kind: 'site', hex: hex(1, 0) });
    await edit({ op: 'assign', at: 1, place: 'the-low-ferry' });
    let t = await town();
    expect(t.buildings[0]!.place).toBeUndefined();
    expect(t.buildings[1]!.place).toBe('the-low-ferry');
    await edit({ op: 'assign', at: 1, place: null });
    t = await town();
    expect(t.buildings[1]!.place).toBeUndefined();
  });

  it('clears everything but the gates', async () => {
    await edit({ op: 'building', box: box(0, 0) }, { op: 'line', kind: 'street', points: [{ x: 0, y: 0 }, { x: 9, y: 0 }] });
    await edit({ op: 'clear' });
    const t = await town();
    expect(t.buildings).toEqual([]);
    expect(t.streets).toEqual([]);
    expect(t.gates).toHaveLength(1);
  });

  it('moves a token off a building drawn on top of it, and keeps the others where they stand', async () => {
    await edit({ op: 'line', kind: 'street', points: [{ x: -40, y: 0 }, { x: 40, y: 0 }] });
    const before = townGrid(await town());
    const cellAt = (p: { x: number; y: number }) => {
      for (let gy = 0; gy < before.cells.length; gy++) for (let gx = 0; gx < before.cells[gy]!.length; gx++) {
        const c = townPointOf(before, { gx, gy });
        if (Math.hypot(c.x - p.x, c.y - p.y) < 2) return { gx, gy };
      }
      throw new Error('no cell');
    };
    await updateTownMap(SLUG, 'ferrytown', async t => ({ ...t!, positions: { Aria: cellAt({ x: 0, y: 0 }), Bram: cellAt({ x: 30, y: 0 }) } }));
    // A wall far out grows the grid, so every cell index shifts — tokens must stay put on the ground.
    await edit({ op: 'building', box: { x: 0, y: 0, w: 12, h: 12, a: 0 } }, { op: 'line', kind: 'wall', points: [{ x: -200, y: -200 }, { x: -190, y: -200 }] });
    const t = await town();
    const after = townGrid(t);
    const at = (name: string) => townPointOf(after, t.positions![name]!);
    expect(after.cells[t.positions!.Aria!.gy]![t.positions!.Aria!.gx]).toBe(1);
    // Off the floor: onto open ground or the new building's door.
    expect(Math.hypot(at('Aria').x, at('Aria').y)).toBeGreaterThan(1);
    expect(Math.hypot(at('Bram').x - 30, at('Bram').y)).toBeLessThan(2);
  });
});

describe('undo (Ctrl+Z)', () => {
  it('puts the town back as it stood before each edit, newest first; a refused edit is not one', async () => {
    await edit({ op: 'building', box: box(0, 0) });
    await edit({ op: 'building', box: box(30, 0) });
    await refusal(edit({ op: 'unbuild', at: 9 }));
    await edit({ op: 'clear' });
    await undoTown(SLUG, 'ferrytown');
    expect((await town()).buildings).toEqual([box(0, 0), box(30, 0)]);
    await undoTown(SLUG, 'ferrytown');
    expect((await town()).buildings).toEqual([box(0, 0)]);
    expect((await town()).rev).toBe(5); // an undo is a new revision, so what's cached is drawn again
  });
});

describe('what the GM is told no', () => {
  it('refuses a bad batch whole, leaving the town as it was', async () => {
    await edit({ op: 'line', kind: 'water', points: [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }] });
    const no = (...ops: TownOp[]) => refusal(edit(...ops));
    expect(await no({ op: 'building', box: box(0, 0) })).toBe("A building can't stand in the water");
    expect(await no({ op: 'building', box: { x: 50, y: 50, w: 0, h: 5, a: 0 } })).toBe("That isn't a building's size");
    expect(await no({ op: 'building', at: 3, box: box(50, 50) })).toBe('No such building');
    expect(await no({ op: 'unbuild', at: 0 })).toBe('No such building');
    expect(await no({ op: 'line', kind: 'street', points: [{ x: 0, y: 0 }] })).toBe('A line needs two points');
    expect(await no({ op: 'line', kind: 'water', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] })).toBe('Water needs three points');
    expect(await no({ op: 'unline', kind: 'lane', at: 0 })).toBe('No such line');
    expect(await no({ op: 'ungate', at: 4 })).toBe('No such gate');
    expect(await no({ op: 'building', box: box(50, 50) }, { op: 'assign', at: 0, place: 'nowhere' })).toBe('No such place: nowhere');
    expect(await no({ op: 'building', box: box(50, 50) }, { op: 'assign', at: 0, place: 'marrow-vale' })).toBe("That place isn't in this town");
    expect(await no({ op: 'nonsense' } as never)).toBe("That isn't a town change");
    expect(await no()).toBe('Nothing to change');
    expect((await town()).buildings).toEqual([]);
    expect((await readWorldMap(SLUG))!.locations.nowhere).toBeUndefined();
  });

  it('refuses a place that is not a town', async () => {
    expect(await refusal(editTown(SLUG, 'marrow-vale', [{ op: 'clear' }]))).toBe("Marrow Vale isn't a town on the map");
    expect(await refusal(editTown(SLUG, 'old-mill', [{ op: 'clear' }]))).toBe("old-mill isn't a town on the map");
  });
});
