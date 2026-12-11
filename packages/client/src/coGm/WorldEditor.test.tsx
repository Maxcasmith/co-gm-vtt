// The world editors (docs/CO-GM.md, chunk 3): the GM writes people, places, factions and lore by hand or with the AI,
// and picks which players know each one (their codex).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GmNpcForm } from 'shared';
import WorldEditor from './WorldEditor.tsx';
import { factionColour } from './drawFactions.ts';
import GmNpcs from './GmNpcs.tsx';
import NpcSidebar from './NpcSidebar.tsx';
import { useWorldEditor } from './useWorldEditor.ts';

const odile: GmNpcForm = {
  name: 'Odile Varn', role: 'Ferry keeper', race: 'Human', gender: 'Female', occupation: 'Ferrywoman', foundAt: 'the-low-ferry',
  personality: 'Careful.', motivation: 'Keep the ferry.', secret: 'Smuggles letters.', faction: 'Independent', crossFactionTie: '', extra: '',
};
const guild = { name: 'The Rope Guild', description: 'Ferry keepers.', region: '', seat: '', goals: 'Every crossing.', methods: 'Tolls.', extra: '' };
const HALE = { ...odile, name: 'Hale Morrow', role: 'Toll collector' };

let calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
let refuseDelete = false;
const reply = (url: string, method: string, body?: Record<string, unknown>): [number, unknown] => {
  if (method === 'DELETE') return refuseDelete ? [400, { error: 'Still linked from: quest Cross the river. Change those first' }] : [200, { ok: true }];
  if (url.endsWith('/gm/world/ai')) return [200, { forms: body!.part === 'factionNpcs' ? [HALE, { ...HALE, name: 'Bry Tallow' }, { ...HALE, name: 'Ness Ock' }] : [HALE] }];
  if (url.endsWith('/gm/world/lore')) return [200, method === 'PUT' ? { ok: true } : { Overview: 'A wet land.', 'Current State': '', Hooks: '', History: '', 'Trade Routes': '', Countdown: '' }];
  if (url.endsWith('/gm/codex')) return [200, { 'npc/odile-varn': ['Bex'] }];
  if (method === 'POST') return [200, { slug: (body as { slug?: string }).slug || 'new-slug' }];
  if (url.endsWith('/gm/world/npc')) return [200, [
    { kind: 'npc', slug: 'odile-varn', name: 'Odile Varn' },
    { kind: 'npc', slug: 'hale-morrow', name: 'Hale Morrow', role: 'Toll collector', faction: 'The Rope Guild', portrait: '/faces/hale.png' },
  ]];
  if (url.endsWith('/gm/world/location')) return [200, [{ kind: 'location', slug: 'the-low-ferry', name: 'The Low Ferry' }]];
  if (url.endsWith('/gm/world/faction')) return [200, [{ kind: 'faction', slug: 'the-rope-guild', name: 'The Rope Guild' }]];
  if (url.endsWith('/gm/world/npc/odile-varn')) return [200, { kind: 'npc', slug: 'odile-varn', form: odile, notes: 'Hums.' }];
  if (url.endsWith('/gm/world/faction/the-rope-guild')) return [200, { kind: 'faction', slug: 'the-rope-guild', form: guild, notes: '' }];
  return [200, {}];
};
beforeEach(() => {
  calls = []; refuseDelete = false;
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const [status, json] = reply(url, method, body);
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const onReveal = vi.fn();
/** A World section as the game page holds it: the page owns the editor. */
function Section({ aiOn, tab }: { aiOn: boolean; tab: 'faction' | 'lore' }) {
  const w = useWorldEditor('vale', 'web', onReveal, tab);
  return (
    <>
      {/* The folder tree's part: open a faction. */}
      {w.lists.faction.map(f => <button key={f.slug} type="button" onClick={() => void w.open(f.slug)}>{f.name}</button>)}
      <WorldEditor w={w} aiOn={aiOn} players={['Aria', 'Bex']} />
    </>
  );
}
const open = (aiOn = false, tab: 'faction' | 'lore' = 'faction') => render(<Section aiOn={aiOn} tab={tab} />);
/** The NPCs tab as the game page lays it out: the grid, and the sidebar's form. */
function Npcs({ aiOn }: { aiOn: boolean }) {
  const w = useWorldEditor('vale', 'web', onReveal, 'npc');
  return (
    <>
      <GmNpcs people={w.lists.npc} folder={null} onAll={() => {}} open={w.entry?.slug || null} onOpen={w.open} onDelete={slug => w.remove('npc', slug)} />
      <NpcSidebar w={w} aiOn={aiOn} players={['Aria', 'Bex']} />
    </>
  );
}
const openNpcs = (aiOn = false) => render(<Npcs aiOn={aiOn} />);
const posted = (path: string) => calls.filter(c => c.method === 'POST' && c.url.endsWith(path));

describe('the NPCs tab', () => {
  it('shows every person as a card, grouped by faction, the unaffiliated last', async () => {
    openNpcs();
    const guild = await screen.findByRole('region', { name: 'The Rope Guild' });
    expect(within(guild).getByRole('button', { name: /^Hale Morrow/ })).toHaveTextContent('Toll collector');
    expect(guild.querySelector('img')).toHaveAttribute('src', '/faces/hale.png');
    const groups = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);
    expect(groups).toEqual(['The Rope Guild', 'Independent']);
  });

  it('is not in the Factions section', async () => {
    open();
    await screen.findByRole('region', { name: 'Factions' });
    expect(screen.queryByRole('tab', { name: 'People' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New Person' })).toBeNull();
  });
});

describe('people and factions', () => {
  it("writes a new NPC: no Save until it has a name, and it posts every field", async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: 'New Person' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(screen.getByLabelText('Name'), 'Hale Morrow');
    await user.type(screen.getByLabelText('Secret'), 'Skims the tolls.');
    await user.selectOptions(screen.getByLabelText('Found at'), 'the-low-ferry');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/npc')).toHaveLength(1));
    expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ form: { name: 'Hale Morrow', secret: 'Skims the tolls.', foundAt: 'the-low-ferry', role: '' } });
  });

  it('opens one, edits it and saves over it, with its notes', async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const role = await screen.findByLabelText('Role');
    await user.clear(role);
    await user.type(role, 'Toll keeper');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/npc')).toHaveLength(1));
    expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ slug: 'odile-varn', form: { role: 'Toll keeper', secret: 'Smuggles letters.' }, notes: 'Hums.' });
  });

  it("shows why a delete was refused", async () => {
    refuseDelete = true;
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: 'Delete Odile Varn' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Still linked from: quest Cross the river');
  });

  it('opens on factions; places are made in the Settlements tab, not here', async () => {
    open();
    expect(screen.queryByRole('tab', { name: 'Places' })).toBeNull();
    await screen.findByRole('button', { name: 'The Rope Guild' });
    // No list of its own: the folder tree opens one.
    expect(within(screen.getByRole('region', { name: 'Factions' })).queryByRole('list')).toBeNull();
    expect(screen.getByRole('button', { name: 'New Faction' })).toBeTruthy();
  });
});

