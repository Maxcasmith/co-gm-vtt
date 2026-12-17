// NPC tokens on the GM's page (docs/CO-GM.md, "NPC tokens"): a person dragged from Folders onto the open scene or
// settlement, and their token picked, moved, hidden and taken off there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { blankWorldForm, type Dungeon, type DungeonEntity, type GmNpcForm, type GmWorldListing, type TownMap } from 'shared';
import type { GmFight } from './useGmFight.ts';

const drawn = vi.hoisted(() => ({ input: null as null | { figures: { name: string; faded: boolean }[] }, at: [] as { x: number; y: number; r: number }[] }));
vi.mock('../townMap/drawTownMap.ts', async original => ({
  ...(await original<object>()),
  drawTownMap: (input: never) => { drawn.input = input; return { figures: drawn.at }; },
}));
// The real map draws on a <canvas> jsdom hasn't got: this one's camera has 50px cells, its corner at 100, 20.
vi.mock('../Canvas.tsx', () => ({ default: ({ gm }: { gm: { cameraRef?: { current: unknown } } }) => {
  if (gm.cameraRef) gm.cameraRef.current = { toScreen: (p: { x: number; y: number }) => ({ x: p.x * 50 + 100, y: p.y * 50 + 20 }), cellPx: () => 50 };
  return <div data-testid="map" />;
} }));
vi.mock('../TurnOrderBar.tsx', () => ({ default: () => null }));

import GmMap from './GmMap.tsx';
import GmTownCanvas from './GmTownCanvas.tsx';
import ArenaItemPanel from './ArenaItemPanel.tsx';
import WorldForm from './WorldForm.tsx';
import { hitItem } from './arenaGeometry.ts';
import { NPC_DRAG } from './npcDrag.ts';
import { TOWN_START, type TownHand } from './townPress.ts';

const dragged = (types: Record<string, string>) => ({ types: Object.keys(types), getData: (t: string) => types[t] ?? '' });
const NPC = dragged({ 'text/plain': 'npc/odile', [NPC_DRAG]: 'odile' });
const FOLDER = dragged({ 'text/plain': 'f:Act 1' });
/** jsdom's drag and pointer events carry no position. */
const fire = (el: Element, kind: 'drop' | 'pointerDown' | 'pointerMove' | 'pointerUp', x: number, y: number, dataTransfer?: object) => {
  const e = createEvent[kind](el, dataTransfer ? { dataTransfer } : {});
  for (const [k, v] of Object.entries({ clientX: x, clientY: y, button: 0, pointerId: 1 })) Object.defineProperty(e, k, { value: v });
  fireEvent(el, e);
};

describe('dropped on a scene', () => {
  const fight = { order: [], positions: {}, inFight: false, encounter: null, dead: new Set(), turn: null } as unknown as GmFight;
  const scene = { id: 'crypt', name: 'Crypt', width: 8, height: 8, cells: [], rooms: [], entities: [] } as unknown as Dungeon;
  it('stands them on the cell under the pointer; a folder or anything else is left alone', () => {
    const onNpc = vi.fn();
    render(<GmMap campaignId="c" fight={fight} map={scene} offTable={false} onPick={vi.fn()} cameraRef={{ current: null }} onNpc={onNpc} />);
    const map = screen.getByTestId('map');
    expect(fireEvent.dragOver(map, { dataTransfer: NPC })).toBe(false); // taken
    expect(fireEvent.dragOver(map, { dataTransfer: FOLDER })).toBe(true);
    fire(map, 'drop', 100 + 50 * 3 + 10, 20 + 50 * 2 + 49, NPC);
    fire(map, 'drop', 200, 200, FOLDER);
    expect(onNpc.mock.calls).toEqual([['odile', { gx: 3, gy: 2 }]]);
  });
});

describe('picked on a scene', () => {
  const token = { id: 't', type: 'npc', npc: 'odile', name: 'Odile Varn', x: 2, y: 2, discovered: true } as DungeonEntity;
  it('is on top of any prop in its cell', () => {
    const rug = { id: 'rug', type: 'object', name: 'Rug', x: 2, y: 2, discovered: true } as DungeonEntity;
    expect(hitItem([token, rug], { x: 2.5, y: 2.5 })?.id).toBe('t');
  });
  it('hides and goes, but is not renamed here', async () => {
    const user = userEvent.setup(), send = vi.fn();
    render(<ArenaItemPanel campaignId="c" platform="web" item={token} map={{ entities: [token] } as unknown as Dungeon} arenas={[]} send={send} />);
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Hidden' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(send.mock.calls).toEqual([[[{ op: 'update', id: 't', patch: { discovered: false } }]], [[{ op: 'remove', id: 't' }]]]);
  });
});

