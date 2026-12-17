// The arena editor on the GM's page (docs/CO-GM.md, chunk 2b): tools, layers, palette, the selected item's panel, the
// arena library and uploads — each press on the map ending as the edit the server applies.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AI_GROUPS_OFF, type Dungeon } from 'shared';

type Handler = (...args: unknown[]) => void;
const sock = vi.hoisted(() => ({ handlers: new Map<string, Handler[]>(), sent: [] as { event: string; payload: unknown }[] }));
vi.mock('socket.io-client', () => ({ io: () => fakeSocket }));
const map = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('../Canvas.tsx', () => ({ default: (props: Record<string, unknown>) => { map.props = props; return null; } }));

import GmGamePage from './GmGamePage.tsx';
import { openTab } from './gmDockTesting.ts';
import { AppMetaProvider } from '../AppMetaContext.tsx';

const fakeSocket = {
  on: (event: string, fn: Handler) => { sock.handlers.set(event, [...(sock.handlers.get(event) ?? []), fn]); return fakeSocket; },
  off: () => fakeSocket,
  emit: (event: string, payload: unknown) => { sock.sent.push({ event, payload }); return fakeSocket; },
  connect: () => fakeSocket,
  close: () => {},
};
const serverSends = (event: string, ...args: unknown[]) => act(() => { for (const fn of sock.handlers.get(event) ?? []) fn(...args); });
const sentOf = (event: string) => sock.sent.filter(s => s.event === event).map(s => s.payload as { mapId?: string; ops?: unknown[] } & Record<string, unknown>);
let posts: { url: string; body: unknown }[] = [];

const hall = (extra: Partial<Dungeon> = {}): Dungeon => ({
  id: 'hall', name: 'Hall', width: 10, height: 8, cells: Array.from({ length: 8 }, () => new Array(10).fill(1)), rooms: [], positions: {},
  layers: [{ id: 'base', name: 'Base', tiles: {} }, { id: 'rugs', name: 'Rugs', tiles: {} }],
  entities: [{ id: 'crate', type: 'object', name: 'Crate', discovered: true, x: 2, y: 2, width: 1, height: 1, layerId: 'base', cover: 'half', transform: { x: 2, y: 2, w: 1, h: 1, rot: 0 } }],
  ...extra,
}) as Dungeon;

beforeEach(() => {
  sock.handlers.clear(); sock.sent = []; posts = []; map.props = null;
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)) });
    const body = url.endsWith('/api/config') ? { platform: 'desktop' }
      : url.endsWith('/party') ? []
      : url.endsWith('/gm/items') || url.endsWith('/boards') ? []
      : url.endsWith('/api/tilesets/manifest') ? { crypt: { stone: ['/api/tilesets/crypt/stone/a.png'], moss: ['/api/tilesets/crypt/moss/a.png'] } }
      : url.endsWith('/gm/palette') ? { props: [{ setting: 'fantasy', tone: 'standard', category: 'containers', noun: 'iron-crate', url: '/api/props/fantasy/standard/iron-crate/sprite_01.png', sizeXY: [1, 1], cover: 'half' }] }
      : url.endsWith('/gm/bosses') || url.endsWith('/gm/bosses/parties') ? []
      : url.endsWith('/gm/encounters') ? [{ id: 'ambush', name: 'Ambush at the ford', difficulty: 'high', units: 3 }]
      : url.endsWith('/gm/arenas') ? [{ id: 'pit', name: 'The Pit', width: 6, height: 6 }]
      : url.endsWith('/gm/tree') ? { folders: [], items: [{ key: 'scene/pit', kind: 'scene', id: 'pit', name: 'The Pit', folder: '' }] }
      : url.endsWith('/gm/arenas/pit') ? { ...hall({ id: 'pit', name: 'The Pit' }), entities: [{ id: 'p1', type: 'stairs', name: 'Pit Stairs', discovered: true, x: 1, y: 1 }] }
      : url.endsWith('/gm/uploads') && init?.method === 'POST' ? { file: 'new.webp', url: '/api/campaigns/vale/gm/uploads/new.webp', width: 4, height: 2 }
      : url.endsWith('/gm/uploads') ? [{ file: 'old.webp', url: '/api/campaigns/vale/gm/uploads/old.webp' }]
      : { ok: true };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const toCell = (x: number, y: number) => ({ x, y }); // the stand-in Canvas's client coords are cells
