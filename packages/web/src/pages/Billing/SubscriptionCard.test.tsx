import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BillingSubscription } from 'shared';
import api from '../../api/client';
import { SubscriptionCard } from './SubscriptionCard';
import { subscriptionStatusText } from './subscriptionStatusText';

const active: BillingSubscription = {
  productName: 'Web & Cloud', status: 'active', paidUntil: '2026-12-12T12:00:00.000Z', pausedAt: null, hasAccess: true,
  actions: [
    { action: 'pause', confirmText: 'Pausing stops all future charges. You keep Web & Cloud until 12 Dec 2026, then it\'s paused until you resume.' },
    { action: 'cancel', confirmText: 'Cancelling stops all future charges. You keep Web & Cloud until 12 Dec 2026. You can change your mind until then.' },
  ],
};

describe('SubscriptionCard', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says where the subscription stands', () => {
    expect(subscriptionStatusText(active)).toBe('Active — renews on 12 Dec 2026.');
    expect(subscriptionStatusText({ ...active, status: 'paused' })).toBe('Paused — no further charges. You keep access until 12 Dec 2026.');
    expect(subscriptionStatusText({ ...active, status: 'paused', hasAccess: false, pausedAt: '2026-11-20T12:00:00.000Z' }))
      .toBe('Paused since 20 Nov 2026 — resume any time to use Web & Cloud again.');
    expect(subscriptionStatusText({ ...active, status: 'cancelling' })).toBe('Cancelled — no further charges. You keep access until 12 Dec 2026.');
    expect(subscriptionStatusText({ ...active, status: 'ended', actions: [] })).toMatch(/^Ended/);
  });

  it('shows only the allowed buttons', () => {
    render(<SubscriptionCard subscription={active} onChanged={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Pause subscription' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel subscription' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume subscription' })).not.toBeInTheDocument();
  });

  it('nothing happens until the customer has read what it does and confirmed', async () => {
    const change = vi.spyOn(api.payments, 'changeSubscription').mockResolvedValue({ ...active, status: 'paused', actions: [] });
    const onChanged = vi.fn();
    render(<SubscriptionCard subscription={active} onChanged={onChanged} />);
    await userEvent.click(screen.getByRole('button', { name: 'Pause subscription' }));
    expect(screen.getByText(/Pausing stops all future charges/)).toBeInTheDocument();
    expect(change).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(change).toHaveBeenCalledWith('pause');
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ status: 'paused' }));
  });

  it('Back cancels the confirm step', async () => {
    const change = vi.spyOn(api.payments, 'changeSubscription');
    render(<SubscriptionCard subscription={active} onChanged={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel subscription' }));
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Cancel subscription' })).toBeInTheDocument();
    expect(change).not.toHaveBeenCalled();
  });

  it('a refusal from the server is shown', async () => {
    vi.spyOn(api.payments, 'changeSubscription').mockRejectedValue({ message: 'Your subscription is already active.' });
    render(<SubscriptionCard subscription={active} onChanged={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Pause subscription' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your subscription is already active.');
  });
});
