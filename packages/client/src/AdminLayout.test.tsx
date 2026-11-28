// The admin gate as the browser sees it: locked until the admin logs in, and every admin request after
// that carries the credential. Written before the shared-admin-password → account-password migration and
// kept passing across it: only the helpers under "AUTH-SENSITIVE HELPERS" know what the credential is.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminLayout from './AdminLayout.tsx';
import { AppMetaProvider } from './AppMetaContext.tsx';
import { Component, type ReactNode } from 'react';

// ── AUTH-SENSITIVE HELPERS ───────────────────────────────────────────────────────────────────────
const ADMIN_PASSWORD = 'gate-test-admin';

/** What the server answers to a correct admin login. */
const ADMIN_TOKEN = 'issued-admin-token';

function loginSuccess(): unknown {
  return { ok: true, token: ADMIN_TOKEN };
}

/** The headers every admin request must carry once logged in. */
function expectedAdminHeaders(): Record<string, string> {
  return { 'x-admin-token': ADMIN_TOKEN };
}
// ─────────────────────────────────────────────────────────────────────────────────────────────────

type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];
let loginOk = true;

const VIEW = { x: 50, y: 50, zoom: 100 };
const DIRECTION = {
  pack: { kind: 'dungeon', title: 'The Mill', hidden: [] },
  roadmap: {
    speaker: { who: 'a narrator', person: 'second', stance: 'The narrator thinks someone waited too long.' },
    want: 'Who is still inside the mill.', obstacle: 'the dark', stake: 'the workers', handoff: 'at the mill door',
    echo: { phrase: 'the bell keeps ringing', firstMeaning: 'a call', lastMeaning: 'a warning' }, motif: 'the bell', keepOpen: [],
    beats: [{ id: 'b1', purpose: 'handoff', happens: 'A bell rings.', feelingBefore: 'calm', feelingAfter: 'uneasy', link: '', facts: [] }],
  },
  cast: { people: [], things: [{ id: 'bell', name: 'the bell', traits: 'bronze' }] },
  script: { beats: [{ beat: 'b1', lines: ['You hear a bell under the floor.'] }] },
  composition: { look: { medium: 'painterly', palette: 'grey', light: 'lamp' }, shots: [{ id: 's1', beat: 'b1', framing: 'detail', says: 'The bell, close.', light: 'lamp', layers: [{ role: 'plate', shows: 'a bell', reuse: null, depth: 1, fade: 'none' }] }] },
  review: { listening: { who: 'you', wants: 'to go in', stakes: 'workers', whereItEnds: 'the door', unclear: [] }, verdict: { script: { pass: true, notes: [] }, pictures: { pass: true, notes: [] } } },
  problems: { roadmap: [], cast: [], script: [], composition: [] },
  revised: [],
  film: {
    version: 2, kind: 'dungeon', speaker: 'a narrator',
    assets: [{ id: 's1-plate', role: 'plate', canvas: 'landscape', transparent: false, prompt: 'A bell.' }],
    shots: [{ id: 's1', beat: 'b1', canvas: 'landscape', lines: ['You hear a bell under the floor.'], camera: { from: VIEW, to: VIEW, easing: 'linear' }, layers: [{ asset: 's1-plate', depth: 1 }], holdMs: 900, transition: { effect: 'fade-black', ms: 1200 } }],
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  calls = [];
  loginOk = true;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith('/api/admin/auth')) return loginOk ? json(loginSuccess()) : json({ ok: false });
    if (url.endsWith('/api/config')) return json({ platform: 'desktop', isDev: false });
    if (url.endsWith('/api/admin/storyboards/direct')) return json(DIRECTION);
    if (url.endsWith('/api/admin/storyboards/archive')) return json([{ id: 'run-1', at: '2026-11-28T12:00:00.000Z', kind: 'character', title: 'Archived Hero', source: 'probe', model: 'openai/gpt-oss-20b', drawn: false }]);
    if (url.endsWith('/api/admin/storyboards/archive/run-1')) return json({ id: 'run-1', at: '2026-11-28T12:00:00.000Z', kind: 'dungeon', title: 'The Mill', source: 'probe', direction: DIRECTION });
    return json([]);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function headersOf(call: Call): Record<string, string> {
  return Object.fromEntries(new Headers(call.init?.headers).entries());
}
const adminCalls = () => calls.filter(c => c.url.includes('/api/admin/') && !c.url.endsWith('/api/admin/auth'));
const loginCalls = () => calls.filter(c => c.url.endsWith('/api/admin/auth'));

function renderGate() {
  render(<AppMetaProvider><AdminLayout initialTab="campaigns" /></AppMetaProvider>);
}

async function logIn(password = ADMIN_PASSWORD, submit: 'click' | 'enter' = 'click') {
  const user = userEvent.setup();
  await user.type(screen.getByPlaceholderText('Password'), password);
  if (submit === 'enter') await user.keyboard('{Enter}');
  else await user.click(screen.getByRole('button', { name: 'Enter' }));
}

describe('admin gate', () => {
  it('starts locked and sends no admin requests', () => {
    renderGate();
    expect(screen.getByPlaceholderText('Password')).toBeInTheDocument();
    expect(adminCalls()).toHaveLength(0);
  });

  it('posts the typed password to /api/admin/auth', async () => {
    renderGate();
    await logIn();
    await waitFor(() => expect(loginCalls()).toHaveLength(1));
    expect(loginCalls()[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(loginCalls()[0]!.init?.body))).toEqual({ password: ADMIN_PASSWORD });
  });

  it('unlocks on a correct login', async () => {
    renderGate();
    await logIn();
    await waitFor(() => expect(screen.queryByPlaceholderText('Password')).not.toBeInTheDocument());
  });

  it('unlocks with the Enter key too', async () => {
    renderGate();
    await logIn(ADMIN_PASSWORD, 'enter');
    await waitFor(() => expect(screen.queryByPlaceholderText('Password')).not.toBeInTheDocument());
  });

  it('stays locked, shows an error and clears the field on a wrong login', async () => {
    loginOk = false;
    renderGate();
    await logIn('wrong');
    expect(await screen.findByText('Incorrect password')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Password')).toHaveValue('');
    expect(adminCalls()).toHaveLength(0);
  });

  it('never sends the typed password anywhere but the login', async () => {
    renderGate();
    await logIn();
    await waitFor(() => expect(adminCalls().length).toBeGreaterThan(0));
    for (const call of calls.filter(c => !c.url.endsWith('/api/admin/auth'))) {
      expect(JSON.stringify(headersOf(call))).not.toContain(ADMIN_PASSWORD);
      expect(headersOf(call)).not.toHaveProperty('x-admin-password');
    }
  });

  it('sends the admin credential on admin requests after login', async () => {
    renderGate();
    await logIn();
    await waitFor(() => expect(adminCalls().length).toBeGreaterThan(0));
    for (const call of adminCalls()) expect(headersOf(call)).toMatchObject(expectedAdminHeaders());
  });

  it('lists archived storyboards and opens one to replay', async () => {
    render(<AppMetaProvider><AdminLayout initialTab="home" /></AppMetaProvider>);
    await logIn();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /storyboards/i }));
    expect(await screen.findByText('Archived Hero')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByText('Who is still inside the mill.')).toBeInTheDocument();
  });

  it('opens Storyboards from Admin Home and directs a written brief', async () => {
    render(<AppMetaProvider><AdminLayout initialTab="home" /></AppMetaProvider>);
    await logIn();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /storyboards/i }));
    await user.selectOptions(screen.getByLabelText('Source'), 'brief');
    await user.selectOptions(screen.getByLabelText('Type'), 'dungeon');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'The Mill' } });
    fireEvent.change(screen.getByLabelText('Material'), { target: { value: 'A bell rings beneath the mill.' } });
    await user.click(screen.getByRole('button', { name: 'Direct storyboard' }));
    expect(await screen.findByText('Who is still inside the mill.')).toBeInTheDocument();
    expect(screen.getAllByText(/You hear a bell under the floor/).length).toBeGreaterThan(0);
    expect(screen.getByText('The bell, close.')).toBeInTheDocument();
    const call = adminCalls().find(c => c.url.endsWith('/storyboards/direct'));
    expect(headersOf(call!)).toMatchObject(expectedAdminHeaders());
    expect(JSON.parse(String(call?.init?.body))).toEqual({ kind: 'dungeon', title: 'The Mill', material: 'A bell rings beneath the mill.' });
  });
});

