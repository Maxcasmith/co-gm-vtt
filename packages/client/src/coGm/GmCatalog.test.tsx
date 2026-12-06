// The GM's catalog (docs/CO-GM.md, chunk 5a): the admin's plot hook and puzzle screens, over the game's own copy of
// each pool (api coGm/catalogRoutes.ts), for the VDM to pick from when tagged in.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import GmCatalog from './GmCatalog.tsx';

const urls: string[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  urls.push(`${init?.method ?? 'GET'} ${url.replace(/^.*\/api/, '/api')}`);
  if (init?.method === 'POST') return new Response(JSON.stringify({ error: 'AI is off for Dungeons in this game' }), { status: 400 });
  return new Response(JSON.stringify({ items: [], total: 0 }));
});
vi.stubGlobal('fetch', fetchMock);
afterEach(() => { urls.length = 0; });

describe("the GM's catalog", () => {
  it("lists the game's plot hooks, then its puzzles, and saves through the game's routes", async () => {
    const user = userEvent.setup();
    render(<GmCatalog campaignId="c1" platform="desktop" aiOn={false} />);
    expect(screen.getByRole('region', { name: 'Catalog' })).toBeTruthy();
    await waitFor(() => expect(urls).toContain('GET /api/campaigns/c1/gm/plot-hooks?page=1&pageSize=10'));
    expect(await screen.findByText('No plot hooks yet.')).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'Puzzles' }));
    await waitFor(() => expect(urls).toContain('GET /api/campaigns/c1/gm/puzzle-templates?page=1&pageSize=10'));
    await user.type(screen.getByRole('textbox', { name: 'New puzzle' }), 'A lock.');
    await user.click(screen.getByRole('button', { name: 'Normalize & Save' }));
    expect(await screen.findByText('AI is off for Dungeons in this game')).toBeTruthy();
    expect(urls).toContain('POST /api/campaigns/c1/gm/puzzle-templates');

  });
});