describe('their open form', () => {
  it('shows where they were last put, not where they were when it was opened', () => {
    const places = ['Crypt', 'Mill'].map(name => ({ kind: 'location', slug: name.toLowerCase(), name })) as GmWorldListing[];
    const form = { ...blankWorldForm('npc'), name: 'Odile Varn', foundAt: 'mill' } as GmNpcForm;
    const show = (foundAt?: string) => <WorldForm kind="npc" slug="odile" form={form} places={places} people={[{ kind: 'npc', slug: 'odile', name: 'Odile Varn', ...(foundAt ? { foundAt } : {}) }]} factions={[]} onChange={vi.fn()} />;
    const { rerender } = render(show('crypt'));
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Found at' }).value).toBe('crypt');
    rerender(show());
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Found at' }).value).toBe('');
  });
});

describe('in a settlement', () => {
  const people = [{ kind: 'npc', slug: 'odile', name: 'Odile Varn' }] as GmWorldListing[];
  const town = {
    slug: 'ferrytown', name: 'Ferrytown', tier: 'town', seed: 's', radius: 170, hubs: [], streets: [], lanes: [], water: [], gates: [],
    buildings: [{ x: 0, y: 0, w: 10, h: 8, a: 0 }, { x: 60, y: 0, w: 10, h: 8, a: 0, poi: 'well' }],
  } as unknown as TownMap;
  beforeEach(() => {
    drawn.at = []; drawn.input = null;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({}, { get: () => () => {}, set: () => true }) as never);
    HTMLCanvasElement.prototype.setPointerCapture = () => {};
  });
  afterEach(() => vi.restoreAllMocks());
  /** The map, and a page point for a town one: the canvas has no size here, so its centre is the page's corner. */
  function show(t: TownMap = town, hand: Partial<TownHand> = {}) {
    const onOps = vi.fn(), onResident = vi.fn(), setHand = vi.fn();
    render(<GmTownCanvas town={t} map={null} hand={{ ...TOWN_START, ...hand }} setHand={setHand} onOps={onOps} people={people} onResident={onResident} />);
    return { canvas: screen.getByLabelText('Town map'), onOps, onResident, setHand };
  }

  it('stands them in the street, or on a mark that is nobody’s place; on a building, puts them in it', () => {
    const { canvas, onOps, onResident } = show();
    fire(canvas, 'drop', 0, 0, NPC);
    expect(onResident.mock.calls).toEqual([[0, 'odile']]);
    expect(onOps).not.toHaveBeenCalled();
    fire(canvas, 'drop', 5000, 0, NPC);
    expect(onOps.mock.calls).toEqual([[[{ op: 'npc', npc: 'odile', x: expect.any(Number), y: 0 }]]]);
    expect(onResident).toHaveBeenCalledTimes(1);
  });

  it('draws them under their own name, faded while hidden; a click picks them, a drag moves them, Erase takes them off', () => {
    drawn.at = [{ x: 300, y: 300, r: 10 }];
    const there = { ...town, npcs: [{ slug: 'odile', x: 30, y: 30, hidden: true }] } as TownMap;
    const { canvas, onOps, setHand } = show(there);
    expect(drawn.input!.figures).toEqual([expect.objectContaining({ name: 'Odile Varn', faded: true })]);
    fire(canvas, 'pointerDown', 302, 300); fire(canvas, 'pointerMove', 303, 300); fire(canvas, 'pointerUp', 303, 300);
    expect(setHand).toHaveBeenLastCalledWith({ selected: null, npc: 'odile' });
    expect(onOps).not.toHaveBeenCalled();
    fire(canvas, 'pointerDown', 302, 300); fire(canvas, 'pointerMove', 900, 900); fire(canvas, 'pointerUp', 900, 900);
    expect(onOps).toHaveBeenLastCalledWith([expect.objectContaining({ op: 'npc', npc: 'odile' })]);
  });

  it('Erase on their token takes it off', () => {
    drawn.at = [{ x: 300, y: 300, r: 10 }];
    const { canvas, onOps } = show({ ...town, npcs: [{ slug: 'odile', x: 30, y: 30 }] } as TownMap, { tool: 'erase' });
    act(() => fire(canvas, 'pointerDown', 300, 300));
    expect(onOps).toHaveBeenCalledWith([{ op: 'unnpc', npc: 'odile' }]);
  });
});
