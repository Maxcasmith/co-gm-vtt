import { useEffect, useState } from 'react';
import { formatDateTime, formatPrice, type AdminPayment } from 'shared';
import { Tome } from '../../components/Tome/Tome';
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
    <Tome title="Payment logs">
      {error && <p className="staff--error" role="alert">{error}</p>}
      {!payments && !error && <p className="staff--muted">Loading…</p>}
      {payments && (
        <div className="staff--scroll">
          <table className="staff--table">
            <thead>
              <tr><th>When</th><th>Customer</th><th>Item</th><th>Type</th><th>Code</th><th className="staff--num">Amount</th><th className="staff--num">Tax</th></tr>
            </thead>
            <tbody>
              {payments.map(p => (
                <tr key={p.id}>
                  <td>{formatDateTime(p.createdAt)}</td>
                  <td>{p.email}</td>
                  <td>{p.productName}</td>
                  <td>{p.event}</td>
                  <td>{p.discountCode ?? ''}</td>
                  <td className="staff--num">{p.event === 'refund' ? '−' : ''}{formatPrice(p.amountCents, p.currency)}</td>
                  <td className="staff--num">{formatPrice(p.taxCents, p.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Tome>
  );
}
