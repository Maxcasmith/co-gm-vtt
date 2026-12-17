// The GM's town editor panel (docs/CO-GM.md, chunk 4b): pick a town, pick a tool, finish a line, put a place in the
// picked building or roll it a premise and accept it, clear the town, and have the AI write places for it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TownMap, WorldMapState } from 'shared';
import TownEditor from './TownEditor.tsx';
import { TOWN_START, type TownHand } from './townPress.ts';

const MAP: WorldMapState = {
  seed: 's', blank: true, painted: {}, roads: [], groupHexes: {}, towns: { blue: 'ferrytown' },
  locations: {
    ferrytown: { name: 'Ferrytown', hex: { q: 0, r: 0 }, kind: 'settlement', known: false, revealed: false, aliases: [] },
    'old-mill': { name: 'Old Mill', hex: { q: 3, r: 0 }, kind: 'settlement', known: false, revealed: false, aliases: [] },
  },
};
const TOWN: TownMap = {
  slug: 'ferrytown', name: 'Ferrytown', tier: 'town', seed: 's', radius: 170, hubs: [], streets: [], lanes: [], water: [],
  buildings: [{ x: 0, y: 0, w: 10, h: 8, a: 0 }], gates: [],
};
const SETTLEMENTS = [
  { slug: 'ferrytown', name: 'Ferrytown', pinned: true }, { slug: 'old-mill', name: 'Old Mill', pinned: true }, { slug: 'ashford', name: 'Ashford', pinned: false },
];
const PEOPLE = [
  { kind: 'npc', slug: 'odile-varn', name: 'Odile Varn', role: 'Ferry keeper', foundAt: 'the-low-ferry' },
  { kind: 'npc', slug: 'hale-morrow', name: 'Hale Morrow' },
  { kind: 'npc', slug: 'bry-tallow', name: 'Bry Tallow', foundAt: 'old-mill' },
];
const PLACES = [{ kind: 'location', slug: 'the-low-ferry', name: 'The Low Ferry' }, { kind: 'location', slug: 'ferrytown', name: 'Ferrytown' }];
let calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const json = url.endsWith('/gm/settlements') ? (method === 'GET' ? SETTLEMENTS : { slug: 'brindle' })
      : url.endsWith('/gm/world/location') && method === 'GET' ? PLACES
      : url.endsWith('/gm/world/npc') && method === 'GET' ? PEOPLE
      : url.endsWith('/premise') ? { type: 'cafe', label: 'cafe', lifestyle: 'Wealthy', exterior: `a cafe (wealthy) — try ${String(body?.n)}` }
        : url.endsWith('/gm/world/location/ferrytown') ? { kind: 'location', slug: 'ferrytown', form: { name: 'Ferrytown', description: '', kind: 'town', in: '', people: [], dmNotes: '' }, notes: '' }
          : url.endsWith('/gm/world/ai') ? { forms: [{ name: 'Gull Inn', description: '', kind: 'inn', in: 'ferrytown', people: [], dmNotes: '' }] }
            : url.endsWith('/gm/world/location') && method === 'POST' ? { slug: 'gull-inn' }
              : {};
    return Promise.resolve(new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

function setup(hand: Partial<TownHand> = {}, aiOn = false) {
  const send = vi.fn(), setHand = vi.fn(), onPick = vi.fn();
  render(<TownEditor campaignId="c" platform="web" map={MAP} town={{ slug: 'ferrytown', town: TOWN }} hand={{ ...TOWN_START, ...hand }}
    setHand={setHand} aiOn={aiOn} send={send} onPick={onPick} />);
  return { send, setHand, onPick };
}

describe('the town editor', () => {
  it('names the open settlement, with the groups in it (the folder tree picks which)', async () => {
    setup();
    expect(await screen.findByRole('status')).toHaveTextContent('Ferrytown (blue is here)');
  });

  it('makes a new settlement from its details, then opens it', async () => {
    const user = userEvent.setup();
    const { onPick } = setup();
    await user.click(screen.getByRole('button', { name: 'New Settlement' }));
    const form = screen.getByRole('region', { name: 'New settlement' });
    // A settlement sits inside nothing, and its DM notes have their own pane.
    expect(within(form).queryByLabelText('Inside')).toBeNull();
    expect(within(form).queryByLabelText('DM notes')).toBeNull();
    await user.type(within(form).getByLabelText('Name'), 'Brindle');
    await user.click(within(form).getByLabelText('The party knows of it from the start'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('brindle'));
    expect(calls.find(c => c.url.endsWith('/gm/settlements') && c.method === 'POST')?.body).toMatchObject({ form: { name: 'Brindle', in: '', dmNotes: '' }, visible: true });
  });

  it("edits the open settlement's details", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('button', { name: 'Edit Details' }));
    expect(await screen.findByRole('region', { name: 'Settlement details' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find(c => c.url.endsWith('/gm/settlements') && c.method === 'POST')?.body).toMatchObject({ slug: 'ferrytown', form: { name: 'Ferrytown' } }));
  });

  it('picks a tool, dropping any line half drawn', async () => {
    const { setHand } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Lane' }));
    expect(setHand).toHaveBeenCalledWith({ tool: 'lane', draft: [] });
  });

  it('finishes a line once it has its points', async () => {
    const { send } = setup({ tool: 'street', draft: [{ x: 0, y: 0 }, { x: 10, y: 0 }] });
    await userEvent.click(screen.getByRole('button', { name: 'Finish Line' }));
    expect(send).toHaveBeenCalledWith('gm:town:edit', { slug: 'ferrytown', ops: [{ op: 'line', kind: 'street', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }] });
  });

  it('puts one of the GM\'s places in the picked building', async () => {
    const { send } = setup({ selected: 0 });
    await waitFor(() => expect(screen.getByRole('option', { name: 'The Low Ferry' })).toBeTruthy());
    await userEvent.selectOptions(screen.getByLabelText('Place in it'), 'the-low-ferry');
    expect(send).toHaveBeenCalledWith('gm:town:edit', { slug: 'ferrytown', ops: [{ op: 'assign', at: 0, place: 'the-low-ferry' }] });
  });

  it("lists the picked building's people, and places someone in it or takes them out", async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    render(<TownEditor campaignId="c" platform="web" map={MAP} town={{ slug: 'ferrytown', town: { ...TOWN, buildings: [{ ...TOWN.buildings[0]!, place: 'the-low-ferry' }] } }}
      hand={{ ...TOWN_START, selected: 0 }} setHand={vi.fn()} aiOn={false} send={send} onPick={vi.fn()} />);
    const here = screen.getByRole('region', { name: 'People here' });
    expect(await within(here).findByText('Odile Varn, Ferry keeper')).toBeInTheDocument();
    expect(within(here).getAllByRole('listitem').map(li => li.textContent)).toEqual(['Odile Varn, Ferry keeper✕']);
    await user.click(within(here).getByRole('button', { name: 'Take Odile Varn out' }));
    expect(send).toHaveBeenLastCalledWith('gm:town:resident', { slug: 'ferrytown', at: 0, npc: 'odile-varn', here: false });
    // Someone found elsewhere moves here; anyone can be added.
    expect(within(here).getByRole('option', { name: 'Bry Tallow (moves here)' })).toBeInTheDocument();
    await user.selectOptions(within(here).getByLabelText('Add a person'), 'hale-morrow');
    await user.click(within(here).getByRole('button', { name: 'Add' }));
    expect(send).toHaveBeenLastCalledWith('gm:town:resident', { slug: 'ferrytown', at: 0, npc: 'hale-morrow', here: true });
  });

  it("lets a plain house take people too (the server makes it a place)", async () => {
    const user = userEvent.setup();
    const { send } = setup({ selected: 0 });
    const here = screen.getByRole('region', { name: 'People here' });
    expect(within(here).getByText('No one here yet.')).toBeInTheDocument();
    await waitFor(() => expect(within(here).getByRole('option', { name: 'Hale Morrow' })).toBeTruthy());
    await user.selectOptions(within(here).getByLabelText('Add a person'), 'hale-morrow');
    await user.click(within(here).getByRole('button', { name: 'Add' }));
    expect(send).toHaveBeenLastCalledWith('gm:town:resident', { slug: 'ferrytown', at: 0, npc: 'hale-morrow', here: true });
  });

  it('rolls a premise, rolls again, and accepts the one shown', async () => {
    const { send } = setup({ selected: 0 });
    await userEvent.click(screen.getByRole('button', { name: 'Roll Premise' }));
    expect(await screen.findByText('a cafe (wealthy) — try 0')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Roll Again' }));
    expect(await screen.findByText('a cafe (wealthy) — try 1')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(send).toHaveBeenCalledWith('gm:town:edit', { slug: 'ferrytown', ops: [{ op: 'premise', at: 0, n: 1 }] });
    expect(calls.filter(c => c.url.endsWith('/gm/town/ferrytown/premise')).map(c => c.body)).toEqual([{ building: 0, n: 0 }, { building: 0, n: 1 }]);
  });

  it('reads the places again once the town comes back changed, and never offers the town itself', async () => {
    const send = vi.fn();
    const props = { campaignId: 'c', platform: 'web' as const, map: MAP, hand: { ...TOWN_START, selected: 0 }, setHand: vi.fn(), aiOn: false, send, onPick: vi.fn() };
    const { rerender } = render(<TownEditor {...props} town={{ slug: 'ferrytown', town: TOWN }} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'The Low Ferry' })).toBeTruthy());
    expect(screen.queryByRole('option', { name: 'Ferrytown' })).toBeNull();
    const before = calls.filter(c => c.url.endsWith('/gm/world/location') && c.method === 'GET').length;
    rerender(<TownEditor {...props} town={{ slug: 'ferrytown', town: { ...TOWN, rev: 1 } }} />);
    await waitFor(() => expect(calls.filter(c => c.url.endsWith('/gm/world/location') && c.method === 'GET').length).toBe(before + 1));
  });

  it('undoes with Ctrl+Z, knocks down the picked building with Delete, and leaves typing alone', async () => {
    const send = vi.fn(), setHand = vi.fn();
    render(<TownEditor campaignId="c" platform="web" map={MAP} town={{ slug: 'ferrytown', town: TOWN }} hand={{ ...TOWN_START, selected: 0 }} setHand={setHand} aiOn={false} send={send} onPick={vi.fn()} />);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(send).toHaveBeenCalledWith('gm:town:undo', { slug: 'ferrytown' });
    await userEvent.keyboard('{Delete}');
    expect(send).toHaveBeenCalledWith('gm:town:edit', { slug: 'ferrytown', ops: [{ op: 'unbuild', at: 0 }] });
    expect(setHand).toHaveBeenCalledWith({ selected: null });
    send.mockClear();
    await userEvent.click(screen.getByRole('combobox', { name: 'Place in it' }));
    await userEvent.keyboard('{Delete}');
    expect(send).not.toHaveBeenCalled();
  });

  it('clears the town', async () => {
    const { send } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Clear Town' }));
    expect(send).toHaveBeenCalledWith('gm:town:edit', { slug: 'ferrytown', ops: [{ op: 'clear' }] });
  });

  it('has the AI write places for the town, saved for the GM to put in buildings — only with World Building on', async () => {
    setup({}, true);
    await userEvent.click(screen.getByRole('button', { name: 'AI: Write Places' }));
    expect(await screen.findByText('Gull Inn')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save Places' }));
    await waitFor(() => expect(calls.some(c => c.method === 'POST' && c.url.endsWith('/gm/world/location'))).toBe(true));
    expect(calls.find(c => c.url.endsWith('/gm/world/ai'))?.body).toMatchObject({ kind: 'location', part: 'places', slug: 'ferrytown' });
  });

  it('offers no AI with World Building off', () => {
    setup();
    expect(screen.queryByRole('button', { name: 'AI: Write Places' })).toBeNull();
  });
});

