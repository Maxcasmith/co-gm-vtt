// The game owner's link to their Discord bot (docs/CO-GM.md "Discord bot"): make a bot key, shown once, to paste into
// the bot running on their own machine.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DiscordBotPanel, { DiscordBotOverlay } from './DiscordBotPanel.tsx';

let linked = false;
const urls: string[] = [];
vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
  urls.push(`${init?.method ?? 'GET'} ${url.replace(/^.*\/api/, '/api')}`);
  if (init?.method === 'POST') { linked = true; return new Response(JSON.stringify({ key: 'k'.repeat(43) })); }
  return new Response(JSON.stringify({ linked }));
}));
afterEach(() => { urls.length = 0; linked = false; });

describe('the Discord bot panel', () => {
  it('makes a key and shows it once, with the game id the bot needs', async () => {
    const user = userEvent.setup();
    render(<DiscordBotPanel campaignId="c1" platform="desktop" />);
    expect(await screen.findByText('No bot linked yet.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Make Bot Key' }));
    expect(urls).toContain('POST /api/campaigns/c1/discord/key');
    expect((screen.getByRole('textbox', { name: 'Bot key' }) as HTMLInputElement).value).toBe('k'.repeat(43));
    expect((screen.getByRole('textbox', { name: 'Game id' }) as HTMLInputElement).value).toBe('c1');
  });

  it('offers a new key once linked, saying the old one stops working', async () => {
    linked = true;
    render(<DiscordBotPanel campaignId="c1" platform="desktop" />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'New Bot Key' })).toBeTruthy());
    expect(screen.getByText(/old key stops working/)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Bot key' })).toBeNull();
  });
});

describe('the Discord bot window in a full-AI game', () => {
  it('opens from the menu and closes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { rerender } = render(<DiscordBotOverlay open={false} onClose={onClose} campaignId="c1" platform="desktop" />);
    expect(screen.queryByRole('region', { name: 'Discord bot' })).toBeNull();
    rerender(<DiscordBotOverlay open onClose={onClose} campaignId="c1" platform="desktop" />);
    expect(screen.getByRole('region', { name: 'Discord bot' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
