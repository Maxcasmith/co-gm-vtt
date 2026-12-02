import { useEffect, useState } from 'react';
import { formatDate, formatPrice, type BillingPayment, type BillingSubscription, type CreditBalance } from 'shared';
import { Tome } from '../../components/Tome/Tome';
import { Button } from '../../components/Button/Button';
import { PAYMENTS_URL } from '../../data/products';
import api from '../../api/client';
import { SubscriptionCard } from './SubscriptionCard';
import { CreditsCard } from './CreditsCard';
import { REFUND_SEAL } from '../Staff/refundSeal';
import '../Staff/Staff.css';

const EVENT_LABELS: Record<BillingPayment['event'], string> = { purchase: 'Purchase', renewal: 'Renewal', refund: 'Refund' };

interface BillingData {
  canManageSubscription: boolean;
  credits: CreditBalance;
  subscription: BillingSubscription | null;
  payments: BillingPayment[];
}

// The customer's payments and refunds. Refund requests themselves are made on the payments site
// (its refund journey); the card a subscription is paid with is changed on the processor's own page.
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
    <Tome title="Billing" subtitle="What you've paid for, and what renews.">
      {error && <p className="staff--error" role="alert">{error}</p>}
      {!billing && !error && <p className="staff--muted">Loading…</p>}

      {billing && <CreditsCard credits={billing.credits} />}
      {billing?.subscription && (
        <SubscriptionCard
          subscription={billing.subscription}
          onChanged={subscription => setBilling({ ...billing, subscription, canManageSubscription: subscription?.status !== 'ended' })}
        />
      )}
      {billing?.canManageSubscription && (
        <section className="tome--section">
          <h2 className="tome--heading">Payment card</h2>
          <p className="tome--text">Change the card your subscription is paid with, on our payment processor's secure page.</p>
          <Button variant="outline" onClick={manage}>Update payment card</Button>
        </section>
      )}

      {billing && (
        <section className="tome--section">
          <h2 className="tome--heading">Payments</h2>
          {billing.payments.length === 0 && (
            <p className="staff--muted">No payments yet. <a href="/products">See plans</a>.</p>
          )}
          {billing.payments.length > 0 && (
            <div className="staff--scroll">
              <table className="staff--table">
                <thead>
                  <tr><th>Date</th><th>Item</th><th>Type</th><th className="staff--num">Amount</th><th>Refund</th></tr>
                </thead>
                <tbody>
                  {billing.payments.map(p => (
                    <tr key={p.id}>
                      <td>{formatDate(p.createdAt)}</td>
                      <td>{p.productName}</td>
                      <td>{EVENT_LABELS[p.event]}</td>
                      <td className="staff--num">
                        {formatPrice(p.amountCents, p.currency)}
                        {p.taxCents > 0 && <span className="staff--muted"> (incl. {formatPrice(p.taxCents, p.currency)} tax)</span>}
                      </td>
                      <td><RefundCell payment={p} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </Tome>
  );
}

function RefundCell({ payment }: { payment: BillingPayment }) {
  if (payment.event === 'refund') return null;
  const request = payment.refundRequest;
  return (
    <div className="staff--stack">
      {request && (
        <span>
          <span className={`seal seal--${REFUND_SEAL[request.status].tone} staff--seal-small`} aria-hidden="true" />{' '}
          Request {request.status}{request.decisionNote ? `: ${request.decisionNote}` : ''}
        </span>
      )}
      {payment.canRequestRefund && <a href={`${PAYMENTS_URL}/refund?payment=${payment.id}`}>Request refund</a>}
    </div>
  );
}