describe('a person standing in the street', () => {
  it('picked: named, hidden, and taken off by Remove or Delete', async () => {
    const user = userEvent.setup();
    const send = vi.fn(), setHand = vi.fn();
    render(<TownEditor campaignId="c" platform="web" map={MAP} town={{ slug: 'ferrytown', town: { ...TOWN, npcs: [{ slug: 'hale-morrow', x: 20, y: 0 }] } }}
      hand={{ ...TOWN_START, npc: 'hale-morrow' }} setHand={setHand} aiOn={false} send={send} onPick={vi.fn()} />);
    const panel = within(screen.getByRole('region', { name: 'Picked person' }));
    expect(await panel.findByText('Hale Morrow')).toBeInTheDocument();
    await user.click(panel.getByRole('checkbox', { name: 'Hidden' }));
    await user.click(panel.getByRole('button', { name: 'Remove' }));
    await user.keyboard('{Delete}');
    const off = { slug: 'ferrytown', ops: [{ op: 'unnpc', npc: 'hale-morrow' }] };
    expect(send.mock.calls.filter(c => c[0] === 'gm:town:edit').map(c => c[1])).toEqual([{ slug: 'ferrytown', ops: [{ op: 'npc:hide', npc: 'hale-morrow', hidden: true }] }, off, off]);
    expect(setHand).toHaveBeenCalledWith({ npc: null });
  });
});
