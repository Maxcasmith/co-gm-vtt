// The Chronicle (docs/CO-GM.md "Chronicle"): the GM picks a page from the index, reads it, follows a link to another
// page and comes Back; the graph shows the pages and opens one on a click; Edit goes where the page is edited.
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChronicleIndex, ChroniclePage } from 'shared';
import Chronicle, { ChronicleIndex as ChronicleList } from './Chronicle.tsx';
import { useChronicle } from './useChronicle.ts';

const ODILE = { kind: 'npc' as const, id: 'odile-varn', name: 'Odile Varn' };
const GUILD = { kind: 'faction' as const, id: 'the-lantern-guild', name: 'The Lantern Guild' };
const INDEX: ChronicleIndex = { pages: [ODILE, GUILD], edges: [{ from: 'npc/odile-varn', to: 'faction/the-lantern-guild', why: 'faction' }] };
const PAGES: Record<string, ChroniclePage> = {
  'npc/odile-varn': {
    ref: ODILE, facts: [['Role', 'Ferry keeper']],
    sections: [{ title: 'DM Notes', blocks: [{ type: 'list', items: [['Owes ', GUILD, ' a favour.']] }] }],
    links: [{ ref: GUILD, why: 'faction' }], backlinks: [],
    edit: { key: 'npc/odile-varn', kind: 'npc', id: 'odile-varn', name: 'Odile Varn' },
  },
  'faction/the-lantern-guild': { ref: GUILD, facts: [], sections: [{ title: 'Profile', blocks: [{ type: 'paragraph', text: ['Lamp-lighters.'] }] }], links: [], backlinks: [{ ref: ODILE, why: 'faction' }] },
};
vi.stubGlobal('fetch', vi.fn(async (url: string) => {
  const path = url.replace(/^.*\/gm\/chronicle\/?/, '');
  return new Response(JSON.stringify(path ? PAGES[path] : INDEX));
}));
afterEach(() => vi.clearAllMocks());

/** The window and its list in Context over one state, as the page draws them; `first`: a page opened from outside
 * (Folders' "Open in Chronicle"). */
function Seat({ onEdit = () => {}, first }: { onEdit?: (edit: NonNullable<ChroniclePage['edit']>) => void; first?: string }) {
  const c = useChronicle('c1', 'desktop');
  const { open } = c;
  useEffect(() => { if (first) open(first); }, [first, open]);
  return <><ChronicleList c={c} /><Chronicle c={c} onEdit={onEdit} /></>;
}

describe('the Chronicle', () => {
  it('opens on the graph, with Edit in its place but off: there is no page to edit', async () => {
    render(<Seat />);
    expect(await screen.findByRole('img', { name: "How the campaign's records connect" })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Graph' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
  });

  it('opens a page from the list, follows a link in its text, and comes back', async () => {
    const user = userEvent.setup();
    render(<Seat />);
    const list = await screen.findByRole('navigation', { name: 'Chronicle pages' });
    await user.click(await within(list).findByRole('button', { name: 'Odile Varn' }));
    expect(await screen.findByRole('article', { name: 'Odile Varn' })).toBeTruthy();
    expect(screen.getByText('Ferry keeper')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'DM Notes' })).toBeTruthy();
    // The guild, named in her notes, is a link.
    const inText = screen.getAllByRole('button', { name: 'The Lantern Guild' }).find(b => b.classList.contains('gm-chronicle-inline'))!;
    await user.click(inText);
    expect(await screen.findByRole('article', { name: 'The Lantern Guild' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Linked from' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('article', { name: 'Odile Varn' })).toBeTruthy();
  });

  it('searches the list', async () => {
    const user = userEvent.setup();
    render(<Seat />);
    const list = await screen.findByRole('navigation', { name: 'Chronicle pages' });
    await within(list).findByRole('button', { name: 'Odile Varn' });
    await user.type(screen.getByRole('searchbox', { name: 'Search the chronicle' }), 'lantern');
    expect(within(list).queryByRole('button', { name: 'Odile Varn' })).toBeNull();
    expect(within(list).getByRole('button', { name: 'The Lantern Guild' })).toBeTruthy();
  });

  it("keeps the browser's menu shut on the graph: a right-drag pans it", async () => {
    render(<Seat />);
    const graph = await screen.findByRole('img', { name: "How the campaign's records connect" });
    expect(fireEvent.contextMenu(graph)).toBe(false); // the default (the menu) was prevented
  });

  it('opens a page from a graph dot', async () => {
    const user = userEvent.setup();
    render(<Seat />);
    await user.click(await screen.findByRole('button', { name: 'Factions: The Lantern Guild' }));
    expect(await screen.findByRole('article', { name: 'The Lantern Guild' })).toBeTruthy();
  });

  it('opens a page asked for from Folders, and its Edit goes where it is edited', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<Seat onEdit={onEdit} first="npc/odile-varn" />);
    await screen.findByRole('article', { name: 'Odile Varn' });
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledWith({ key: 'npc/odile-varn', kind: 'npc', id: 'odile-varn', name: 'Odile Varn' });
  });
});
