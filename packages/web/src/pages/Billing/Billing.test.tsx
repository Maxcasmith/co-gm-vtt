import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { BillingPayment, Product } from 'shared';
import api from '../../api/client';
import { PAYMENTS_URL } from '../../data/products';
import { Billing } from './Billing';

const purchase: BillingPayment = {
  id: 'pay-1', productName: 'Desktop', event: 'purchase', amountCents: 6995, taxCents: 1167, currency: 'usd',
  createdAt: '2026-11-12T12:00:00.000Z', refundableCents: 6995, refundWindowEndsAt: '2026-11-26T12:00:00.000Z',
  canRequestRefund: true, refundRequest: null,
};

const noCredits = { allowance: 0, purchased: 0, total: 0 };
const pack: Product = { code: 'credits_10', name: '1,000 credits', priceCents: 1000, currency: 'usd', billingInterval: null, credits: 1000 };

function renderBilling() {
  return render(<MemoryRouter><Billing /></MemoryRouter>);
}

describe('Billing', () => {
  beforeEach(() => vi.spyOn(api.products, 'list').mockResolvedValue([pack]));
  afterEach(() => vi.restoreAllMocks());

  it('lists payments with date, amount and tax, and links to the refund journey', async () => {
    vi.spyOn(api.payments, 'billing').mockResolvedValue({ canManageSubscription: false, credits: noCredits, subscription: null, payments: [purchase] });
    renderBilling();
    expect(await screen.findByText('12 Nov 2026')).toBeInTheDocument();
    expect(screen.getByText('$69.95')).toBeInTheDocument();
    expect(screen.getByText(/incl\. \$11\.67 tax/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request refund' })).toHaveAttribute('href', `${PAYMENTS_URL}/refund?payment=pay-1`);
    expect(screen.queryByRole('button', { name: 'Update payment card' })).not.toBeInTheDocument();
  });

  it('shows the state of a refund request instead of the link while it is pending', async () => {
    vi.spyOn(api.payments, 'billing').mockResolvedValue({
      canManageSubscription: false,
      credits: noCredits,
      subscription: null,
      payments: [{ ...purchase, canRequestRefund: false, refundRequest: { status: 'denied', decisionNote: 'Used for 3 months', createdAt: purchase.createdAt } }],
    });
    renderBilling();
    expect(await screen.findByText('Request denied: Used for 3 months')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Request refund' })).not.toBeInTheDocument();
  });

  it('subscribers can open the update-card page', async () => {
    vi.spyOn(api.payments, 'billing').mockResolvedValue({ canManageSubscription: true, credits: noCredits, subscription: null, payments: [] });
    const manage = vi.spyOn(api.payments, 'manageSubscription').mockResolvedValue('https://portal.example/session');
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    renderBilling();
    await userEvent.click(await screen.findByRole('button', { name: 'Update payment card' }));
    expect(manage).toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('https://portal.example/session');
    vi.unstubAllGlobals();
  });

  it('shows the AI credit balance, the allowance left, and packs to buy more', async () => {
    vi.spyOn(api.payments, 'billing').mockResolvedValue({
      canManageSubscription: false, credits: { allowance: 300, purchased: 950, total: 1250 }, subscription: null, payments: [],
    });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    renderBilling();
    expect(await screen.findByText('$12.50')).toBeInTheDocument();
    expect(screen.getByText(/\$3\.00 left of this month's subscription allowance/)).toBeInTheDocument();
    expect(screen.getByText(/costs about \$0\.02/)).toBeInTheDocument();
    expect(screen.queryByText(/credits/)).toBeNull();
    expect(screen.getByText(/approximate averages, not exact/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: '$10.00 · about 500 messages or 2 new campaigns' }));
    expect(assign).toHaveBeenCalledWith(`${PAYMENTS_URL}/purchase?product=credits_10`);
    vi.unstubAllGlobals();
  });

  it('shows the error when billing cannot load', async () => {
    vi.spyOn(api.payments, 'billing').mockRejectedValue({ message: 'Please log in.', status: 401 });
    renderBilling();
    expect(await screen.findByRole('alert')).toHaveTextContent('Please log in.');
  });
});
