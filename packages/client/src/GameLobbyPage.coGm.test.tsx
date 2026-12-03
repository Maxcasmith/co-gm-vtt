// The lobby of a co-GM game offers its owner the GM seat; nobody else, and never in a full-AI game.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import GameLobbyPage from './GameLobbyPage.tsx';
import { AppMetaProvider } from './AppMetaContext.tsx';

let mode: string | undefined;
let owner = true;

beforeEach(() => {
  mode = 'co-gm';
  owner = true;
  vi.stubGlobal('EventSource', class { addEventListener() {} close() {} onmessage = null; onerror = null; });
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    const body = url.endsWith('/api/campaigns/vale') ? { name: 'Vale', ...(mode ? { mode } : {}) }
      : url.endsWith('/session/control') ? { owner }
      : url.endsWith('/api/config') ? { platform: 'desktop', workflows: [], customProviders: [] }
      : /party|memorial|hall-of-fame|failures/.test(url) ? []
      : {};
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderLobby = () => render(<AppMetaProvider><GameLobbyPage campaignId="vale" /></AppMetaProvider>);

describe('Join as GM', () => {
  it('is offered to the owner of a co-GM game', async () => {
    renderLobby();
    expect(await screen.findByRole('button', { name: 'Join as GM' })).toBeInTheDocument();
  });

  it('is not offered to anyone else', async () => {
    owner = false;
    renderLobby();
    await waitFor(() => expect(screen.getByText('Vale')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Join as GM' })).toBeNull();
  });

  it('is never offered in a full-AI game', async () => {
    mode = undefined;
    renderLobby();
    await waitFor(() => expect(screen.getByText('Vale')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Join as GM' })).toBeNull();
  });
});