describe('a faction', () => {
  it('picks its own map colour, saved with it', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'The Rope Guild' }));
    const colour = await screen.findByLabelText('Map colour');
    expect(colour).toHaveValue(factionColour('the-rope-guild'));
    fireEvent.change(colour, { target: { value: '#123456' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/faction')[0]!.body).toMatchObject({ slug: 'the-rope-guild', form: { name: 'The Rope Guild', colour: '#123456' } }));
  });
});

describe('the AI helpers', () => {
  it('are not offered with World Building off', async () => {
    openNpcs(false);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'New Person' }));
    expect(screen.queryByRole('button', { name: /^AI:/ })).toBeNull();
  });

  it("write an entry from the GM's idea into the form, unsaved", async () => {
    const user = userEvent.setup();
    openNpcs(true);
    await user.click(await screen.findByRole('button', { name: 'New Person' }));
    await user.type(screen.getByLabelText('Idea for the AI'), 'a toll collector');
    await user.click(screen.getByRole('button', { name: 'AI: Write It' }));
    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Hale Morrow'));
    expect(posted('/gm/world/ai')[0]!.body).toMatchObject({ kind: 'npc', part: 'whole', idea: 'a toll collector' });
    expect(posted('/gm/world/npc')).toHaveLength(0);
  });

  it("write a faction's people, each saved on its own", async () => {
    const user = userEvent.setup();
    open(true);
    await user.click(await screen.findByRole('button', { name: 'The Rope Guild' }));
    await user.click(await screen.findByRole('button', { name: 'AI: Write Its People' }));
    const people = await screen.findByRole('region', { name: 'Its people' });
    expect(within(people).getByText(/Bry Tallow/)).toBeTruthy();
    await user.click(within(people).getByRole('button', { name: 'Save Hale Morrow' }));
    await waitFor(() => expect(posted('/gm/world/npc')).toHaveLength(1));
    expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ form: { name: 'Hale Morrow' } });
  });
});

describe('who knows it', () => {
  it('shows who knows the open entry and changes it', async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const aria = await screen.findByRole('button', { name: 'Aria knows it' });
    expect(aria).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Bex knows it' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(aria);
    expect(onReveal).toHaveBeenLastCalledWith('npc/odile-varn', ['Bex', 'Aria']);
    expect(screen.getByRole('button', { name: 'Aria knows it' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('lore', () => {
  it('writes a section', async () => {
    const user = userEvent.setup();
    open(false, 'lore');
    const overview = await screen.findByLabelText('Overview');
    await waitFor(() => expect((overview as HTMLTextAreaElement).value).toBe('A wet land.'));
    await user.type(overview, ' Reeds everywhere.');
    await user.click(screen.getByRole('button', { name: 'Save Overview' }));
    await waitFor(() => expect(calls.some(c => c.method === 'PUT' && c.url.endsWith('/gm/world/lore'))).toBe(true));
    expect(calls.find(c => c.method === 'PUT')!.body).toEqual({ section: 'Overview', text: 'A wet land. Reeds everywhere.' });
  });
});
