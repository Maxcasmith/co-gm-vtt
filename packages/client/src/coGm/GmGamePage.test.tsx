// The GM's view of a co-GM game: everything said at the table, the Tag VDM button, the AI switches, a line to speak
// as the Game Master, and Start/End Session.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
      ] }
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

  it('designs encounters in the main area, runs saved ones and shows the combat log beside it, not the chat', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'Encounter Design' }));
    expect(screen.getByRole('region', { name: 'Encounter' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Run an encounter' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Combat log' })).toBeInTheDocument();
    expect(screen.queryByText('Nothing said yet.')).toBeNull();
  });

  it("each tab's sidebar holds only that tab's tools", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole('region', { name: 'Request a check' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Lore' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Run an encounter' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Encounter Design' }));
    expect(screen.getByRole('region', { name: 'Run an encounter' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Request a check' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'World Map' }));
    expect(screen.queryByRole('region', { name: 'Run an encounter' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Lore' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Factions' })).toBeNull();
    expect(screen.queryByText('Nothing said yet.')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'NPCs and Factions' }));
    expect(screen.getByRole('region', { name: 'Factions' })).toBeInTheDocument();
  });

  it('has the lore on the World Map tab, and sends who knows an entry to the table', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'World Map' }));
    await user.click((await screen.findAllByRole('button', { name: 'Aria knows it' }))[0]!);
    expect(sentOf('gm:codex:reveal')).toEqual([{ key: 'lore/Overview', players: ['Aria'] }]);
  });

  it("has the magic item builder on its own tab, weighed against the party's level", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'Magic Items' }));
    await user.click(await screen.findByRole('button', { name: 'New Magic Item' }));
    await user.selectOptions(screen.getByLabelText('Start from a template'), 'Cloak of Protection');
    expect(screen.queryByRole('status')).toBeNull(); // Uncommon suits level 3, the party's
    expect(screen.queryByRole('region', { name: 'Request a check' })).toBeNull(); // no sidebar on this tab
    await user.click(screen.getByRole('tab', { name: 'Table' }));
    expect(screen.queryByRole('region', { name: 'Magic items' })).toBeNull();
  });

  it("has the catalog of the game's plot hooks and puzzles on its own tab", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole('region', { name: 'Catalog' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Plot Hooks, Quests & Puzzles' }));
    expect(screen.getByRole('region', { name: 'Catalog' })).toBeInTheDocument();
  });

  it('lists every storyboard in the game on its own tab', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole('region', { name: 'Storyboards' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Storyboards' }));
    expect(await screen.findByRole('button', { name: 'Opening (not made yet)' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Request a check' })).toBeNull(); // no sidebar on this tab
    await user.click(screen.getByRole('tab', { name: 'Table' }));
    expect(screen.queryByRole('region', { name: 'Storyboards' })).toBeNull();
  });

  it('opens the world map in place of the table, edits it with a click, and goes back', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'World Map' }));
    expect(sentOf('gm:world:get')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'World Map' })).toBeInTheDocument();
    const world = { seed: 's', blank: true, painted: { '0,0': 'plains' }, roads: [], locations: {}, groupHexes: {} };
    serverSends('gm:world', world);
    expect(worldCanvas.props?.map).toEqual(world);
    act(() => (worldCanvas.props!.onHex as (h: { q: number; r: number }) => void)({ q: 1, r: 0 }));
    expect(sentOf('gm:world:edit')).toEqual([{ ops: [{ op: 'paint', hexes: [{ q: 1, r: 0 }], terrain: 'plains' }] }]);
    await user.click(screen.getByRole('tab', { name: 'Table' }));
    expect(screen.queryByRole('region', { name: 'World Map' })).toBeNull();
  });

  it("puts a faction's colour on the world map once it's saved", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'World Map' }));
    await waitFor(() => expect(worldCanvas.props?.factions).toEqual([{ kind: 'faction', slug: 'the-rope-guild', name: 'The Rope Guild' }]));
    await user.click(screen.getByRole('tab', { name: 'NPCs and Factions' }));
    await user.click(within(await screen.findByRole('treeitem', { name: 'The Rope Guild, Faction' })).getByText('The Rope Guild'));
    fireEvent.change(await screen.findByLabelText('Map colour'), { target: { value: '#123456' } });
    await user.click(within(screen.getByRole('region', { name: 'Factions' })).getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('tab', { name: 'World Map' }));
    await waitFor(() => expect(worldCanvas.props?.factions).toEqual([{ kind: 'faction', slug: 'the-rope-guild', name: 'The Rope Guild', colour: '#123456' }]));
  });

  it('has the folder tree on the tabs that work on what is in it, and opens each item in its own tab', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole('tree')).toBeNull(); // not on the Table
    await user.click(screen.getByRole('tab', { name: 'World Map' }));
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
    expect(screen.getByRole('heading', { name: 'In Act 1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show Everyone' }));
    expect(screen.queryByRole('heading', { name: 'In Act 1' })).toBeNull();
    await item('Crypt');
    expect(screen.getByRole('tab', { name: 'Scenes' })).toHaveAttribute('aria-selected', 'true');
    expect(sentOf('gm:arena:open')).toEqual([{ arenaId: 'crypt' }]);
  });

  it('opens a town in place of the table, draws in it, and goes back', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'Settlements' }));
    expect(sentOf('gm:world:get')).toHaveLength(1);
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
    await user.click(screen.getByRole('tab', { name: 'Table' }));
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

  it('flips an AI switch', async () => {
    const user = userEvent.setup();
    renderPage();
    serverSends('gm:state', { vdmTagged: false, ai: { ...AI_GROUPS_OFF, voices: true } });
    await user.click(screen.getByRole('button', { name: 'AI Switches' }));
    expect(screen.getByRole('button', { name: 'Voices' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Narration' }));
    expect(sentOf('gm:ai')).toEqual([{ group: 'narration', on: true }]);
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
    expect(screen.getByText('Target: Aria')).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: 'Auto' }));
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
    expect(screen.getByRole('alert')).toHaveTextContent('Aria is out of reach of its Slam');
  });

  it('the fight controls are on the Encounter Design tab, and a fight starting opens it', () => {
    renderPage();
    serverSends('combat:state', false);
    expect(screen.queryByRole('region', { name: 'Run an encounter' })).toBeNull();
    fightOn();
    expect(screen.getByRole('tab', { name: 'Encounter Design' })).toHaveAttribute('aria-selected', 'true');
  });

  it('out of a fight the GM can start one; in a fight, end it', async () => {
    const user = userEvent.setup();
    renderPage();
    serverSends('combat:state', false);
    await user.click(screen.getByRole('tab', { name: 'Encounter Design' }));
    await screen.findByRole('option', { name: 'Ambush at the ford (3 creatures)' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Encounter' }), 'ambush');
    await user.click(screen.getByRole('button', { name: 'Start Encounter' }));
    expect(sentOf('gm:fight:start')).toEqual([{ picks: [{ encounterId: 'ambush', count: 1 }] }]);
    fightOn();
    expect(screen.queryByRole('button', { name: 'Start Encounter' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Won' }));
    expect(sentOf('gm:fight:end')).toEqual([{ how: 'won' }]);
    serverSends('combat:state', false);
    expect(screen.queryByRole('heading', { name: 'Zombie' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start Encounter' })).toBeInTheDocument();
  });

  it('awards XP, asks for a check and gives an item to the party it fetched', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('checkbox', { name: 'Aria' }));
    await user.type(screen.getByRole('spinbutton', { name: 'XP' }), '100');
    await user.click(screen.getByRole('button', { name: 'Award XP' }));
    expect(sentOf('gm:xp')).toEqual([{ characterIds: ['aria-id'], amount: 100 }]);
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(sentOf('gm:check')).toEqual([{ player: 'Aria', skill: 'Perception', type: 'check' }]);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Item' }), 'Rope');
    await user.click(screen.getByRole('button', { name: 'Give' }));
    expect(sentOf('gm:give')).toEqual([{ player: 'Aria', item: 'Rope' }]);
  });
});
