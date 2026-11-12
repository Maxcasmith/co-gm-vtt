import type { SealTone } from '../../components/Tome/Tome';

/** How each refund request status is stamped (Billing and the staff refund queue). */
export const REFUND_SEAL: Record<'pending' | 'approved' | 'denied', { tone: SealTone; label: string }> = {
  pending: { tone: 'waiting', label: 'Pending' },
  approved: { tone: 'good', label: 'Approved' },
  denied: { tone: 'over', label: 'Denied' },
};
