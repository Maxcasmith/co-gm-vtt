import { useState } from 'react';
import { formatDate, type BillingSubscription, type SubscriptionAction } from 'shared';
import { SUBSCRIPTION_SEAL, subscriptionStatusText } from './subscriptionStatusText';
import { Button } from '../../components/Button/Button';
import { LedgerRow, Seal } from '../../components/Tome/Tome';
import api from '../../api/client';

const ACTION_LABELS: Record<SubscriptionAction, string> = {
  pause: 'Pause subscription',
  resume: 'Resume subscription',
  cancel: 'Cancel subscription',
  keep: 'Keep my subscription',
};

// Status, the buttons allowed right now, and a confirm step showing exactly what each one does (the
// wording comes from the payments service, so it always matches what will really happen).
export function SubscriptionCard({ subscription, onChanged }: { subscription: BillingSubscription; onChanged: (s: BillingSubscription | null) => void }) {
  const [confirming, setConfirming] = useState<SubscriptionAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = subscription.actions.find(a => a.action === confirming);

  async function confirm(action: SubscriptionAction) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.payments.changeSubscription(action));
      setConfirming(null);
    } catch (e) {
      setError((e as { message?: string }).message ?? 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="tome--section" data-testid="subscription">
      <h2 className="tome--heading">Subscription</h2>
      <dl className="ledger">
        <LedgerRow label="Plan">{subscription.productName}</LedgerRow>
        <LedgerRow label="Status"><Seal {...SUBSCRIPTION_SEAL[subscription.status]} /></LedgerRow>
        {subscription.status !== 'ended' && (
          <LedgerRow label={subscription.status === 'active' ? 'Renews on' : 'Paid until'}>{formatDate(subscription.paidUntil)}</LedgerRow>
        )}
      </dl>
      <p className="tome--text">{subscriptionStatusText(subscription)}</p>

      {pending ? (
        <>
          <p className="tome--text">{pending.confirmText}</p>
          <div className="tome--actions">
            <Button onClick={() => confirm(pending.action)} disabled={busy}>Confirm</Button>
            <Button variant="outline" color="secondary" onClick={() => setConfirming(null)} disabled={busy}>Back</Button>
          </div>
        </>
      ) : subscription.actions.length > 0 && (
        <div className="tome--actions">
          {subscription.actions.map(a => (
            <Button key={a.action} variant={a.action === 'cancel' ? 'outline' : 'fill'} color={a.action === 'cancel' ? 'danger' : 'primary'}
              onClick={() => setConfirming(a.action)}>
              {ACTION_LABELS[a.action]}
            </Button>
          ))}
        </div>
      )}
      {error && <p className="staff--error" role="alert">{error}</p>}
    </section>
  );
}
