// The GM's world map editor (docs/CO-GM.md, chunk 4a): a click on a hex paints, erases, draws a road, pins a place or
// moves the party, by the tool in hand; the panel sets the temperature, seeds land, clears, and asks the AI for places.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorldMapState } from 'shared';
import { useWorldMapEditor } from './useWorldMapEditor.ts';
import WorldMapEditor from './WorldMapEditor.tsx';

const MAP: WorldMapState = {
  seed: 's', blank: true, painted: { '0,0': 'plains' }, roads: [], groupHexes: { blue: { q: 0, r: 0 } },
  locations: {
    'marrow-vale': { name: 'Marrow Vale', hex: { q: 0, r: 0 }, kind: 'settlement', known: false, revealed: false, aliases: [] },
    // Inside the settlement: its town map's, never the world map's.
    'bell-post': { name: 'Bell Post', hex: { q: 0, r: 0 }, kind: 'site', parent: 'marrow-vale', known: false, revealed: false, aliases: [] },
  },
  climate: { coldC: -10, hotC: 25 },
  events: { blue: { kind: 'hostile', actor: 'a band of reivers', motive: 'they want the toll money', outcome: 'ambush' } as never },
};
const PLACES = [
  { kind: 'location', slug: 'marrow-vale', name: 'Marrow Vale' }, { kind: 'location', slug: 'the-low-ferry', name: 'The Low Ferry' },
  { kind: 'location', slug: 'bell-post', name: 'Bell Post', in: 'marrow-vale' }, { kind: 'location', slug: 'mill-loft', name: 'Mill Loft', in: 'bell-post' },
];
let calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const json = url.endsWith('/gm/settlements') ? [{ slug: 'ashford', name: 'Ashford', pinned: false }, { slug: 'marrow-vale', name: 'Marrow Vale', pinned: true }]
      : url.endsWith('/gm/world/location') && method === 'GET' ? PLACES
      : url.endsWith('/gm/world/location/marrow-vale') ? { kind: 'location', slug: 'marrow-vale', form: { name: 'Marrow Vale', description: 'Reeds.', kind: 'vale', in: '', people: [], dmNotes: '' }, notes: '' }
        : url.endsWith('/gm/world/ai') ? { forms: [{ name: 'Reedmouth', description: '', kind: 'village', in: 'marrow-vale', people: [], dmNotes: '' }, { name: 'Gull Rock', description: '', kind: 'rock', in: 'marrow-vale', people: [], dmNotes: '' }] }
          : url.endsWith('/gm/world/location') && method === 'POST' ? { slug: String(body?.form?.name).toLowerCase().replace(/ /g, '-') }
            : {};
    return Promise.resolve(new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('a click on a hex', () => {
  it('paints with the brush, erases, and draws or lifts a road', () => {
    const send = vi.fn();
    const { result } = renderHook(() => useWorldMapEditor(send));
    act(() => result.current.set({ tool: 'paint', terrain: 'forest', brush: 1 }));
    act(() => result.current.onHex({ q: 2, r: 2 }));
    const [[event, { ops }]] = send.mock.calls as [[string, { ops: { op: string; hexes: unknown[]; terrain: string }[] }]];
    expect(event).toBe('gm:world:edit');
    expect(ops[0]).toMatchObject({ op: 'paint', terrain: 'forest' });
    expect(ops[0]!.hexes).toHaveLength(7);
    act(() => result.current.set({ tool: 'erase', brush: 0 }));
    act(() => result.current.onHex({ q: 2, r: 2 }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'erase', hexes: [{ q: 2, r: 2 }] }] });
    act(() => result.current.set({ tool: 'road' }));
    act(() => result.current.onHex({ q: 1, r: 0 }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'road', hexes: [{ q: 1, r: 0 }], on: true }] });
    act(() => result.current.set({ tool: 'unroad' }));
    act(() => result.current.onHex({ q: 1, r: 0 }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'road', hexes: [{ q: 1, r: 0 }], on: false }] });
  });

  it('pins the place in hand, and moves the party', () => {
    const send = vi.fn();
    const { result } = renderHook(() => useWorldMapEditor(send));
    act(() => result.current.set({ tool: 'poi', poi: 'the-low-ferry', settlement: 'ashford', revealed: true }));
    act(() => result.current.onHex({ q: 1, r: 1 }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'pin', slug: 'the-low-ferry', hex: { q: 1, r: 1 }, kind: 'site', revealed: true }] });
    act(() => result.current.set({ tool: 'settlement' }));
    act(() => result.current.onHex({ q: 2, r: 1 }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'pin', slug: 'ashford', hex: { q: 2, r: 1 }, kind: 'settlement' }] });
    act(() => result.current.set({ tool: 'party', track: 'blue' }));
    act(() => result.current.onHex({ q: 3, r: 1 }));
    expect(send).toHaveBeenLastCalledWith('gm:party:move', { track: 'blue', to: { hex: { q: 3, r: 1 } } });
  });

  it('moves the party into a town with a click on its hex', () => {
    const send = vi.fn();
    const map = { ...MAP, locations: { ...MAP.locations, ferrytown: { name: 'Ferrytown', hex: { q: 3, r: 1 }, kind: 'settlement' as const, known: false, revealed: false, aliases: [] } } };
    const { result } = renderHook(() => useWorldMapEditor(send, map));
    act(() => result.current.set({ tool: 'party', track: 'blue' }));
    act(() => result.current.onHex({ q: 3, r: 1 }));
    expect(send).toHaveBeenLastCalledWith('gm:party:move', { track: 'blue', to: { place: 'ferrytown' } });
  });

  it('does nothing with a place tool and no place picked', () => {
    const send = vi.fn();
    const { result } = renderHook(() => useWorldMapEditor(send));
    act(() => result.current.set({ tool: 'poi', poi: '' }));
    act(() => result.current.onHex({ q: 1, r: 1 }));
    expect(send).not.toHaveBeenCalled();
    PLACES.pop();
  });

  it('a held sweep paints on, but never drags a pin or the party along', () => {
    const send = vi.fn();
    const { result } = renderHook(() => useWorldMapEditor(send));
    act(() => result.current.set({ tool: 'paint', terrain: 'hills', brush: 0 }));
    act(() => result.current.onHex({ q: 4, r: 0 }, true));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'paint', hexes: [{ q: 4, r: 0 }], terrain: 'hills' }] });
    send.mockClear();
    act(() => result.current.set({ tool: 'poi', poi: 'the-low-ferry' }));
    act(() => result.current.onHex({ q: 1, r: 1 }, true));
    act(() => result.current.set({ tool: 'party', track: 'blue' }));
    act(() => result.current.onHex({ q: 3, r: 1 }, true));
    expect(send).not.toHaveBeenCalled();
  });

  it('undo puts the last stroke back, one stroke at a time', () => {
    const send = vi.fn();
    const map = { ...MAP, painted: { '1,0': 'forest' as const }, roads: ['5,5'] };
    const { result } = renderHook(() => useWorldMapEditor(send, map));
    act(() => result.current.set({ tool: 'road' }));
    act(() => result.current.onHex({ q: 5, r: 5 }));
    act(() => result.current.onHex({ q: 6, r: 5 }, true));
    act(() => result.current.set({ tool: 'paint', terrain: 'hills', brush: 0 }));
    act(() => result.current.onHex({ q: 0, r: 0 }));
    act(() => result.current.onHex({ q: 1, r: 0 }, true));
    act(() => result.current.onHex({ q: 0, r: 0 }, true));
    act(() => result.current.undo());
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [
      { op: 'erase', hexes: [{ q: 0, r: 0 }] },
      { op: 'paint', hexes: [{ q: 1, r: 0 }], terrain: 'forest' },
    ] });
    act(() => result.current.undo());
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [
      { op: 'road', hexes: [{ q: 5, r: 5 }], on: true },
      { op: 'road', hexes: [{ q: 6, r: 5 }], on: false },
    ] });
    send.mockClear();
    act(() => result.current.undo());
    expect(send).not.toHaveBeenCalled();
  });
});

