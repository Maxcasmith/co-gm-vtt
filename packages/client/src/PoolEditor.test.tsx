// One screen for the plot hook and puzzle pools (api plotHookPool.ts, dungeon/puzzlePool.ts): Admin → Plot Hooks and
// Admin → Puzzles over the shared pool, and the co-GM's catalog over the game's own copy (docs/CO-GM.md, chunk 5a).
// Only where it reads and writes differs: that's `call`.
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PoolEditor, { type PoolCall } from './PoolEditor.tsx';

interface Entry { id: string; title: string; rawText: string; usedIn: unknown[] }
const BELL: Entry = { id: 'bell', title: 'The Drowned Bell', rawText: 'A bell rings under the lake.', usedIn: [] };

function setup(call: PoolCall) {
  render(<PoolEditor<Entry> noun="plot hook" title="Plot Hook Pool" sigil="📜" intro="Write an arc." newLabel="New arc" placeholder="e.g." emptyText="No plot hooks yet."
    call={call} counts={e => `${e.usedIn.length} uses`} details={e => <p>{`Details of ${e.title}`}</p>} />);
}
const listing = (items: Entry[]): PoolCall => vi.fn(async (path, method) => (method === 'GET' ? { items, total: items.length } : {}));

describe('the pool editor', () => {
  it('lists the pool, and opens an entry on its details and prose', async () => {
    const call = listing([BELL]);
    setup(call);
    await userEvent.click(await screen.findByRole('button', { name: /The Drowned Bell/ }));
    expect(screen.getByText('Details of The Drowned Bell')).toBeTruthy();
    expect(screen.getByDisplayValue('A bell rings under the lake.')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('?page=1&pageSize=10', 'GET');
  });

  it('saves a new entry, and says why when it is refused', async () => {
    const call = vi.fn<PoolCall>(async (_path, method) => {
      if (method === 'POST') throw new Error('AI is off for World Building in this game');
      return { items: [], total: 0 };
    });
    setup(call);
    await userEvent.type(screen.getByRole('textbox', { name: 'New arc' }), 'A bell.');
    await userEvent.click(screen.getByRole('button', { name: 'Normalize & Save' }));
    expect(call).toHaveBeenCalledWith('', 'POST', { rawText: 'A bell.' });
    expect(await screen.findByText('AI is off for World Building in this game')).toBeTruthy();
  });

  it('rewrites and deletes an entry', async () => {
    const call = listing([BELL]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    setup(call);
    await userEvent.click(await screen.findByRole('button', { name: /The Drowned Bell/ }));
    const prose = screen.getByDisplayValue('A bell rings under the lake.');
    await userEvent.clear(prose);
    await userEvent.type(prose, 'It stopped.');
    await userEvent.click(screen.getByRole('button', { name: 'Save & Re-normalize' }));
    expect(call).toHaveBeenCalledWith('/bell', 'PUT', { rawText: 'It stopped.' });
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(call).toHaveBeenCalledWith('/bell', 'DELETE'));
    expect(window.confirm).toHaveBeenCalledWith('Permanently delete this plot hook? This cannot be undone.');
  });
});
