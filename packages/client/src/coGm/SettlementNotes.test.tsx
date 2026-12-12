// A settlement's DM notes, in their own pane (docs/CO-GM.md, Settlements): saved alone, the rest of its form as stored.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SettlementNotes from './SettlementNotes.tsx';

const posts: unknown[] = [];
vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ slug: 'ferrytown' })); }
  return new Response(JSON.stringify({ kind: 'location', slug: 'ferrytown', form: { name: 'Ferrytown', description: 'Wet.', kind: 'town', in: '', people: [], dmNotes: 'Old notes' }, notes: '' }));
}));
afterEach(() => { posts.length = 0; });

describe("a settlement's DM notes", () => {
  it('saves the notes, keeping the rest of its form as stored', async () => {
    const user = userEvent.setup();
    render(<SettlementNotes campaignId="c" platform="web" slug="ferrytown" />);
    const box = await screen.findByDisplayValue('Old notes');
    expect(screen.getByRole('button', { name: 'Save Notes' })).toBeDisabled();
    await user.clear(box);
    await user.type(box, 'The mayor lies');
    await user.click(screen.getByRole('button', { name: 'Save Notes' }));
    await waitFor(() => expect(posts).toEqual([{ slug: 'ferrytown', form: { name: 'Ferrytown', description: 'Wet.', kind: 'town', in: '', people: [], dmNotes: 'The mayor lies' } }]));
  });

  it('holds notes typed and not saved through a reload, and drops them once saved', async () => {
    const user = userEvent.setup();
    const first = render(<SettlementNotes campaignId="c" platform="web" slug="ferrytown" />);
    await user.type(await screen.findByDisplayValue('Old notes'), ', but kindly');
    first.unmount();
    render(<SettlementNotes campaignId="c" platform="web" slug="ferrytown" />);
    expect(await screen.findByDisplayValue('Old notes, but kindly')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Notes' }));
    await waitFor(() => expect(localStorage.getItem('gm-held:c:town:notes:ferrytown')).toBeNull());
  });
});
