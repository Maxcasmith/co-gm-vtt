import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AdminProduct, PriceChange } from 'shared';
import api from '../../api/client';
import { Products } from './Products';

const cloud: AdminProduct = { code: 'cloud', name: 'Web & Cloud', priceCents: 1995, currency: 'usd', billingInterval: 'month', active: true };
const desktop: AdminProduct = { code: 'desktop', name: 'Desktop', priceCents: 6995, currency: 'usd', billingInterval: null, active: true };
const booked: PriceChange = {
  id: 'chg-1', productCode: 'cloud', oldPriceCents: 1995, priceCents: 2495, effectiveAt: '2027-01-12T00:00:00.000Z',
  createdAt: '2026-11-12T12:00:00.000Z', status: 'scheduled', noticesTotal: 3, noticesSent: 0,
};
const renderPage = () => render(<MemoryRouter><Products /></MemoryRouter>);

describe('Prices (staff)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows each price, and a booked change with how many subscribers were told', async () => {
    vi.spyOn(api.payments, 'products').mockResolvedValue({ products: [cloud, desktop], changes: [booked] });
    renderPage();
    const card = within(await screen.findByTestId('price-cloud'));
    expect(card.getByText('$19.95/month')).toBeInTheDocument();
    expect(card.getByText('From 12 Jan 2027')).toBeInTheDocument();
    expect(card.getByText('$24.95/month')).toBeInTheDocument();
    expect(card.getByText(/0 of 3 subscribers told/)).toBeInTheDocument();
    // A product with a booking can't be booked again until it's cancelled.
    expect(card.queryByRole('button', { name: 'Book price change' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('price-desktop')).getByRole('button', { name: 'Book price change' })).toBeInTheDocument();
  });

  it('books a change in cents, starting at midnight on the chosen day', async () => {
    vi.spyOn(api.payments, 'products').mockResolvedValue({ products: [desktop], changes: [] });
    const schedule = vi.spyOn(api.payments, 'schedulePriceChange').mockResolvedValue('chg-2');
    renderPage();
    const card = within(await screen.findByTestId('price-desktop'));
    await userEvent.type(card.getByLabelText(/New price/), '59.95');
    await userEvent.type(card.getByLabelText('Starts on'), '2027-02-01');
    await userEvent.click(card.getByRole('button', { name: 'Book price change' }));
    expect(schedule).toHaveBeenCalledWith('desktop', 5995, new Date('2027-02-01T00:00:00').toISOString());
  });

  it('cancels a booked change, and shows the reason if the service refuses', async () => {
    vi.spyOn(api.payments, 'products').mockResolvedValue({ products: [cloud], changes: [booked] });
    vi.spyOn(api.payments, 'cancelPriceChange').mockRejectedValue({ message: 'This price change has already started or was cancelled.' });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel this change' }));
    expect(api.payments.cancelPriceChange).toHaveBeenCalledWith('chg-1');
    expect(await screen.findByRole('alert')).toHaveTextContent('already started');
  });
});
