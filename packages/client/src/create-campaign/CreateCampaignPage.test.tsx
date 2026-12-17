// The create journey's first choice: a full-AI game (the journey as it always was) or a co-GM game — an empty world
// for a human GM, named, its AI switches picked, made with no generation.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CreateCampaignPage from './CreateCampaignPage.tsx';
import { AppMetaProvider } from '../AppMetaContext.tsx';

type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];
let createAnswer: { status: number; body: unknown } = { status: 200, body: { id: 'ashen-vale', name: 'Ashen Vale' } };

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

beforeEach(() => {
  calls = [];
  createAnswer = { status: 200, body: { id: 'ashen-vale', name: 'Ashen Vale' } };
  window.history.replaceState(null, '', '/create');
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith('/api/campaigns/co-gm')) return json(createAnswer.body, createAnswer.status);
    if (url.endsWith('/api/config')) return json({ platform: 'desktop' });
    if (url.endsWith('/game-password')) return json({ ok: true });
    return json([]); // compendium, adventures
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderPage = () => render(<AppMetaProvider><CreateCampaignPage /></AppMetaProvider>);
const next = () => screen.getByRole('button', { name: 'Next' });
const toggle = (label: string) => screen.getByRole('switch', { name: label });

async function toSwitches(user: ReturnType<typeof userEvent.setup>, name = 'Ashen Vale') {
  await user.click(screen.getByRole('button', { name: /Co-GM/ }));
  await user.click(next());
  await user.type(screen.getByLabelText(/Game Name/), name);
  await user.click(next());
}

describe('mode step', () => {
  it('opens on the Full AI / Co-GM choice, with Next off until one is picked', () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'How Will You Run It?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Full AI/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Co-GM/ })).toBeInTheDocument();
    expect(next()).toBeDisabled();
  });

  it('Full AI goes on to the journey as it always was', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Full AI/ }));
    await user.click(next());
    expect(screen.getByRole('heading', { level: 1, name: 'Start a New Game' })).toBeInTheDocument();
  });

  it('a ?tags= hand-off from the web still lands straight on the prompts (a full-AI game)', () => {
    window.history.replaceState(null, '', '/create?tags=grim,coastal');
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Describe Your World' })).toBeInTheDocument();
  });
});

describe('co-GM path', () => {
  it('asks for a name, with Next off until there is one and the passwords match', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Co-GM/ }));
    await user.click(next());
    expect(screen.getByRole('heading', { level: 1, name: 'Name Your Game' })).toBeInTheDocument();
    expect(next()).toBeDisabled();
    await user.type(screen.getByLabelText(/Game Name/), 'Ashen Vale');
    expect(next()).toBeEnabled();
    await user.type(screen.getByLabelText(/Game Password/), 'secret');
    expect(next()).toBeDisabled();
    await user.type(screen.getByLabelText(/Confirm Password/), 'secret');
    expect(next()).toBeEnabled();
  });

  it('shows every AI switch, all off', async () => {
    const user = userEvent.setup();
    renderPage();
    await toSwitches(user);
    expect(screen.getByRole('heading', { level: 1, name: 'Pick Your AI Help' })).toBeInTheDocument();
    // The nine sections; their areas are folded away.
    expect(screen.getAllByRole('switch', { checked: false })).toHaveLength(9);
    expect(screen.queryAllByRole('switch', { checked: true })).toHaveLength(0);
  });

  it('makes the game with the picked switches, and never asks for generation', async () => {
    const user = userEvent.setup();
    renderPage();
    await toSwitches(user);
    await user.click(toggle('Narration'));
    expect(toggle('Narration')).toBeChecked();
    await user.click(screen.getByRole('button', { name: /^.?Narration/ }));
    await user.click(toggle('Room Descriptions'));
    await user.click(screen.getByRole('button', { name: 'Create Game' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enter the Lobby' })).toBeInTheDocument());

    const made = calls.find(c => c.url.endsWith('/api/campaigns/co-gm'))!;
    expect(made.init?.method).toBe('POST');
    const body = JSON.parse(String(made.init?.body)) as { name: string; ai: Record<string, boolean>; aiOff: string[] };
    expect(body.name).toBe('Ashen Vale');
    expect(body.ai.narration).toBe(true);
    expect(body.aiOff).toEqual(['roomDescriptions']);
    expect(Object.entries(body.ai).filter(([g]) => g !== 'narration').every(([, on]) => on === false)).toBe(true);
    expect(calls.some(c => /\/api\/campaigns\/(generate|concepts)/.test(c.url))).toBe(false);
    // Nothing is generated: the done screen must not say it is.
    expect(screen.queryByText(/generated in the background/)).toBeNull();
    expect(screen.getByText(/empty world is ready/)).toBeInTheDocument();
  });

  it('sets the game password once the game exists', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /Co-GM/ }));
    await user.click(next());
    await user.type(screen.getByLabelText(/Game Name/), 'Locked Keep');
    await user.type(screen.getByLabelText(/Game Password/), 'secret');
    await user.type(screen.getByLabelText(/Confirm Password/), 'secret');
    await user.click(next());
    await user.click(screen.getByRole('button', { name: 'Create Game' }));
    await waitFor(() => expect(calls.some(c => c.url.endsWith('/ashen-vale/game-password'))).toBe(true));
    const put = calls.find(c => c.url.endsWith('/game-password'))!;
    expect(JSON.parse(String(put.init?.body))).toEqual({ gamePassword: 'secret' });
  });

  it('shows the server\'s refusal and a way back', async () => {
    createAnswer = { status: 403, body: { error: 'A co-GM game is made on the machine running the game: its GM plays from there.' } };
    const user = userEvent.setup();
    renderPage();
    await toSwitches(user);
    await user.click(screen.getByRole('button', { name: 'Create Game' }));
    const main = await screen.findByText(/made on the machine running the game/);
    expect(main).toBeInTheDocument();
    expect(within(document.body).getByRole('button', { name: 'Back to Create' })).toBeInTheDocument();
  });
});