/** A press on the map at `from`, dragged to `to`, as the Canvas hands it to the editor. */
const press = (from: { x: number; y: number }, to = from) => act(() => {
  const gm = map.props!.gm as { edit: (at: { x: number; y: number }, toCell: (cx: number, cy: number) => { x: number; y: number }) => void };
  gm.edit(from, toCell);
  window.dispatchEvent(new MouseEvent('mousemove', { clientX: to.x, clientY: to.y }));
  window.dispatchEvent(new MouseEvent('mouseup', { clientX: to.x, clientY: to.y }));
});
async function openEditor(d = hall()) {
  render(<AppMetaProvider><GmGamePage campaignId="vale" /></AppMetaProvider>);
  serverSends('dungeon:loaded', d);
  await screen.findByRole('tab', { name: 'Scenes' });
  await openTab(userEvent, 'Scenes');
  return screen.getByRole('region', { name: 'Scene editor' });
}
const lastEdit = () => sentOf('gm:arena:edit').at(-1);

describe('the arena editor', () => {
  it("is its own tab, editing the Game's map while it's showing", async () => {
    const panel = await openEditor();
    expect(within(panel).getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');
    await openTab(userEvent, 'Game'); // Scenes behind it, in the same stack
    expect(screen.queryByRole('region', { name: 'Scene editor' })).not.toBeInTheDocument();
    expect(map.props!.gm).toMatchObject({ edit: undefined });
  });

  it('with no map on the table, the Scenes window starts one or opens one, as does the folder tree', async () => {
    render(<AppMetaProvider><GmGamePage campaignId="vale" /></AppMetaProvider>);
    await screen.findByRole('tab', { name: 'Scenes' });
    await openTab(userEvent, 'Scenes');
    const start = screen.getByRole('region', { name: 'Pick a scene' });
    expect(screen.queryByRole('region', { name: 'Scene library' })).toBeNull();
    await userEvent.click(await within(start).findByRole('button', { name: 'The Pit' }));
    expect(sentOf('gm:arena:open').at(-1)).toEqual({ arenaId: 'pit' });
    await userEvent.click(within(await screen.findByRole('treeitem', { name: 'The Pit, Scene' })).getByText('The Pit'));
    expect(sentOf('gm:arena:open').at(-1)).toEqual({ arenaId: 'pit' });
  });

  it('undoes the last edit with Ctrl+Z, but not while typing', async () => {
    await openEditor();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(sentOf('gm:arena:undo').at(-1)).toEqual({ mapId: 'hall' });
    const before = sentOf('gm:arena:undo').length;
    await userEvent.click(screen.getAllByRole('textbox')[0]!);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(sentOf('gm:arena:undo')).toHaveLength(before);
  });

  it('paints the picked tile where the GM drags, on the picked layer', async () => {
    const panel = await openEditor();
    await userEvent.click(within(panel).getByRole('button', { name: 'Paint' }));
    await userEvent.click(await within(panel).findByRole('button', { name: 'crypt: moss' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Rugs' }));
    press({ x: 1.5, y: 1.5 }, { x: 2.5, y: 1.5 });
    expect(lastEdit()).toEqual({ mapId: 'hall', ops: [{ op: 'paint', layerId: 'rugs', cells: [{ gx: 1, gy: 1 }, { gx: 2, gy: 1 }], tile: { theme: 'crypt', material: 'moss' } }] });
  });

  it('paints past the edges, where the scene grows to reach; erase stays on the map', async () => {
    const panel = await openEditor();
    await userEvent.click(within(panel).getByRole('button', { name: 'Paint' }));
    await userEvent.click(await within(panel).findByRole('button', { name: 'crypt: moss' }));
    press({ x: -0.5, y: 1.5 }, { x: 0.5, y: 1.5 });
    expect(lastEdit()?.ops).toEqual([expect.objectContaining({ op: 'paint', cells: [{ gx: -1, gy: 1 }, { gx: 0, gy: 1 }] })]);
    await userEvent.click(within(panel).getByRole('button', { name: 'Erase' }));
    press({ x: -0.5, y: 1.5 }, { x: 0.5, y: 1.5 });
    expect(lastEdit()?.ops).toEqual([expect.objectContaining({ op: 'erase', cells: [{ gx: 0, gy: 1 }] })]);
  });

  it('erases to make walls; a map with no layers yet paints on its base layer', async () => {
    const panel = await openEditor(hall({ layers: undefined }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Erase' }));
    press({ x: 4.5, y: 4.5 });
    expect(lastEdit()?.ops).toEqual([{ op: 'erase', layerId: 'base', cells: [{ gx: 4, gy: 4 }] }]);
  });

  it('places a prop from the palette by dragging its box, found by search', async () => {
    const panel = await openEditor();
    await userEvent.click(within(panel).getByRole('button', { name: 'Prop' }));
    await userEvent.type(within(panel).getByRole('searchbox', { name: 'Find a prop' }), 'crate');
    await userEvent.click(await within(panel).findByRole('button', { name: 'Iron Crate' }));
    press({ x: 5, y: 5 }, { x: 7, y: 6 });
    expect(lastEdit()?.ops).toEqual([{ op: 'place', entity: expect.objectContaining({ name: 'Iron Crate', cover: 'half', transform: { x: 5, y: 5, w: 2, h: 1, rot: 0 } }) }]);
  });

  it('Snap to grid, off to start, moves props onto the grid; R still turns the picked one after ticking it', async () => {
    const panel = await openEditor();
    const snap = within(panel).getByRole('checkbox', { name: 'Snap to grid' });
    expect(snap).not.toBeChecked();
    expect(within(panel).queryByText('Hold Shift for freehand')).toBeNull();
    await userEvent.click(snap);
    expect(within(panel).getByText('Hold Shift for freehand')).toBeInTheDocument();
    press({ x: 2.5, y: 2.5 }, { x: 4.8, y: 2.6 });
    expect(lastEdit()?.ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 4, y: 2, w: 1, h: 1, rot: 0 } } }]);
    await userEvent.keyboard('r');
    expect(lastEdit()?.ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 2, y: 2, w: 1, h: 1, rot: 90 } } }]);
    await userEvent.click(snap); // held per game: off again for the next test
  });

  it('selects an item and edits it in its panel: cover, then delete', async () => {
    const panel = await openEditor();
    press({ x: 2.5, y: 2.5 });
    const item = within(panel).getByRole('region', { name: 'Selected: Crate' });
    await userEvent.selectOptions(within(item).getByRole('combobox', { name: 'Cover' }), 'total');
    expect(lastEdit()?.ops).toEqual([{ op: 'update', id: 'crate', patch: { cover: 'total' } }]);
    await userEvent.click(within(item).getByRole('button', { name: 'Delete' }));
    expect(lastEdit()?.ops).toEqual([{ op: 'remove', id: 'crate' }]);
  });

  it('turns the picked prop a quarter with R (Shift+R back) or its turn buttons', async () => {
    const panel = await openEditor();
    press({ x: 2.5, y: 2.5 });
    await userEvent.keyboard('r');
    expect(lastEdit()?.ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 2, y: 2, w: 1, h: 1, rot: 90 } } }]);
    await userEvent.keyboard('{Shift>}R{/Shift}');
    expect(lastEdit()?.ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 2, y: 2, w: 1, h: 1, rot: 270 } } }]);
    await userEvent.click(within(panel).getByRole('button', { name: 'Turn right' }));
    expect(lastEdit()?.ops).toEqual([{ op: 'update', id: 'crate', patch: { transform: { x: 2, y: 2, w: 1, h: 1, rot: 90 } } }]);
  });

  it('removes the picked item with the Delete key, and then nothing is picked', async () => {
    const panel = await openEditor();
    press({ x: 2.5, y: 2.5 });
    expect(within(panel).getByRole('region', { name: 'Selected: Crate' })).toBeTruthy();
    await userEvent.keyboard('{Delete}');
    expect(lastEdit()?.ops).toEqual([{ op: 'remove', id: 'crate' }]);
    expect(within(panel).queryByRole('region', { name: 'Selected: Crate' })).toBeNull();
  });

  it('pairs stairs with stairs on this scene or another, and unpairs them', async () => {
    const stairs = (id: string, x: number, extra = {}) => ({ id, type: 'stairs', name: `Stairs ${id}`, discovered: true, x, y: 5, layerId: 'base', ...extra });
    const panel = await openEditor(hall({ entities: [stairs('s1', 5), stairs('s2', 7)] as Dungeon['entities'] }));
    press({ x: 5.5, y: 5.5 });
    const item = within(panel).getByRole('region', { name: 'Selected: Stairs s1' });
    await userEvent.selectOptions(within(item).getByRole('combobox', { name: 'Leads to scene' }), 'hall');
    await userEvent.selectOptions(within(item).getByRole('combobox', { name: 'Leads to stairs' }), 's2');
    await userEvent.click(within(item).getByRole('button', { name: 'Link' }));
    expect(lastEdit()?.ops).toEqual([{ op: 'linkStairs', id: 's1', toScene: 'hall', toId: 's2' }]);
    await userEvent.selectOptions(within(item).getByRole('combobox', { name: 'Leads to scene' }), 'pit');
    await userEvent.selectOptions(await within(item).findByRole('combobox', { name: 'Leads to stairs' }), 'p1');
    await userEvent.click(within(item).getByRole('button', { name: 'Link' }));
    expect(lastEdit()?.ops).toEqual([{ op: 'linkStairs', id: 's1', toScene: 'pit', toId: 'p1' }]);
  });

  it('shows where paired stairs lead, and unpairs them', async () => {
    const panel = await openEditor(hall({ entities: [{ id: 's1', type: 'stairs', name: 'Down', discovered: true, x: 5, y: 5, layerId: 'base', linkTo: 'p1', linkScene: 'pit' }] as Dungeon['entities'] }));
    press({ x: 5.5, y: 5.5 });
    const item = within(panel).getByRole('region', { name: 'Selected: Down' });
    expect(await within(item).findByText('Leads to Pit Stairs on The Pit')).toBeInTheDocument();
    await userEvent.click(within(item).getByRole('button', { name: 'Unlink' }));
    expect(lastEdit()?.ops).toEqual([{ op: 'unlinkStairs', id: 's1' }]);
  });

  it('adds, hides and locks layers', async () => {
    const panel = await openEditor();
    const layers = within(panel).getByRole('region', { name: 'Layers' });
    await userEvent.click(within(layers).getByRole('button', { name: 'Add Layer' }));
    expect(lastEdit()?.ops).toEqual([{ op: 'layer:add', id: expect.any(String), name: 'Layer 3' }]);
    await userEvent.click(within(layers).getByRole('button', { name: 'Hide Rugs' }));
    expect(lastEdit()?.ops).toEqual([{ op: 'layer:update', id: 'rugs', hidden: true }]);
    await userEvent.click(within(layers).getByRole('button', { name: 'Lock Base' }));
    expect(lastEdit()?.ops).toEqual([{ op: 'layer:update', id: 'base', locked: true }]);
  });

  it('a hidden layer\'s items are off the GM\'s map; the players still have them', async () => {
    await openEditor(hall({ layers: [{ id: 'base', name: 'Base', tiles: {}, hidden: true }] }));
    expect((map.props!.dungeon as Dungeon).entities.map(e => e.id)).toEqual([]);
  });

  it('places a light and sets how lit the map is', async () => {
    const panel = await openEditor();
    await userEvent.click(within(panel).getByRole('button', { name: 'Light' }));
    press({ x: 3.5, y: 3.5 });
    expect(lastEdit()?.ops).toEqual([{ op: 'light:add', light: { gx: 3, gy: 3, rangeFt: 20 } }]);
  });

  it('uploads an image into the game\'s folder and places it like a prop', async () => {
    const panel = await openEditor();
    await userEvent.click(within(panel).getByRole('button', { name: 'Image' }));
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'map.png', { type: 'image/png' });
    await userEvent.upload(within(panel).getByLabelText('Upload an image'), file);
    await waitFor(() => expect(posts.some(p => p.url.endsWith('/api/campaigns/vale/gm/uploads'))).toBe(true));
    await userEvent.click(await within(panel).findByRole('button', { name: 'new.webp' }));
    press({ x: 0, y: 0 }, { x: 10, y: 8 });
    expect(lastEdit()?.ops).toEqual([{ op: 'place', entity: expect.objectContaining({ spriteSrc: '/api/campaigns/vale/gm/uploads/new.webp', cover: 'none' }) }]);
  });

  it('makes a new library arena, edits it off the table, and goes back', async () => {
    const panel = await openEditor();
    const library = within(panel).getByRole('region', { name: 'Scene library' });
    await userEvent.clear(within(library).getByRole('textbox', { name: 'New scene name' }));
    await userEvent.type(within(library).getByRole('textbox', { name: 'New scene name' }), 'Bone Pit');
    await userEvent.click(within(library).getByRole('button', { name: 'New Scene' }));
    expect(sentOf('gm:arena:new').at(-1)).toEqual({ name: 'Bone Pit' });
    serverSends('gm:arena', hall({ id: 'pit2', name: 'Bone Pit' }));
    expect((map.props!.dungeon as Dungeon).id).toBe('pit2');
    await userEvent.click(within(panel).getByRole('button', { name: 'Erase' }));
    press({ x: 1.5, y: 1.5 });
    expect(lastEdit()?.mapId).toBe('pit2');
    await userEvent.click(within(panel).getByRole('button', { name: "Edit the Table's Map" }));
    expect((map.props!.dungeon as Dungeon).id).toBe('hall');
  });

  it('opens a saved arena from the folders, deletes the one open, and saves the table\'s map into the library', async () => {
    const panel = await openEditor();
    const library = within(panel).getByRole('region', { name: 'Scene library' });
    await userEvent.click(within(await screen.findByRole('treeitem', { name: 'The Pit, Scene' })).getByText('The Pit'));
    expect(sentOf('gm:arena:open').at(-1)).toEqual({ arenaId: 'pit' });
    serverSends('gm:arena', hall({ id: 'pit', name: 'The Pit' }));
    await userEvent.click(within(library).getByRole('button', { name: 'Delete The Pit' }));
    expect(sentOf('gm:arena:delete').at(-1)).toEqual({ arenaId: 'pit' });
    serverSends('gm:arena', null);
    await userEvent.click(within(library).getByRole('button', { name: 'Save Map as a Scene' }));
    expect(sentOf('gm:arena:save').at(-1)).toEqual({ mapId: 'hall', name: 'Hall' });
  });
});

