import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AdminDiscount, AdminProduct } from 'shared';
import api from '../../api/client';
import { Discounts } from './Discounts';

const cloud: AdminProduct = { code: 'cloud', name: 'Web & Cloud', priceCents: 1995, currency: 'usd', billingInterval: 'month', active: true };
const desktop: AdminProduct = { code: 'desktop', name: 'Desktop', priceCents: 6995, currency: 'usd', billingInterval: null, active: true };
const launch: AdminDiscount = {
  id: 'd1', code: 'LAUNCH20', kind: 'percent', value: 20, currency: null, productCode: null, duration: 'repeating', durationMonths: 3,
  expiresAt: null, maxUses: 100, uses: 4, active: true, createdAt: '2026-11-12T12:00:00.000Z',
};
function renderPage(discounts: AdminDiscount[] = []) {
  vi.spyOn(api.payments, 'discounts').mockResolvedValue(discounts);
  vi.spyOn(api.payments, 'products').mockResolvedValue({ products: [cloud, desktop], changes: [] });
  return render(<MemoryRouter><Discounts /></MemoryRouter>);
}

describe('Promo codes (staff)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists codes in words: discount, how long it lasts, uses and status', async () => {
    renderPage([launch, { ...launch, id: 'd2', code: 'OLD', kind: 'amount', value: 500, currency: 'usd', duration: 'once', active: false }]);
    const row = within(await screen.findByTestId('discount-LAUNCH20'));
    expect(row.getByText('20% off')).toBeInTheDocument();
    expect(row.getByText('First 3 months')).toBeInTheDocument();
    expect(row.getByText('4 of 100')).toBeInTheDocument();
    expect(row.getByText('Active')).toBeInTheDocument();
    const old = within(screen.getByTestId('discount-OLD'));
    expect(old.getByText('$5.00 off')).toBeInTheDocument();
    expect(old.getByText('Deactivated')).toBeInTheDocument();
    expect(old.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
  });

  it('creates an amount-off code in cents, for N months', async () => {
    const create = vi.spyOn(api.payments, 'createDiscount').mockResolvedValue('d3');
    renderPage();
    await screen.findByText('No codes yet. Create one above.');
    await userEvent.type(screen.getByLabelText('Code'), 'SPRING5');
    await userEvent.selectOptions(screen.getByLabelText('Discount'), 'amount');
    await userEvent.type(screen.getByLabelText('Amount (dollars)'), '5');
    await userEvent.selectOptions(screen.getByLabelText('Works on'), 'cloud');
    await userEvent.selectOptions(screen.getByLabelText('On subscriptions, lasts'), 'repeating');
    await userEvent.type(screen.getByLabelText('Months'), '2');
    await userEvent.click(screen.getByRole('button', { name: 'Create code' }));
    expect(create).toHaveBeenCalledWith({
      code: 'SPRING5', kind: 'amount', value: 500, productCode: 'cloud', duration: 'repeating', durationMonths: 2, expiresAt: null, maxUses: null,
    });
  });

  it("a code just for a one-time product has no 'lasts' choice, and is sent as once", async () => {
    const create = vi.spyOn(api.payments, 'createDiscount').mockResolvedValue('d4');
    renderPage();
    await screen.findByText('No codes yet. Create one above.');
    await userEvent.selectOptions(screen.getByLabelText('Works on'), 'desktop');
    expect(screen.queryByLabelText('On subscriptions, lasts')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Code'), 'DESK10');
    await userEvent.type(screen.getByLabelText('Percent'), '10');
    await userEvent.click(screen.getByRole('button', { name: 'Create code' }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ code: 'DESK10', kind: 'percent', value: 10, productCode: 'desktop', duration: 'once' }));
  });

  it('deactivates a code', async () => {
    const deactivate = vi.spyOn(api.payments, 'deactivateDiscount').mockResolvedValue();
    renderPage([launch]);
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    expect(deactivate).toHaveBeenCalledWith('d1');
  });
});
