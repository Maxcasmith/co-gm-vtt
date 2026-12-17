// The Chronicle's graph and the records it leads to (docs/CO-GM.md, Chronicle and Records): a dot opens that thing, a
// record shows what's on file with its links, and Back retraces the links followed.
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chronicleKey, type ChronicleIndex, type ChroniclePage, type ChronicleRef } from 'shared';
import Chronicle from './Chronicle.tsx';
import { GRAPH_START } from './ChronicleGraph.tsx';
import EntityRecord from './EntityRecord.tsx';
import { useRecordTrail } from './useRecordTrail.ts';

const ODILE: ChronicleRef = { kind: 'npc', id: 'odile-varn', name: 'Odile Varn' };
const GUILD: ChronicleRef = { kind: 'faction', id: 'the-lantern-guild', name: 'The Lantern Guild' };
const HERMIT: ChronicleRef = { kind: 'npc', id: 'hermit', name: 'The Hermit' };
const INDEX: ChronicleIndex = { pages: [ODILE, HERMIT, GUILD], edges: [{ from: 'npc/odile-varn', to: 'faction/the-lantern-guild', why: 'faction' }] };
const PAGES: Record<string, ChroniclePage> = {
  'npc/odile-varn': {
    ref: ODILE, facts: [['Role', 'Ferry keeper'], ['Last updated', '2026-12-14']],
    sections: [{ title: 'DM Notes', blocks: [{ type: 'list', items: [['Owes ', GUILD, ' a favour.']] }] }],
    links: [{ ref: GUILD, why: 'faction' }], backlinks: [],
  },
  'faction/the-lantern-guild': { ref: GUILD, facts: [], sections: [], links: [], backlinks: [{ ref: ODILE, why: 'faction' }] },
};
vi.stubGlobal('fetch', vi.fn(async (url: string) => {
  const path = url.replace(/^.*\/gm\/chronicle\/?/, '');
  const body = path ? PAGES[path] : INDEX;
  return body ? new Response(JSON.stringify(body)) : new Response(JSON.stringify({ error: 'No such page' }), { status: 404 });
}));
afterEach(() => vi.clearAllMocks());

function Graph({ current = null, onOpen = () => {} }: { current?: string | null; onOpen?: (ref: ChronicleRef) => void }) {
  const [look, setLook] = useState(GRAPH_START);
  return <Chronicle campaignId="c1" platform="desktop" version={0} current={current} look={look} onLook={setLook} onOpen={onOpen} onRefresh={() => {}} />;
}

/** One record at a time, each link opening the next, as the page's windows do. */
function Records({ first, hide }: { first: string; hide?: { facts?: string[] } }) {
  const [of, setOf] = useState(first);
  const trail = useRecordTrail(ref => setOf(chronicleKey(ref)));
  return <EntityRecord campaignId="c1" platform="desktop" of={of} version={0} trail={trail} {...(hide ? { hide } : {})} />;
}

describe('the graph', () => {
  it('opens what a dot stands for', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<Graph onOpen={onOpen} />);
    await user.click(await screen.findByRole('button', { name: 'Factions: The Lantern Guild' }));
    expect(onOpen).toHaveBeenCalledWith(GUILD);
  });

  it('lights the one asked for, and says so when it has no links instead of dimming the rest', async () => {
    const { unmount } = render(<Graph current="npc/odile-varn" />);
    expect(await screen.findByRole('button', { name: 'People: Odile Varn' })).toHaveClass('gm-chronicle-node--current');
    expect(screen.getByRole('button', { name: 'Factions: The Lantern Guild' })).toHaveClass('gm-chronicle-node--near');
    unmount();
    render(<Graph current="npc/hermit" />);
    expect(await screen.findByText("The Hermit isn't linked to anything yet.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'People: Odile Varn' })).not.toHaveClass('gm-chronicle-node--far');
  });

  it("draws a hero with no links, and doesn't dim the rest when they're the one opened", async () => {
    INDEX.pages.push({ kind: 'hero', id: 'aria', name: 'Aria' });
    render(<Graph current="hero/aria" />);
    expect(await screen.findByRole('button', { name: 'Heroes: Aria' })).toHaveClass('gm-chronicle-node--current');
    expect(screen.getByRole('button', { name: 'People: Odile Varn' })).not.toHaveClass('gm-chronicle-node--far');
    INDEX.pages.pop();
  });

  it('lights the dot under the cursor and its links, fading the rest, until the cursor leaves', async () => {
    const user = userEvent.setup();
    INDEX.pages.push({ kind: 'hero', id: 'aria', name: 'Aria' });
    render(<Graph />);
    const odile = await screen.findByRole('button', { name: 'People: Odile Varn' });
    const guild = screen.getByRole('button', { name: 'Factions: The Lantern Guild' }), aria = screen.getByRole('button', { name: 'Heroes: Aria' });
    await user.hover(odile);
    expect(odile).toHaveClass('gm-chronicle-node--current');
    expect(guild).toHaveClass('gm-chronicle-node--near');
    expect(aria).toHaveClass('gm-chronicle-node--far');
    await user.unhover(odile);
    for (const dot of [odile, guild, aria]) expect(dot.getAttribute('class')).not.toMatch(/--(current|near|far)/);
    INDEX.pages.pop();
  });

  it('hides a kind', async () => {
    const user = userEvent.setup();
    render(<Graph />);
    await screen.findByRole('button', { name: 'People: Odile Varn' });
    await user.click(screen.getByRole('checkbox', { name: 'Factions' }));
    expect(screen.queryByRole('button', { name: 'Factions: The Lantern Guild' })).toBeNull();
  });

  it("keeps the browser's menu shut: a right-drag pans it", async () => {
    render(<Graph />);
    const graph = await screen.findByRole('img', { name: "How the campaign's records connect" });
    expect(fireEvent.contextMenu(graph)).toBe(false); // the default (the menu) was prevented
  });
});

describe('a record', () => {
  it('shows what is on file, follows a link in its text, and goes Back', async () => {
    const user = userEvent.setup();
    render(<Records first="npc/odile-varn" />);
    expect(await screen.findByRole('article', { name: 'Record: Odile Varn' })).toBeInTheDocument();
    expect(screen.getByText('Ferry keeper')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull(); // nothing followed yet
    const inText = screen.getAllByRole('button', { name: 'The Lantern Guild' }).find(b => b.classList.contains('gm-chronicle-inline'))!;
    await user.click(inText);
    expect(await screen.findByRole('article', { name: 'Record: The Lantern Guild' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Linked from' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('article', { name: 'Record: Odile Varn' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('leaves out what the form beside it already shows', async () => {
    render(<Records first="npc/odile-varn" hide={{ facts: ['Role'] }} />);
    expect(await screen.findByText('2026-12-14')).toBeInTheDocument();
    expect(screen.queryByText('Ferry keeper')).toBeNull();
    expect(screen.queryByRole('heading', { name: /Odile Varn/ })).toBeNull(); // the form has the name
  });

  it('says when nothing is on file', async () => {
    render(<Records first="location/nowhere" />);
    expect(await screen.findByText('Nothing on file yet.')).toBeInTheDocument();
  });
});
