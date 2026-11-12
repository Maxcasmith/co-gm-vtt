import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AdminRefundRequest } from 'shared';
import api from '../../api/client';
import { writeUserSession, clearUserSession } from '../../api/userSession';
import { RefundRequests } from './RefundRequests';

const request: AdminRefundRequest = {
  id: 'req-1', status: 'pending', reason: 'changed_mind', details: 'Prefer the browser version.', decisionNote: null,
  createdAt: '2026-11-13T12:00:00.000Z',
  payment: { id: 'pay-1', email: 'buyer@example.com', productName: 'Desktop', event: 'purchase', amountCents: 6999, currency: 'usd', createdAt: '2026-11-12T12:00:00.000Z' },
};
const signedInWith = (permissions: string[]) =>
  writeUserSession({ firstName: 'Ada', lastName: 'Admin', email: 'ada@example.com', products: [], permissions });

describe('RefundRequests', () => {
  afterEach(() => { vi.restoreAllMocks(); clearUserSession(); });

  it('shows each request with its reason, in words', async () => {
    signedInWith(['payments.refunds.view']);
    vi.spyOn(api.payments, 'refundRequests').mockResolvedValue([request]);
    render(<MemoryRouter><RefundRequests /></MemoryRouter>);
    expect(await screen.findByText('buyer@example.com')).toBeInTheDocument();
    expect(screen.getByText('I changed my mind:')).toBeInTheDocument();
  });

  it('view-only staff see no Approve / Deny buttons', async () => {
    signedInWith(['payments.refunds.view']);
    vi.spyOn(api.payments, 'refundRequests').mockResolvedValue([request]);
    render(<MemoryRouter><RefundRequests /></MemoryRouter>);
    await screen.findByText('buyer@example.com');
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
  });

  it('staff who can decide approve, and the queue reloads', async () => {
    signedInWith(['payments.refunds.view', 'payments.refunds.decide']);
    const list = vi.spyOn(api.payments, 'refundRequests').mockResolvedValue([request]);
    const decide = vi.spyOn(api.payments, 'decideRefund').mockResolvedValue();
    render(<MemoryRouter><RefundRequests /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve & refund' }));
    expect(decide).toHaveBeenCalledWith('req-1', 'approve', '');
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('a refused decision shows the reason from the server', async () => {
    signedInWith(['payments.refunds.view', 'payments.refunds.decide']);
    vi.spyOn(api.payments, 'refundRequests').mockResolvedValue([request]);
    vi.spyOn(api.payments, 'decideRefund').mockRejectedValue({ message: 'Say why the request is denied — the customer will see it.' });
    render(<MemoryRouter><RefundRequests /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: 'Deny' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Say why the request is denied');
  });
});