describe('the AI helpers', () => {
  it('wait on the switch they need, and say which', async () => {
    const panel = await openEditor();
    const ai = within(panel).getByRole('region', { name: 'AI helpers' });
    expect(within(ai).getByRole('button', { name: 'Build Scene' })).toBeDisabled();
    expect(within(ai).getByRole('button', { name: 'Draw Prop' })).toBeDisabled();
    expect(within(ai).getByText(/switch on scenes/i)).toBeInTheDocument();
    expect(within(ai).getByText(/switch on props/i)).toBeInTheDocument();
  });

  it('build an arena and dress this map from a description; draw a prop and pick it to place', async () => {
    const panel = await openEditor();
    serverSends('gm:state', { ai: { ...AI_GROUPS_OFF, dungeons: true, images: true }, vdmTagged: false });
    const ai = within(panel).getByRole('region', { name: 'AI helpers' });
    await userEvent.type(within(ai).getByRole('textbox', { name: 'Describe the place' }), 'a ferry dock in fog');
    await userEvent.click(within(ai).getByRole('button', { name: 'Build Scene' }));
    expect(sentOf('gm:arena:ai:build').at(-1)).toEqual({ brief: 'a ferry dock in fog', width: 20, height: 15 });
    await userEvent.click(within(ai).getByRole('button', { name: 'Dress This Map' }));
    expect(sentOf('gm:arena:ai:dress').at(-1)).toEqual({ mapId: 'hall', brief: 'a ferry dock in fog' });

    await userEvent.type(within(ai).getByRole('textbox', { name: 'Prop name' }), 'Rope Coil');
    await userEvent.type(within(ai).getByRole('textbox', { name: 'What it looks like' }), 'a coil of tarred rope');
    await userEvent.selectOptions(within(ai).getByRole('combobox', { name: 'Kind' }), 'container');
    await userEvent.click(within(ai).getByRole('button', { name: 'Draw Prop' }));
    expect(sentOf('gm:arena:ai:prop').at(-1)).toEqual({ noun: 'Rope Coil', description: 'a coil of tarred rope', category: 'container', width: 1, height: 1 });
    const url = '/api/props/fantasy/standard/rope-coil/sprite_01.png';
    serverSends('gm:prop', { setting: 'fantasy', tone: 'standard', category: 'container', noun: 'rope-coil', url, sizeXY: [1, 1] });
    expect(within(panel).getByRole('button', { name: 'Prop' })).toHaveAttribute('aria-pressed', 'true');
    press({ x: 3, y: 3 }, { x: 4, y: 4 });
    expect(lastEdit()?.ops).toEqual([{ op: 'place', entity: expect.objectContaining({ spriteSrc: url }) }]);
  });
});

