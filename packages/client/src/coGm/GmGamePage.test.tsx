// The GM's view of a co-GM game: everything said at the table, the Tag VDM button, the AI switches, a line to speak
// as the Game Master, and Start/End Session.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AI_GROUPS_OFF, type EnemyStatBlock } from 'shared';
import { dispatch } from '../events.ts';

type Handler = (...args: unknown[]) => void;
const sock = vi.hoisted(() => ({
  handlers: new Map<string, Handler[]>(),
  sent: [] as { event: string; payload: unknown }[],
  connects: 0,
  closed: false,
}));
const ioMock = vi.hoisted(() => vi.fn());
vi.mock('socket.io-client', () => ({ io: ioMock }));
// The real map draws on a <canvas> jsdom hasn't got: a stand-in that keeps what the GM's page hands it.
const map = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('../Canvas.tsx', () => ({ default: (props: Record<string, unknown>) => { map.props = props; return null; } }));
const worldCanvas = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('./GmWorldCanvas.tsx', () => ({ default: (props: Record<string, unknown>) => { worldCanvas.props = props; return null; } }));
const townCanvas = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('./GmTownCanvas.tsx', () => ({ default: (props: Record<string, unknown>) => { townCanvas.props = props; return null; } }));

import GmGamePage from './GmGamePage.tsx';
import { alerts, openTab, region, statuses } from './gmDockTesting.ts';
import { AppMetaProvider } from '../AppMetaContext.tsx';

const fakeSocket = {
  on: (event: string, fn: Handler) => { sock.handlers.set(event, [...(sock.handlers.get(event) ?? []), fn]); return fakeSocket; },
  off: () => fakeSocket,
  emit: (event: string, payload: unknown) => { sock.sent.push({ event, payload }); return fakeSocket; },
  connect: () => { sock.connects++; return fakeSocket; },
  close: () => { sock.closed = true; },
};
/** What the server sends the GM's socket. */
const serverSends = (event: string, ...args: unknown[]) => act(() => { for (const fn of sock.handlers.get(event) ?? []) fn(...args); });
const sentOf = (event: string) => sock.sent.filter(s => s.event === event).map(s => s.payload);

/** A record by its key, named by it; Odile's links to the rest. */
const recordOf = (key: string) => {
  const [kind, id] = key.split('/') as [string, string];
  return { ref: { kind, id, name: id }, facts: [['On file', key]], sections: [], backlinks: [], links: key !== 'npc/odile-varn' ? [] : [
    { ref: { kind: 'location', id: 'ferrytown', name: 'Ferrytown', opens: 'settlement' }, why: 'found at' },
    { ref: { kind: 'location', id: 'ferry-loft', name: 'Ferry Loft' }, why: 'mentioned' },
  ] };
};

let calls: { url: string; init?: RequestInit }[] = [];
let factionList: { kind: string; slug: string; name: string; colour?: string }[] = [];
let platform: 'web' | 'desktop' = 'desktop';

