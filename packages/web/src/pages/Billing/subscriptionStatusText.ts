import { formatDate, type BillingSubscription } from 'shared';
import type { SealTone } from '../../components/Tome/Tome';

/** The seal stamped beside a subscription: its colour and its word. */
export const SUBSCRIPTION_SEAL: Record<BillingSubscription['status'], { tone: SealTone; label: string }> = {
  active: { tone: 'good', label: 'Active' },
  paused: { tone: 'waiting', label: 'Paused' },
  cancelling: { tone: 'warning', label: 'Ending' },
  ended: { tone: 'over', label: 'Ended' },
};

/** One line saying where the subscription stands. */
export function subscriptionStatusText(sub: BillingSubscription): string {
  const until = formatDate(sub.paidUntil);
  switch (sub.status) {
    case 'active': return `Active — renews on ${until}.`;
    case 'paused': return sub.hasAccess
      ? `Paused — no further charges. You keep access until ${until}.`
      : `Paused${sub.pausedAt ? ` since ${formatDate(sub.pausedAt)}` : ''} — resume any time to use ${sub.productName} again.`;
    case 'cancelling': return `Cancelled — no further charges. You keep access until ${until}.`;
    case 'ended': return 'Ended. Buy it again from Products to come back.';
  }
}
