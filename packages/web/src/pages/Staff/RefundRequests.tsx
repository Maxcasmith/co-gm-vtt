import { useEffect, useState } from 'react';
import { formatDate, formatPrice, REFUND_REASON_LABELS, type AdminRefundRequest } from 'shared';
import { ParchmentLayout } from '../../components/ParchmentLayout/ParchmentLayout';
import { SignedInHeader } from '../../components/SignedInHeader/SignedInHeader';
import { Button } from '../../components/Button/Button';
import { readUserSession } from '../../api/userSession';
import api from '../../api/client';
import './Staff.css';

// Staff refund queue (payments.refunds.view). Approve / Deny appear only with
// payments.refunds.decide — and the payments service refuses the action without it either way.
export function RefundRequests() {
  const [requests, setRequests] = useState<AdminRefundRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canDecide = readUserSession()?.permissions?.includes('payments.refunds.decide') ?? false;

  function load() {
    api.payments.refundRequests()
      .then(setRequests)
      .catch((e: { message?: string }) => setError(e.message ?? 'Could not load refund requests.'));
  }
  useEffect(load, []);

  return (
    <ParchmentLayout header={<SignedInHeader />} skeleton={<section className="staff--body parchment-container" />}>
      <section className="staff--body parchment-container">
        <h1 className="staff--title">Refund requests</h1>
        {error && <p className="staff--error" role="alert">{error}</p>}
        {!requests && !error && <p className="staff--muted">Loading…</p>}
        {requests?.length === 0 && <p className="staff--muted">No refund requests.</p>}
        {requests?.map(r => <RequestCard key={r.id} request={r} canDecide={canDecide} onDecided={load} />)}
      </section>
    </ParchmentLayout>
  );
}

function RequestCard({ request, canDecide, onDecided }: { request: AdminRefundRequest; canDecide: boolean; onDecided: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { payment } = request;

  async function decide(decision: 'approve' | 'deny') {
    setBusy(true);
    setError(null);
    try {
      await api.payments.decideRefund(request.id, decision, note);
      onDecided();
    } catch (e) {
      setError((e as { message?: string }).message ?? 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <article className="staff--card" data-testid="refund-request">
      <div className="staff--row">
        <strong>{payment.email}</strong>
        <span className={`staff--status staff--status--${request.status}`}>{request.status}</span>
      </div>
      <p>
        {payment.productName} · {formatPrice(payment.amountCents, payment.currency)} · paid {formatDate(payment.createdAt)} ·
        requested {formatDate(request.createdAt)}
      </p>
      <p><strong>{REFUND_REASON_LABELS[request.reason] ?? request.reason}:</strong> {request.details}</p>
      {request.decisionNote && <p className="staff--muted">Note: {request.decisionNote}</p>}
      {canDecide && request.status === 'pending' && (
        <>
          <label className="staff--field">
            <span>Note to customer (required to deny)</span>
            <input name="note" value={note} onChange={e => setNote(e.target.value)} />
          </label>
          {error && <p className="staff--error" role="alert">{error}</p>}
          <div className="staff--row">
            <Button onClick={() => decide('approve')} disabled={busy}>Approve &amp; refund</Button>
            <Button variant="outline" color="danger" onClick={() => decide('deny')} disabled={busy}>Deny</Button>
          </div>
        </>
      )}
    </article>
  );
}