// Server-side admin-gated GETs (api src/routes/adminGate.test.ts holds the full list) — what a page may fetch on open.
const GATED_GET = [/\/api\/admin\//, /\/api\/config\/custom-providers$/, /\/api\/music$/, /\/api\/npc-faces$/, /\/api\/compendium\/[^/]+$/];
const isGated = (url: string) => GATED_GET.some(re => re.test(url.split('?')[0]!)) && !url.endsWith('/api/admin/auth');

// The fake api answers every page with [] — pages that expect another shape crash after their fetch has
// already been recorded, which is all these tests look at. The boundary keeps that crash from failing the run.
class SwallowErrors extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

// Tabs whose page makes a gated request as soon as it opens; the rest only do on a click (covered by
// adminHeaders.test.ts, which checks every file sends the credential through one helper).
const GATED_ON_OPEN = new Set(['campaigns', 'faces', 'jukebox', 'plot-hooks', 'puzzles', 'custom-providers']);

const TABS = ['campaigns', 'saved-adventures', 'modules', 'content-sources', 'tiles', 'props', 'icons', 'items', 'bestiary', 'faces',
  'jukebox', 'loading', 'plot-hooks', 'puzzles', 'workflows', 'custom-providers'] as const;

describe.each(TABS)('admin tab %s', (tab) => {
  it('sends the admin credential on every gated request it makes on open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<SwallowErrors><AppMetaProvider><AdminLayout initialTab={tab} /></AppMetaProvider></SwallowErrors>);
    await logIn();
    await new Promise(r => setTimeout(r, 50)); // let mount effects fire their fetches
    if (GATED_ON_OPEN.has(tab)) expect(calls.filter(c => isGated(c.url)).length).toBeGreaterThan(0);
    for (const call of calls.filter(c => isGated(c.url))) expect(headersOf(call)).toMatchObject(expectedAdminHeaders());
  });
});