describe('the panel', () => {
  const show = (send = vi.fn(), aiOn = false, map: WorldMapState | null = MAP) => {
    function Harness() {
      const editor = useWorldMapEditor(send);
      return <WorldMapEditor campaignId="vale" platform="web" map={map} editor={editor} aiOn={aiOn} tracks={['blue']} scenes={[{ id: 'crypt', name: 'Crypt' }]} send={send} />;
    }
    render(<Harness />);
    return send;
  };

  it('has the tools as icon buttons: Settlements picks from the settlements, Points of Interest from the rest — never what is inside a settlement', async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByRole('toolbar', { name: 'Tool' }).querySelectorAll('.gm-icon-tool')).toHaveLength(7);
    await user.click(screen.getByRole('button', { name: 'Settlements' }));
    await screen.findByRole('option', { name: 'Ashford' });
    const options = (name: string) => [...screen.getByRole('combobox', { name }).querySelectorAll('option')].map(o => o.textContent);
    expect(options('Settlement')).toEqual(['Pick a settlement', 'Ashford', 'Marrow Vale (on the map)']);
    await user.click(screen.getByRole('button', { name: 'Points of Interest' }));
    expect(options('Point of interest')).toEqual(['Pick a point of interest', 'The Low Ferry']);
    expect(screen.queryByLabelText('Kind')).toBeNull();
    expect(screen.getByRole('list', { name: 'On the map' })).toHaveTextContent('Marrow Vale (Settlement)');
    expect(screen.getByRole('list', { name: 'On the map' })).not.toHaveTextContent('Bell Post');
  });

  it('writes a new point of interest by hand, then puts it in hand to pin', async () => {
    const user = userEvent.setup();
    const send = show();
    await user.click(screen.getByRole('button', { name: 'Points of Interest' }));
    await user.click(screen.getByRole('button', { name: 'New Point of Interest' }));
    const form = screen.getByRole('region', { name: 'New point of interest' });
    expect(within(form).queryByLabelText('Inside')).toBeNull();
    await user.type(within(form).getByLabelText('Name'), 'Gull Rock');
    // The server lists it once it's saved.
    PLACES.push({ kind: 'location', slug: 'gull-rock', name: 'Gull Rock' });
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Point of interest' }) as HTMLSelectElement).value).toBe('gull-rock'));
    expect(calls.find(c => c.method === 'POST' && c.url.endsWith('/gm/world/location'))!.body).toMatchObject({ form: { name: 'Gull Rock', in: '' } });
    expect(send).not.toHaveBeenCalled();
  });

  it('links a scene to a place on the map, and unlinks it', async () => {
    const user = userEvent.setup();
    const send = show();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Scene at Marrow Vale' }), 'crypt');
    expect(send).toHaveBeenLastCalledWith('gm:scene:link', { place: 'marrow-vale', sceneId: 'crypt' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Scene at Marrow Vale' }), '');
    expect(send).toHaveBeenLastCalledWith('gm:scene:link', { place: 'marrow-vale', sceneId: null });
  });

  it('sets the temperature range, seeds land, clears, and starts a blank map', async () => {
    const user = userEvent.setup();
    const send = show();
    const cold = screen.getByLabelText('Coldest (°C)');
    await user.clear(cold); await user.type(cold, '-30');
    await user.click(screen.getByRole('button', { name: 'Set Temperature' }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'climate', climate: { coldC: -30, hotC: 25 } }] });
    await user.click(screen.getByRole('button', { name: 'Seed Land' }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'seed' }] });
    await user.click(screen.getByRole('button', { name: 'Clear Map' }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'clear' }] });
  });

  it("shows the travel event a group has met, for the GM to narrate", () => {
    show();
    expect(screen.getByRole('status')).toHaveTextContent('Blue met a band of reivers: they want the toll money (ambush)');
  });

  it('lifts a place off the map and moves the party out of town', async () => {
    const user = userEvent.setup();
    const send = show(vi.fn(), false, { ...MAP, towns: { blue: 'marrow-vale' } });
    await user.click(await screen.findByRole('button', { name: 'Take Marrow Vale off the map' }));
    expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'unpin', slug: 'marrow-vale' }] });
    await user.click(screen.getByRole('button', { name: 'Blue leaves town' }));
    expect(send).toHaveBeenLastCalledWith('gm:party:move', { track: 'blue', to: { out: true } });
  });

  it("asks the AI for places inside one on the map, saves them, and pins them round it", async () => {
    const user = userEvent.setup();
    const send = show(vi.fn(), true);
    await user.selectOptions(await screen.findByLabelText('Write places near'), 'marrow-vale');
    await user.selectOptions(screen.getByLabelText('As'), 'settlement');
    await user.click(screen.getByRole('button', { name: 'AI: Write Places' }));
    expect(await screen.findByText('Reedmouth')).toBeInTheDocument();
    const ai = calls.find(c => c.url.endsWith('/gm/world/ai'))!;
    expect(ai.body).toMatchObject({ kind: 'location', part: 'places', slug: 'marrow-vale', form: { name: 'Marrow Vale' } });
    await user.click(screen.getByRole('button', { name: 'Save and Pin' }));
    await waitFor(() => expect(send).toHaveBeenLastCalledWith('gm:world:edit', { ops: [{ op: 'pinNear', slugs: ['reedmouth', 'gull-rock'], near: 'marrow-vale', kind: 'settlement' }] }));
    expect(calls.filter(c => c.method === 'POST' && c.url.endsWith('/gm/world/location'))).toHaveLength(2);
  });

  it('hides the AI with World Building off', () => {
    show();
    expect(screen.queryByRole('button', { name: 'AI: Write Places' })).toBeNull();
  });
});