describe('starting a fight', () => {
  it('can start a saved encounter on a saved arena', async () => {
    render(<AppMetaProvider><GmGamePage campaignId="vale" /></AppMetaProvider>);
    await openTab(userEvent, 'Encounter Design');
    const run = await screen.findByRole('region', { name: 'Run an encounter' });
    await within(run).findByRole('option', { name: 'Ambush at the ford (3 creatures)' });
    await within(run).findByRole('option', { name: 'The Pit' });
    await userEvent.selectOptions(within(run).getByRole('combobox', { name: 'Encounter' }), 'ambush');
    await userEvent.selectOptions(within(run).getByRole('combobox', { name: 'Arena' }), 'pit');
    await userEvent.click(within(run).getByRole('button', { name: 'Start Encounter' }));
    expect(sentOf('gm:fight:start').at(-1)).toEqual({ picks: [{ encounterId: 'ambush', count: 1 }], arenaId: 'pit' });
  });
});

describe('NPC tokens', () => {
  it('a token changed by something done elsewhere shows on the open scene, and only on that one', async () => {
    render(<AppMetaProvider><GmGamePage campaignId="vale" /></AppMetaProvider>);
    await openTab(userEvent.setup(), 'Scenes');
    const pit = hall({ id: 'pit', name: 'The Pit', entities: [{ id: 't', type: 'npc', npc: 'odile', name: 'Odile Varn', x: 1, y: 1, discovered: true }] });
    serverSends('gm:arena', pit);
    await waitFor(() => expect(map.props?.dungeon).toMatchObject({ id: 'pit', entities: [{ name: 'Odile Varn' }] }));
    serverSends('gm:npcs:changed', { arena: { ...pit, id: 'another', entities: [] } });
    expect(map.props?.dungeon).toMatchObject({ id: 'pit', entities: [{ name: 'Odile Varn' }] });
    serverSends('gm:npcs:changed', { arena: { ...pit, entities: [] } });
    expect(map.props?.dungeon).toMatchObject({ id: 'pit', entities: [] });
  });
});