beforeEach(() => {
  sock.handlers.clear(); sock.sent = []; sock.connects = 0; sock.closed = false;
  ioMock.mockReset().mockImplementation(() => fakeSocket);
  calls = [];
  platform = 'desktop';
  factionList = [{ kind: 'faction', slug: 'the-rope-guild', name: 'The Rope Guild' }];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const body = url.endsWith('/api/config') ? { platform }
      : url.endsWith('/party') ? [{ id: 'aria-id', name: 'Aria', level: 3 }]
      : url.endsWith('/gm/items') ? [{ id: 'rope', name: 'Rope' }]
      : url.endsWith('/gm/world/lore') ? { Overview: 'A wet land.', 'Current State': '', Hooks: '', History: '', 'Trade Routes': '', Countdown: '' }
      : /\/gm\/world\/location\/[^/]+$/.test(url) ? { kind: 'location', slug: 'ferrytown', form: { name: 'Ferrytown', description: '', kind: '', in: '', people: [], dmNotes: '' }, notes: '' }
      : url.endsWith('/gm/world/faction') && !init?.method ? factionList
      : url.endsWith('/gm/world/faction/the-rope-guild') ? { kind: 'faction', slug: 'the-rope-guild', form: { name: 'The Rope Guild', description: '', region: '', seat: '', goals: '', methods: '', extra: '' }, notes: '' }
      : url.endsWith('/gm/world/faction') ? (factionList = [{ ...factionList[0]!, colour: '#123456' }], { slug: 'the-rope-guild' })
      : url.endsWith('/gm/tree') ? { folders: ['Act 1'], items: [
        { key: 'scene/crypt', kind: 'scene', id: 'crypt', name: 'Crypt', folder: 'Act 1' },
        { key: 'npc/odile-varn', kind: 'npc', id: 'odile-varn', name: 'Odile Varn', folder: 'Act 1' },
        { key: 'settlement/ferrytown', kind: 'settlement', id: 'ferrytown', name: 'Ferrytown', folder: '' },
        { key: 'poi/the-low-ferry', kind: 'poi', id: 'the-low-ferry', name: 'The Low Ferry', folder: '' },
        { key: 'encounter/ambush', kind: 'encounter', id: 'ambush', name: 'Ambush at the ford', folder: '' },
        { key: 'faction/the-rope-guild', kind: 'faction', id: 'the-rope-guild', name: 'The Rope Guild', folder: '' },
        { key: 'nemesis/vask', kind: 'nemesis', id: 'vask', name: 'Vask', folder: '' },
        { key: 'quest/q1', kind: 'quest', id: 'q1', name: 'Fix the Bridge', folder: '' },
      ] }
      : url.endsWith('/gm/chronicle') ? { pages: [], edges: [] }
      : /\/gm\/chronicle\//.test(url) ? recordOf(url.split('/gm/chronicle/')[1]!)
      : url.endsWith('/gm/questlines') ? [{ line: { id: 'ql-1', name: 'The Broken Bridge', status: 'active', source: 'generated', questIds: ['q1'], goals: [] },
        quests: [{ id: 'q1', questlineId: 'ql-1', name: 'Fix the Bridge', description: '', status: 'open', goals: [], log: [], addedAt: '' }] }]
      : url.endsWith('/gm/world/npc/odile-varn') ? { kind: 'npc', slug: 'odile-varn', form: { name: 'Odile Varn', role: '', race: '', gender: '', occupation: '', foundAt: '', personality: '', motivation: '', secret: '', faction: '', crossFactionTie: '', extra: '' }, notes: '' }
      : url.endsWith('/gm/encounters/ambush') ? { id: 'ambush', name: 'Ambush at the ford', difficulty: 'high', party: { kind: 'all' }, units: [] }
      : url.includes('/gm/world/') || url.endsWith('/gm/settlements') ? []
      : url.endsWith('/gm/codex') ? {}
      : url.endsWith('/gm/magic-items') || url.endsWith('/api/spells') ? []
      : url.endsWith('/gm/arenas') || url.endsWith('/gm/bosses') || url.endsWith('/gm/bosses/parties') ? []
      : url.endsWith('/gm/encounters') ? [{ id: 'ambush', name: 'Ambush at the ford', difficulty: 'high', units: 3 }]
      : url.includes('/gm/plot-hooks') ? { items: [], total: 0 }
      : url.endsWith('/boards') ? [{ who: 'game', name: 'Opening', made: false, status: 'none', portrait: false }]
      : { ok: true, name: 'Ashen Vale' };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderPage = () => render(<AppMetaProvider><GmGamePage campaignId="ashen-vale" /></AppMetaProvider>);

describe('GM view', () => {
  it('sits in the GM seat on desktop with no character and no cookie: the host machine is the proof', () => {
    renderPage();
    expect(ioMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ auth: { campaignId: 'ashen-vale', gm: true }, withCredentials: false }));
  });

  it('brings its login cookie along on the web, where the account is the proof', async () => {
    platform = 'web';
    renderPage();
    await waitFor(() => expect(ioMock).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ auth: { campaignId: 'ashen-vale', gm: true }, withCredentials: true })));
  });

  it('reads the people and places again when someone is put somewhere', async () => {
    renderPage();
    const reads = (kind: string) => calls.filter(c => c.url.endsWith(`/gm/world/${kind}`)).length;
    await waitFor(() => expect(reads('npc')).toBeGreaterThan(0));
    const before = [reads('npc'), reads('location')];
    serverSends('gm:npcs:changed', {});
    await waitFor(() => { expect(reads('npc')).toBeGreaterThan(before[0]!); expect(reads('location')).toBeGreaterThan(before[1]!); });
  });

  it('shows the table so far, then each new line with who said it', () => {
    renderPage();
    serverSends('chat:history', [{ text: 'We enter the tavern.', senderName: 'Aria', timestamp: 1 }]);
    serverSends('chat:message', { text: 'I order an ale.', senderName: 'Bex', timestamp: 2 });
    serverSends('session:recap', { text: 'The barkeep nods.', senderName: 'Game Master' });
    expect(screen.getByText('We enter the tavern.')).toBeInTheDocument();
    expect(screen.getByText('I order an ale.')).toBeInTheDocument();
    expect(screen.getByText('The barkeep nods.')).toBeInTheDocument();
    expect(screen.getAllByText('Aria').length).toBeGreaterThan(0);
  });

  it("shows a player's roll in the feed, so the GM can say how it went", () => {
    renderPage();
    serverSends('roll:result', { characterName: 'Aria', description: 'Aria rolls Perception: 17', total: 17 });
    expect(screen.getByText('Aria rolls Perception: 17')).toBeInTheDocument();
  });

  it('tags the VDM in, and shows it once the server says so', async () => {
    const user = userEvent.setup();
    renderPage();
    serverSends('gm:state', { vdmTagged: false, ai: AI_GROUPS_OFF });
    const tag = screen.getByRole('button', { name: 'Tag VDM In' });
    expect(tag).toHaveAttribute('aria-pressed', 'false');
    await user.click(tag);
    expect(sentOf('gm:tag')).toEqual([{ vdmTagged: true }]);
    serverSends('gm:state', { vdmTagged: true, ai: AI_GROUPS_OFF });
    expect(screen.getByRole('button', { name: 'Tag VDM Out' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('links a Discord bot beside the Chronicle, in Context', async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'Chronicle');
    expect(screen.getByRole('region', { name: 'Discord bot' })).toBeTruthy();
  });

  it('designs encounters in the main area and runs saved ones; the chat, rewards and combat log have windows of their own', async () => {
    const user = userEvent.setup();
    renderPage();
    const inWindow = (id: string) => document.querySelector<HTMLElement>(`[data-window="${id}"]`)!;
    await openTab(user, 'Encounter Design');
    expect(screen.getByRole('region', { name: 'Encounter' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Run an encounter' })).toBeInTheDocument();
    expect(within(inWindow('combat')).queryByRole('region', { name: 'Combat log' })).toBeNull();
    expect(within(inWindow('adventure')).getByText('Nothing said yet.')).toBeInTheDocument();
    await openTab(user, 'Combat Log');
    expect(within(inWindow('combatlog')).getByText('Nothing rolled yet.')).toBeInTheDocument();
    await openTab(user, 'Rewards');
    expect(within(inWindow('rewards')).getByRole('region', { name: 'Rewards' })).toBeInTheDocument();
    // Windows of their own: the Context window (behind Rewards) keeps the editor's tools.
    await openTab(user, 'Context');
    expect(within(inWindow('context')).getByRole('region', { name: 'Run an encounter' })).toBeInTheDocument();
  });

  it("each tab's sidebar holds only that tab's tools", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole('region', { name: 'Lore' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Run an encounter' })).toBeNull();
    await openTab(user, 'Encounter Design');
    expect(screen.getByRole('region', { name: 'Run an encounter' })).toBeInTheDocument();
    await openTab(user, 'World Map');
    expect(screen.queryByRole('region', { name: 'Run an encounter' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Lore' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Factions' })).toBeNull();
    await openTab(user, 'NPCs and Factions');
    expect(screen.getByRole('region', { name: 'Factions' })).toBeInTheDocument();
  });

  it('has the lore on the World Map tab, and sends who knows an entry to the table', async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'World Map');
    await user.click((await screen.findAllByRole('button', { name: 'Aria knows it' }))[0]!);
    expect(sentOf('gm:codex:reveal')).toEqual([{ key: 'lore/Overview', players: ['Aria'] }]);
  });

  it("has the magic item builder on its own tab, weighed against the party's level", async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'Magic Items');
    await user.click(await screen.findByRole('button', { name: 'New Magic Item' }));
    await user.selectOptions(screen.getByLabelText('Start from a template'), 'Cloak of Protection');
    expect(statuses()).toEqual([]); // Uncommon suits level 3, the party's
    expect(screen.queryByRole('region', { name: 'Rewards' })).toBeNull(); // no sidebar on this tab
    await openTab(user, 'Scenes'); // the tab beside it in its stack
    expect(screen.queryByRole('region', { name: 'Magic items' })).toBeNull();
  });

  it('starts the Scenes window, with no scene open, on making one or picking one from its folders', async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'Scenes');
    const start = await screen.findByRole('region', { name: 'Pick a scene' });
    const about = within(document.querySelector<HTMLElement>('[data-window="scenes"]')!).getByRole('complementary', { name: 'About Scenes' });
    expect(about).toHaveTextContent('Scenes are the maps the party plays on.');
    // Scenes only, in their folders.
    expect(await within(start).findByRole('list', { name: 'Act 1' })).toBeInTheDocument();
    expect(within(start).queryByText('Odile Varn')).toBeNull();
    // A folder closes and opens; a filter shows what matches, its folders open.
    await user.click(within(start).getByRole('button', { name: 'Act 1' }));
    expect(within(start).queryByRole('list', { name: 'Act 1' })).toBeNull();
    await user.type(within(start).getByRole('searchbox', { name: 'Filter scenes' }), 'cry');
    expect(within(start).getByRole('button', { name: 'Act 1' })).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(start).getByRole('button', { name: 'Crypt' }));
    expect(sentOf('gm:arena:open')).toEqual([{ arenaId: 'crypt' }]);
    await user.type(within(start).getByRole('searchbox', { name: 'Filter scenes' }), 'zzz');
    expect(within(start).getByText('No scene matches.')).toBeInTheDocument();
    await user.type(within(start).getByRole('textbox', { name: 'New scene name' }), 'Bone Pit{Enter}');
    expect(sentOf('gm:arena:new')).toEqual([{ name: 'Bone Pit' }]);
  });

  it('starts the Settlements window, with none open, on making one or picking one', async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'Settlements');
    const start = await screen.findByRole('region', { name: 'Pick a settlement' });
    expect(within(document.querySelector<HTMLElement>('[data-window="town"]')!).getByRole('complementary', { name: 'About Settlements' })).toBeInTheDocument();
    const list = await within(start).findByRole('list', { name: 'Settlements' });
    expect(within(list).queryByRole('button', { name: 'Crypt' })).toBeNull();
    await user.click(within(list).getByRole('button', { name: 'Ferrytown' }));
    expect(sentOf('gm:town:get')).toEqual([{ slug: 'ferrytown' }]);
    await user.type(within(start).getByRole('textbox', { name: 'New settlement name' }), 'Saltmarsh{Enter}');
    await waitFor(() => expect(calls.find(c => c.url.endsWith('/gm/settlements') && c.init?.method === 'POST')?.init?.body).toContain('"name":"Saltmarsh"'));
  });

  it('opens the library scene and the settlement held from last time again on a reload, and forgets a deleted scene', async () => {
    const first = renderPage();
    await waitFor(() => expect(sock.handlers.has('gm:town')).toBe(true));
    serverSends('gm:town', { slug: 'ferrytown', town: { slug: 'ferrytown', name: 'Ferrytown', tier: 'town', seed: 's', radius: 170, hubs: [], streets: [], lanes: [], water: [], buildings: [], gates: [] } });
    first.unmount();
    sock.handlers.clear(); sock.sent = [];
    localStorage.setItem('gm-held:ashen-vale:scenes:open', JSON.stringify({ v: 'crypt' }));
    renderPage();
    await waitFor(() => expect(sentOf('gm:arena:open')).toEqual([{ arenaId: 'crypt' }]));
    expect(sentOf('gm:town:get')).toEqual([{ slug: 'ferrytown' }]);
    // The game's scenes (none here) no longer have it: dropped.
    await waitFor(() => expect(localStorage.getItem('gm-held:ashen-vale:scenes:open')).toBeNull());
  });

  it("tops only the windows that need explaining with what they're for, hidden for good with its ✕", async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage();
    const about = (id: string, title: string) => document.querySelector<HTMLElement>(`[data-window="${id}"]`)?.querySelector(`[aria-label="About ${title}"]`);
    await waitFor(() => expect(about('context', 'Context')).toHaveTextContent('Context shows the tools of the window you picked last.'));
    expect(about('game', 'Game')).toBeNull();
    expect(about('folders', 'Folders')).toBeNull();
    await user.click(within(about('context', 'Context') as HTMLElement).getByRole('button', { name: 'Hide this' }));
    expect(about('context', 'Context')).toBeNull();
    unmount();
    renderPage();
    await waitFor(() => expect(document.querySelector('[data-window="context"]')).not.toBeNull());
    expect(about('context', 'Context')).toBeNull();
    localStorage.removeItem('gm-info-hidden');
  });

  it("has the catalog of the game's plot hooks and puzzles on its own tab", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(region('Catalog')).toBeNull();
    await openTab(user, 'Plot Hooks, Quests & Puzzles');
    expect(region('Catalog')).toBeInTheDocument();
  });

  it('has the storyboard builder on its own tab, and the list of every storyboard in the Context window', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(region('Storyboards')).toBeNull();
    await openTab(user, 'Storyboards');
    const context = document.querySelector<HTMLElement>('[data-window="context"]')!;
    expect(await within(context).findByRole('button', { name: 'Opening (not made yet)' })).toBeInTheDocument();
    expect(within(document.querySelector<HTMLElement>('[data-window="storyboards"]')!).queryByRole('navigation', { name: 'Storyboards' })).toBeNull();
    await openTab(user, 'Game');
    expect(region('Storyboards')).toBeNull();
  });

  it('opens the world map in place of the table, edits it with a click, and goes back', async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'World Map');
    await waitFor(() => expect(sentOf('gm:world:get')).toHaveLength(1));
    expect(region('World Map')).toBeInTheDocument();
    const world = { seed: 's', blank: true, painted: { '0,0': 'plains' }, roads: [], locations: {}, groupHexes: {} };
    serverSends('gm:world', world);
    expect(worldCanvas.props?.map).toEqual(world);
    act(() => (worldCanvas.props!.onHex as (h: { q: number; r: number }) => void)({ q: 1, r: 0 }));
    expect(sentOf('gm:world:edit')).toEqual([{ ops: [{ op: 'paint', hexes: [{ q: 1, r: 0 }], terrain: 'plains' }] }]);
    await openTab(user, 'Game');
    expect(region('World Map')).toBeNull();
  });

  it("puts a faction's colour on the world map once it's saved", async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'World Map');
    await waitFor(() => expect(worldCanvas.props?.factions).toEqual([{ kind: 'faction', slug: 'the-rope-guild', name: 'The Rope Guild' }]));
    await openTab(user, 'NPCs and Factions');
    await user.click(within(await screen.findByRole('treeitem', { name: 'The Rope Guild, Faction' })).getByText('The Rope Guild'));
    fireEvent.change(await screen.findByLabelText('Map colour'), { target: { value: '#123456' } });
    await user.click(within(screen.getByRole('region', { name: 'Faction' })).getByRole('button', { name: 'Save' }));
    await openTab(user, 'World Map');
    await waitFor(() => expect(worldCanvas.props?.factions).toEqual([{ kind: 'faction', slug: 'the-rope-guild', name: 'The Rope Guild', colour: '#123456' }]));
  });

  it("shows each thing's record where it opens from Folders: under its form, in Context, or beside the graph", async () => {
    const user = userEvent.setup();
    renderPage();
    serverSends('gm:world', { locations: {}, terrain: {}, towns: {}, groupHexes: {} });
    const open = async (name: string) => user.click(within(await screen.findByRole('treeitem', { name })).getByText(name.split(',')[0]!));
    const record = (id: string) => screen.findByRole('article', { name: `Record: ${id}` });
    const front = (name: string) => expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');

    await open('The Rope Guild, Faction');
    front('NPCs and Factions');
    expect(await record('the-rope-guild')).toBeInTheDocument();
    await open('The Low Ferry, Point of Interest');
    front('World Map');
    expect(await record('the-low-ferry')).toBeInTheDocument();
    await open('Fix the Bridge, Quest');
    front('Plot Hooks, Quests & Puzzles');
    expect(await screen.findByLabelText('Questline name')).toHaveValue('The Broken Bridge');
    expect(await record('q1')).toBeInTheDocument();
    await open('Vask, Nemesis');
    front('Chronicle');
    expect(await record('vask')).toBeInTheDocument();
  });

  it("follows a record's links from window to window, and Back retraces them", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(within(await screen.findByRole('treeitem', { name: 'Act 1' })).getByText('Act 1'));
    await user.click(within(await screen.findByRole('treeitem', { name: 'Odile Varn, NPC' })).getByText('Odile Varn'));
    await screen.findByRole('article', { name: 'Record: odile-varn' });
    await user.click(screen.getByRole('button', { name: 'Ferrytown' }));
    expect(screen.getByRole('tab', { name: 'Settlements' })).toHaveAttribute('aria-selected', 'true');
    expect(sentOf('gm:town:get')).toContainEqual({ slug: 'ferrytown' });
    serverSends('gm:town', { slug: 'ferrytown', town: { buildings: [], roads: [], features: [], width: 10, height: 10 } });
    const town = await screen.findByRole('article', { name: 'Record: ferrytown' });
    await user.click(within(town).getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('tab', { name: 'NPCs and Factions' })).toHaveAttribute('aria-selected', 'true');
    // A place with no window of its own: beside the graph.
    await user.click(await screen.findByRole('button', { name: 'Ferry Loft' }));
    expect(screen.getByRole('tab', { name: 'Chronicle' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('article', { name: 'Record: ferry-loft' })).toBeInTheDocument();
  });

  it('reopens a closed window from the Windows menu, and Reset Layout brings back the default', async () => {
    const user = userEvent.setup();
    renderPage();
    const tabs = () => screen.getAllByRole('tab').map(t => t.getAttribute('aria-label'));
    // Every window in the default layout, AI the last added (2026-12-17).
    expect(tabs()).toHaveLength(17);
    await user.click(within(screen.getByRole('tab', { name: 'Magic Items' })).getByRole('button'));
    expect(tabs()).not.toContain('Magic Items');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Open a window' }), 'Magic Items');
    expect(screen.getByRole('tab', { name: 'Magic Items' })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(screen.getByRole('tab', { name: 'Scenes' })).getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Reset Layout' }));
    expect(tabs()).toHaveLength(17);
    expect(screen.getByRole('tab', { name: 'Game' })).toHaveAttribute('aria-selected', 'true');
  });

  it("shows the picked tab's tools in the Context window, as the old sidebar did, and nowhere else even once it's closed", async () => {
    const user = userEvent.setup();
    renderPage();
    const inWindow = (id: string, name: string) => document.querySelector(`[data-window="${id}"]`)!.querySelector(`[aria-label="${name}"]`);
    // The Game's to start with (the scene picker, once there are scenes); the Game keeps its map.
    await waitFor(() => expect(document.querySelector('[data-window="context"] .gm-context-title')).toHaveTextContent('Game'));
    await openTab(user, 'World Map');
    await waitFor(() => expect(inWindow('context', 'Lore')).not.toBeNull());
    expect(inWindow('world', 'Lore')).toBeNull();
    expect(document.querySelector('[data-window="context"] .gm-context-title')).toHaveTextContent('World Map');
    // NPCs and Factions has its forms in itself, its AI tools in Context (here off: it says so).
    await openTab(user, 'NPCs and Factions');
    await waitFor(() => expect(within(document.querySelector<HTMLElement>('[data-window="context"]')!).getByText(/The AI is off for NPCs, Factions and Creature Portraits/)).toBeInTheDocument());
    expect(inWindow('npcs', 'Factions')).not.toBeNull();
    await openTab(user, 'World Map');
    await user.click(within(screen.getByRole('tab', { name: 'Context' })).getByRole('button'));
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Context' })).toBeNull());
    expect(inWindow('world', 'Lore')).toBeNull();
  });

  it('has the folder tree in its own window, and opens each item in its own window', async () => {
    const user = userEvent.setup();
    renderPage();
    const item = async (name: string) => user.click(within(await screen.findByRole('treeitem', { name: new RegExp(`^${name},`) })).getByText(name));
    await item('Ferrytown');
    expect(screen.getByRole('tab', { name: 'Settlements' })).toHaveAttribute('aria-selected', 'true');
    expect(sentOf('gm:town:get')).toEqual([{ slug: 'ferrytown' }]);
    await item('Ambush at the ford');
    expect(screen.getByRole('tab', { name: 'Encounter Design' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(calls.some(c => c.url.endsWith('/gm/encounters/ambush'))).toBe(true));
    await item('The Low Ferry');
    expect(screen.getByRole('tab', { name: 'World Map' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('combobox', { name: 'Point of interest' })).toHaveValue('');
    await user.click(within(await screen.findByRole('treeitem', { name: 'Act 1' })).getByText('Act 1'));
    await item('Odile Varn');
    expect(screen.getByRole('tab', { name: 'NPCs and Factions' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(calls.some(c => c.url.endsWith('/gm/world/npc/odile-varn'))).toBe(true));
    // The folder clicked last: the grid shows its people only, till Show Everyone.
    expect(screen.getByRole('heading', { name: 'NPCs in Act 1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show Everyone' }));
    expect(screen.queryByRole('heading', { name: 'NPCs in Act 1' })).toBeNull();
    await item('Crypt');
    expect(screen.getByRole('tab', { name: 'Scenes' })).toHaveAttribute('aria-selected', 'true');
    expect(sentOf('gm:arena:open')).toEqual([{ arenaId: 'crypt' }]);
  });

  it('opens a town in place of the table, draws in it, and goes back', async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'Settlements');
    await waitFor(() => expect(sentOf('gm:world:get')).toHaveLength(1));
    serverSends('gm:world', {
      seed: 's', blank: true, painted: {}, roads: [], groupHexes: {}, towns: { blue: 'ferrytown' },
      locations: { ferrytown: { name: 'Ferrytown', hex: { q: 0, r: 0 }, kind: 'settlement', known: false, revealed: false, aliases: [] } },
    });
    // The town a group is in opens by itself.
    await waitFor(() => expect(sentOf('gm:town:get')).toEqual([{ slug: 'ferrytown' }]));
    const town = { slug: 'ferrytown', name: 'Ferrytown', tier: 'town', seed: 's', radius: 170, hubs: [], streets: [], lanes: [], water: [], buildings: [], gates: [] };
    serverSends('gm:town', { slug: 'ferrytown', town });
    expect(townCanvas.props?.town).toEqual(town);
    act(() => (townCanvas.props!.onOps as (ops: unknown[]) => void)([{ op: 'clear' }]));
    expect(sentOf('gm:town:edit')).toEqual([{ slug: 'ferrytown', ops: [{ op: 'clear' }] }]);
    expect(screen.getByRole('region', { name: 'Settlement editor' })).toBeInTheDocument();
    await openTab(user, 'Game');
    expect(screen.queryByRole('region', { name: 'Settlement editor' })).toBeNull();
  });

  it('shows the scene picker once the server sends the scenes, and takes a group onto one', async () => {
    const user = userEvent.setup();
    renderPage();
    serverSends('gm:scenes', { scenes: [{ id: 'crypt', name: 'Crypt' }], groups: { blue: { at: null, connected: [] } } });
    const picker = screen.getByRole('region', { name: 'Scenes on the table' });
    await user.selectOptions(within(picker).getByRole('combobox', { name: 'Scene for Blue' }), 'crypt');
    await user.click(within(picker).getByRole('button', { name: 'Take Blue here' }));
    expect(sentOf('gm:scene:table')).toEqual([{ track: 'blue', sceneId: 'crypt' }]);
  });

  it('switches a section and an area in the AI window, and has no AI button on the bar', async () => {
    const user = userEvent.setup();
    renderPage();
    serverSends('gm:state', { vdmTagged: false, ai: { ...AI_GROUPS_OFF, voices: true } });
    expect(screen.queryByRole('button', { name: /AI Switches/ })).toBeNull();
    await openTab(user, 'AI');
    expect(screen.getByRole('switch', { name: 'Voices' })).toBeChecked();
    await user.click(screen.getByRole('switch', { name: 'Narration' }));
    expect(sentOf('gm:ai')).toEqual([{ group: 'narration', on: true }]);
    await user.click(screen.getByRole('button', { name: /World Building/ }));
    await user.click(screen.getByRole('switch', { name: 'NPCs' }));
    expect(sentOf('gm:ai:area')).toEqual([{ area: 'npcs', on: false }]);
  });

  it('opens the AI window over the whole screen on a phone, and closes it', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('innerWidth', 375);
    renderPage();
    serverSends('gm:state', { vdmTagged: false, ai: AI_GROUPS_OFF });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Open a window' }), 'ai');
    const full = screen.getByRole('dialog', { name: 'AI' });
    await user.click(within(full).getByRole('switch', { name: 'Recaps' }));
    expect(sentOf('gm:ai')).toEqual([{ group: 'recaps', on: true }]);
    await user.click(within(full).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'AI' })).toBeNull();
  });

  it('speaks to the table as the Game Master, and never sends a blank line', async () => {
    const user = userEvent.setup();
    renderPage();
    const box = screen.getByRole('textbox', { name: 'Say as GM' });
    await user.type(box, '   {Enter}');
    expect(sentOf('gm:say')).toEqual([]);
    await user.type(box, 'The door creaks open.{Enter}');
    expect(sentOf('gm:say')).toEqual([{ text: 'The door creaks open.' }]);
    expect(box).toHaveValue('');
    await user.type(box, 'Rain falls.');
    await user.click(screen.getByRole('button', { name: 'Say' }));
    expect(sentOf('gm:say')).toEqual([{ text: 'The door creaks open.' }, { text: 'Rain falls.' }]);
  });

  it('starts and ends the session', async () => {
    const user = userEvent.setup();
    renderPage();
    serverSends('session:state', false);
    await user.click(screen.getByRole('button', { name: 'Start Session' }));
    await waitFor(() => expect(calls.some(c => c.url.endsWith('/api/campaigns/ashen-vale/session/start') && c.init?.method === 'POST')).toBe(true));
    serverSends('session:state', true);
    await user.click(screen.getByRole('button', { name: 'End Session' }));
    await waitFor(() => expect(calls.some(c => c.url.endsWith('/api/campaigns/ashen-vale/session/end'))).toBe(true));
  });

  it('says so when this browser is not the GM', () => {
    renderPage();
    serverSends('connect_error', new Error('unauthorized'));
    expect(screen.getByText(/Only this game's GM can sit here/)).toBeInTheDocument();
  });

  it('a dropped connection (the server restarting) is not a refusal: the socket retries by itself', () => {
    renderPage();
    serverSends('connect_error', new Error('websocket error'));
    expect(screen.queryByText(/Only this game's GM can sit here/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'GM Seat' })).toBeInTheDocument();
  });

  it('refreshes an expired login and tries again', async () => {
    renderPage();
    serverSends('connect_error', new Error('TOKEN_EXPIRED'));
    await waitFor(() => expect(calls.some(c => c.url.endsWith('/api/auth/refresh'))).toBe(true));
    await waitFor(() => expect(sock.connects).toBe(1));
  });

  it('closes its socket on leaving', () => {
    const { unmount } = renderPage();
    unmount();
    expect(sock.closed).toBe(true);
  });
});

describe('GM view: running a fight', () => {
  const zombie = { id: 'z1', name: 'Zombie', hp: 22, ac: 8, speed: 20, cr: 0.25, size: 'Medium', attacks: [{ name: 'Slam', bonus: 3, damage: '1d6+1' }], actions: [] } as unknown as EnemyStatBlock;
  const order = [{ id: 'aria-id', name: 'Aria', initiative: 15, isPlayer: true, teamId: 'party' }, { id: 'z1', name: 'Zombie', initiative: 8, isPlayer: false, teamId: 'enemies' }];
  const zombiesTurn = { id: 'z1', name: 'Zombie', movementLeftFt: 20, actionUsed: false, swingsLeft: 0, recharging: [] };
  /** What the server sends a GM sitting down mid-fight (api coGm/fight.ts sendGmFight), with z1's turn waiting. */
  function fightOn() {
    serverSends('dungeon:loaded', { id: 'arena', width: 10, height: 10, cells: [], entities: [], positions: { Aria: { gx: 2, gy: 5 } } });
    serverSends('token:moved', { tokenId: 'z1', gx: 3, gy: 5, teleport: true });
    serverSends('combat:state', true);
    serverSends('encounter:ready', [zombie]);
    serverSends('combat:turn:order', order);
    serverSends('gm:turn', zombiesTurn);
  }
  const gmProp = () => map.props!.gm as { dragId?: string | null; onPick?: (id: string) => void };

  it('shows the fight on the map, with no fog, and the creature whose turn waits on the GM', () => {
    renderPage();
    fightOn();
    expect((map.props!.dungeon as { id: string }).id).toBe('arena');
    expect(map.props!.tokenPositions).toEqual({ Aria: { gx: 2, gy: 5 }, z1: { gx: 3, gy: 5, teleport: true } });
    expect(map.props!.encounter).toEqual([zombie]);
    expect(map.props!.player).toBe('');
    expect(gmProp().dragId).toBe('z1');
    expect(screen.getByRole('heading', { name: 'Zombie' })).toBeInTheDocument();
  });

  it('the turn order bar has everyone in it, even sent in the same breath as the fight starting', () => {
    const { container } = renderPage();
    // One socket batch: no render between the fight starting and its turn order.
    act(() => {
      for (const fn of sock.handlers.get('dungeon:loaded') ?? []) fn({ id: 'arena', width: 10, height: 10, cells: [], entities: [] });
      for (const fn of sock.handlers.get('combat:state') ?? []) fn(true);
      for (const fn of sock.handlers.get('combat:turn:order') ?? []) fn(order);
    });
    expect([...container.querySelectorAll('.turn-order-name')].map(e => e.textContent)).toEqual(['Aria', 'Zombie']);
  });

  it("a fight's arena is sent empty, then again once everyone is placed: the second one's positions are where they stand", () => {
    renderPage();
    serverSends('dungeon:loaded', { id: 'arena', width: 10, height: 10, cells: [], entities: [], positions: {} });
    serverSends('token:moved', { tokenId: 'Aria', gx: 9, gy: 9 });
    serverSends('dungeon:loaded', { id: 'arena', width: 10, height: 10, cells: [], entities: [], positions: { Aria: { gx: 2, gy: 5 } } });
    expect(map.props!.tokenPositions).toEqual({ Aria: { gx: 2, gy: 5 } });
  });

  it('a token clicked on the map is the target; the swing goes at its fighter id', async () => {
    const user = userEvent.setup();
    renderPage();
    fightOn();
    act(() => gmProp().onPick!('Aria'));
    expect(await screen.findByText('Target: Aria')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Slam/ }));
    expect(sentOf('gm:creature:attack')).toEqual([{ id: 'z1', attack: 0, targetId: 'aria-id' }]);
  });

  it('dropping the creature on the map moves it; any other drop does nothing', () => {
    renderPage();
    fightOn();
    act(() => dispatch('vtt:token:move', { tokenId: 'z1', gx: 4, gy: 6 }));
    act(() => dispatch('vtt:token:move', { tokenId: 'Aria', gx: 1, gy: 1 }));
    expect(sentOf('gm:creature:move')).toEqual([{ id: 'z1', gx: 4, gy: 6 }]);
  });

  it('Auto and End Turn', async () => {
    const user = userEvent.setup();
    renderPage();
    fightOn();
    await user.click(await screen.findByRole('button', { name: 'Auto' }));
    await user.click(screen.getByRole('button', { name: 'End Turn' }));
    expect(sentOf('gm:creature:auto')).toEqual([{ id: 'z1' }]);
    expect(sentOf('gm:turn:end')).toHaveLength(1);
  });

  it('with no creature turn waiting there is no sheet, and nothing to drag', () => {
    renderPage();
    fightOn();
    serverSends('gm:turn', null);
    expect(screen.queryByRole('heading', { name: 'Zombie' })).toBeNull();
    expect(gmProp().dragId).toBeNull();
  });

  it('shows what the server refused, until the next try', () => {
    renderPage();
    fightOn();
    serverSends('gm:refused', { reason: 'Aria is out of reach of its Slam' });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toHaveTextContent('Aria is out of reach of its Slam');
  });

  it("a fight starting puts the Game's map up front and the fight's controls in the Context window", async () => {
    renderPage();
    serverSends('combat:state', false);
    expect(screen.queryByRole('region', { name: 'Run an encounter' })).toBeNull();
    fightOn();
    expect(screen.getByRole('tab', { name: 'Game' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(document.querySelector('[data-window="context"] .gm-context-title')).toHaveTextContent('Encounter Design'));
  });

  it('out of a fight the GM can start one; in a fight, end it', async () => {
    const user = userEvent.setup();
    renderPage();
    serverSends('combat:state', false);
    await openTab(user, 'Encounter Design');
    await screen.findByRole('option', { name: 'Ambush at the ford (3 creatures)' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Encounter' }), 'ambush');
    await user.click(screen.getByRole('button', { name: 'Start Encounter' }));
    expect(sentOf('gm:fight:start')).toEqual([{ picks: [{ encounterId: 'ambush', count: 1 }] }]);
    fightOn();
    await user.click(await screen.findByRole('button', { name: 'Won' }));
    expect(screen.queryByRole('button', { name: 'Start Encounter' })).toBeNull();
    expect(sentOf('gm:fight:end')).toEqual([{ how: 'won' }]);
    serverSends('combat:state', false);
    expect(await screen.findByRole('button', { name: 'Start Encounter' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Zombie' })).toBeNull();
  });

  it('awards XP, asks for a check and gives an item to the party it fetched', async () => {
    const user = userEvent.setup();
    renderPage();
    await openTab(user, 'Rewards');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'To' }), 'Aria');
    await user.type(screen.getByRole('spinbutton', { name: 'XP' }), '100');
    await user.click(screen.getByRole('button', { name: 'Give' }));
    expect(sentOf('gm:xp')).toEqual([{ characterIds: ['aria-id'], amount: 100 }]);
    // Asked from the bar: Request Check opens the form over the windows, and closes it again.
    expect(screen.queryByRole('button', { name: 'Ask' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Request Check' }));
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(sentOf('gm:check')).toEqual([{ player: 'Aria', skill: 'Perception', type: 'check' }]);
    await user.click(screen.getByRole('button', { name: 'Request Check' }));
    expect(screen.queryByRole('button', { name: 'Ask' })).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Reward' }), 'Item');
    await waitFor(() => expect(document.querySelector('datalist option[value="Rope"]')).not.toBeNull());
    await user.type(screen.getByRole('combobox', { name: 'Item' }), 'Rope');
    await user.click(screen.getByRole('button', { name: 'Give' }));
    expect(sentOf('gm:give')).toEqual([{ player: 'Aria', item: 'Rope' }]);
  });
});

describe('NPC tokens', () => {
  const crypt = { id: 'crypt', name: 'Crypt', width: 8, height: 8, cells: [], rooms: [], entities: [], positions: {} };
  it('a person dropped on the table\'s map is stood there', async () => {
    renderPage();
    serverSends('dungeon:loaded', crypt);
    await waitFor(() => expect(map.props?.dungeon).toMatchObject({ id: 'crypt' }));
    const gm = map.props!.gm as { cameraRef: { current: unknown } };
    gm.cameraRef.current = { toScreen: () => ({ x: 0, y: 0 }), cellPx: () => 50 };
    const box = document.querySelector('.gm-map')!;
    const drop = createEvent.drop(box, { dataTransfer: { types: ['application/x-gm-npc'], getData: () => 'odile-varn' } });
    Object.defineProperty(drop, 'clientX', { value: 120 }); Object.defineProperty(drop, 'clientY', { value: 60 });
    fireEvent(box, drop);
    expect(sentOf('gm:arena:edit')).toEqual([{ mapId: 'crypt', ops: [{ op: 'place', entity: expect.objectContaining({ type: 'npc', npc: 'odile-varn', x: 2, y: 1, discovered: true }) }] }]);
  });
});
