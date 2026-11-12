import { useEffect, useState } from 'react';
import { formatDate, formatPrice, type BillingPayment } from 'shared';
import { ParchmentLayout } from '../../components/ParchmentLayout/ParchmentLayout';
import { SignedInHeader } from '../../components/SignedInHeader/SignedInHeader';
import { Button } from '../../components/Button/Button';
import { PAYMENTS_URL } from '../../data/products';
import api from '../../api/client';
import '../Staff/Staff.css';

const EVENT_LABELS: Record<BillingPayment['event'], string> = { purchase: 'Purchase', renewal: 'Renewal', refund: 'Refund' };

interface BillingData {
  canManageSubscription: boolean;
  payments: BillingPayment[];
}

// The customer's payments and refunds. Refund requests themselves are made on the payments site
// (its refund journey); cancelling a subscription happens on the processor's own page.
export function Billing() {
  const [billing, setBilling] = useState<BillingData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.payments.billing()
      .then(setBilling)
      .catch((e: { message?: string }) => setError(e.message ?? 'Could not load your billing.'));
  }, []);

  async function manage() {
    try {
      window.location.assign(await api.payments.manageSubscription());
    } catch (e) {
      setError((e as { message?: string }).message ?? 'Something went wrong.');
    }
  }

  return (
    <ParchmentLayout header={<SignedInHeader />} skeleton={<section className="staff--body parchment-container" />}>
      <section className="staff--body parchment-container">
        <h1 className="staff--title">Billing</h1>
        {error && <p className="staff--error" role="alert">{error}</p>}
        {!billing && !error && <p className="staff--muted">Loading…</p>}

        {billing?.canManageSubscription && (
          <div className="staff--card staff--row">
            <span>Manage or cancel your subscription. Cancelling stops future charges; you keep access until the end of the paid period.</span>
            <Button variant="outline" onClick={manage}>Manage subscription</Button>
          </div>
        )}

        {billing?.payments.length === 0 && (
          <p className="staff--muted">No payments yet. <a href="/products">See plans</a>.</p>
        )}
        {billing && billing.payments.length > 0 && (
          <table className="staff--table">
            <thead>
              <tr><th>Date</th><th>Item</th><th>Type</th><th>Amount</th><th>Refund</th></tr>
            </thead>
            <tbody>
              {billing.payments.map(p => (
                <tr key={p.id}>
                  <td>{formatDate(p.createdAt)}</td>
                  <td>{p.productName}</td>
                  <td>{EVENT_LABELS[p.event]}</td>
                  <td>
                    {formatPrice(p.amountCents, p.currency)}
                    {p.taxCents > 0 && <span className="staff--muted"> (incl. {formatPrice(p.taxCents, p.currency)} tax)</span>}
                  </td>
                  <td><RefundCell payment={p} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </ParchmentLayout>
  );
}

function RefundCell({ payment }: { payment: BillingPayment }) {
  if (payment.event === 'refund') return null;
  const request = payment.refundRequest;
  return (
    <div className="staff--stack">
      {request && (
        <span className={`staff--status staff--status--${request.status}`}>
          Request {request.status}{request.decisionNote ? `: ${request.decisionNote}` : ''}
        </span>
      )}
      {payment.canRequestRefund && <a href={`${PAYMENTS_URL}/refund?payment=${payment.id}`}>Request refund</a>}
    </div>
  );
}
