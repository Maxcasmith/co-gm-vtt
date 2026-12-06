// The lobby of a co-GM game offers the GM seat in the Character select, behind the owner's account password; never in
// a full-AI game.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import GameLobbyPage from './GameLobbyPage.tsx';
import { AppMetaProvider } from './AppMetaContext.tsx';

let mode: string | undefined;
let party: { id: string; name: string }[] = [];
const fetchMock = vi.fn();
const stored = new Map<string, string>();

beforeEach(() => {
  mode = 'co-gm';
  party = [];
  stored.clear();
  // The test environment's own localStorage isn't usable here: a plain one in its place.
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k), key: (i: number) => [...stored.keys()][i] ?? null,
    get length() { return stored.size; },
  });
  vi.stubGlobal('EventSource', class { addEventListener() {} close() {} onmessage = null; onerror = null; });
  fetchMock.mockImplementation((url: string) => {
    const [status, body] = url.endsWith('/api/campaigns/vale') ? [200, { name: 'Vale', ...(mode ? { mode } : {}) }]
      : url.endsWith('/gm/login') ? [200, { token: 'gm-token' }]
      : url.endsWith('/api/config') ? [200, { platform: 'desktop', workflows: [], customProviders: [] }]
      : url.endsWith('/party') ? [200, party]
      : /memorial|hall-of-fame|failures/.test(url) ? [200, []]
      : [200, {}];
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const renderLobby = () => render(<AppMetaProvider><GameLobbyPage campaignId="vale" /></AppMetaProvider>);

describe('the GM seat', () => {
  it('is in the Character select of a co-GM game, picked when nobody has joined yet', async () => {
    renderLobby();
    const select = await screen.findByRole('combobox', { name: 'Character' });
    await waitFor(() => expect(select).toHaveValue('__gm__'));
    expect(screen.getByRole('option', { name: 'Game Master' })).toBeInTheDocument();
    expect(screen.getByLabelText('Account Password')).toBeInTheDocument();
  });

  it('sits beside the heroes, and a hero keeps the character password', async () => {
    party = [{ id: 'aria-1', name: 'Aria' }];
    renderLobby();
    const select = await screen.findByRole('combobox', { name: 'Character' });
    await screen.findByRole('option', { name: 'Aria' });
    fireEvent.change(select, { target: { value: 'aria-1' } });
    expect(screen.getByLabelText('Character Password')).toBeInTheDocument();
  });

  it('logs in with the password and keeps the token', async () => {
    renderLobby();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Character' })).toHaveValue('__gm__'));
    fireEvent.change(screen.getByLabelText('Account Password'), { target: { value: 'owner-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(localStorage.getItem('vtt-gm-login:vale')).toBe('gm-token'));
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/gm/login'))!;
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ password: 'owner-pass' });
  });

  it('a saved GM login shows as playing, and can be left', async () => {
    localStorage.setItem('vtt-gm-login:vale', 'gm-token');
    renderLobby();
    expect(await screen.findByText('Game Master')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not you? Switch character' }));
    expect(localStorage.getItem('vtt-gm-login:vale')).toBeNull();
    expect(await screen.findByRole('combobox', { name: 'Character' })).toBeInTheDocument();
  });

  it('is never offered in a full-AI game', async () => {
    mode = undefined;
    party = [{ id: 'aria-1', name: 'Aria' }];
    renderLobby();
    await screen.findByRole('option', { name: 'Aria' });
    expect(screen.queryByRole('option', { name: 'Game Master' })).toBeNull();
  });
});
