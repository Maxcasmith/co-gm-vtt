// The GM's magic items (docs/CO-GM.md, chunk 3b): the players' builder, parts and points and rarity, with no price and
// no point cap — warned, never stopped, when an item goes past what suits the party.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ItemDesign } from 'shared';
import GmItemBuilder from './GmItemBuilder.tsx';

const WARD_RING: ItemDesign = { name: 'Ring of the Five Winds', base: { kind: 'wondrous', form: 'ring' }, parts: ['Fire', 'Cold', 'Lightning', 'Acid', 'Thunder'].map(damageType => ({ kind: 'resistance' as const, damageType })) };
let calls: { url: string; method: string; body?: { design?: ItemDesign; id?: string } }[] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const json = url.endsWith('/api/spells') ? []
      : method === 'DELETE' ? { ok: true }
        : method === 'POST' ? { id: body?.id || 'new-id' }
          : url.endsWith('/gm/magic-items/ring') ? { id: 'ring', design: WARD_RING }
            : url.endsWith('/gm/magic-items') ? [{ id: 'ring', name: 'Ring of the Five Winds', points: 40 }]
              : {};
    return Promise.resolve(new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const open = (partyLevel = 1) => render(<GmItemBuilder campaignId="vale" platform="web" partyLevel={partyLevel} />);
const posted = () => calls.filter(c => c.method === 'POST' && c.url.endsWith('/gm/magic-items'));

describe('the GM item builder', () => {
  it('builds from a template and saves it to the library, with no price or requirements', async () => {
    const user = userEvent.setup();
    open(5);
    await user.click(await screen.findByRole('button', { name: 'New Magic Item' }));
    await user.selectOptions(screen.getByLabelText('Start from a template'), 'Cloak of Protection');
    expect(screen.queryByRole('button', { name: 'Prepare project' })).toBeNull();
    expect(screen.queryByText('Supplies')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]!.body!.design!.name).toBe('Cloak of Protection');
  });

  it("warns when the item's rarity is above the party's level", async () => {
    const user = userEvent.setup();
    open(1);
    await user.click(await screen.findByRole('button', { name: 'New Magic Item' }));
    await user.selectOptions(screen.getByLabelText('Start from a template'), 'Cloak of Protection');
    expect(screen.getByRole('status')).toHaveTextContent('Uncommon items suit level 3 and up; the party is level 1');
  });

  it('opens a saved item past the cap, says how far past, and still saves it', async () => {
    const user = userEvent.setup();
    open(20);
    await user.click(await screen.findByRole('button', { name: 'Ring of the Five Winds' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Beyond Legendary');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]!.body).toMatchObject({ id: 'ring', design: { name: 'Ring of the Five Winds' } });
  });

  it('deletes one', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Delete Ring of the Five Winds' }));
    await waitFor(() => expect(calls.some(c => c.method === 'DELETE' && c.url.endsWith('/gm/magic-items/ring'))).toBe(true));
  });
});
