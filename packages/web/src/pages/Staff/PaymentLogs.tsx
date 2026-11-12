import { useEffect, useState } from 'react';
import { formatDateTime, formatPrice, type AdminPayment } from 'shared';
import { ParchmentLayout } from '../../components/ParchmentLayout/ParchmentLayout';
import { SignedInHeader } from '../../components/SignedInHeader/SignedInHeader';
import api from '../../api/client';
import './Staff.css';

// Every money movement, newest first (payments.logs.view).
export function PaymentLogs() {
  const [payments, setPayments] = useState<AdminPayment[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.payments.paymentLogs()
      .then(setPayments)
      .catch((e: { message?: string }) => setError(e.message ?? 'Could not load payment logs.'));
  }, []);

  return (
    <ParchmentLayout header={<SignedInHeader />} skeleton={<section className="staff--body parchment-container" />}>
      <section className="staff--body parchment-container">
        <h1 className="staff--title">Payment logs</h1>
        {error && <p className="staff--error" role="alert">{error}</p>}
        {!payments && !error && <p className="staff--muted">Loading…</p>}
        {payments && (
          <table className="staff--table">
            <thead>
              <tr><th>When</th><th>Customer</th><th>Item</th><th>Type</th><th>Amount</th><th>Tax</th></tr>
            </thead>
            <tbody>
              {payments.map(p => (
                <tr key={p.id}>
                  <td>{formatDateTime(p.createdAt)}</td>
                  <td>{p.email}</td>
                  <td>{p.productName}</td>
                  <td>{p.event}</td>
                  <td>{p.event === 'refund' ? '−' : ''}{formatPrice(p.amountCents, p.currency)}</td>
                  <td>{formatPrice(p.taxCents, p.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </ParchmentLayout>
  );
}
