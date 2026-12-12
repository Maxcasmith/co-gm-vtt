// The Rewards form (Rewards.tsx): held on this device till given (useHeld), so a tab switch or reload keeps it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Rewards from './Rewards.tsx';

vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
afterEach(() => localStorage.clear());

const party = [{ id: 'aria-id', name: 'Aria', level: 3 }];
const show = () => render(<Rewards campaignId="c" platform="web" party={party} onGive={vi.fn()} onAward={vi.fn()} />);

describe('the rewards form', () => {
  it('keeps what was typed until it is given', async () => {
    const user = userEvent.setup();
    const first = show();
    await user.selectOptions(screen.getByRole('combobox', { name: 'To' }), 'Aria');
    await user.type(screen.getByRole('spinbutton', { name: 'XP' }), '150');
    first.unmount();
    show();
    expect(screen.getByRole('combobox', { name: 'To' })).toHaveValue('aria-id');
    expect(screen.getByRole('spinbutton', { name: 'XP' })).toHaveValue(150);
  });
});
