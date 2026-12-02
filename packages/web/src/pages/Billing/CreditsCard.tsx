import { useEffect, useState } from 'react';
import { CREDITS_PER_CAMPAIGN, CREDITS_PER_MESSAGE, creditEstimate, formatPrice, isCreditPack, type CreditBalance, type Product } from 'shared';
import { Button } from '../../components/Button/Button';
import { purchaseUrl } from '../../data/products';
import api from '../../api/client';

// The account's AI balance, in dollars (1 credit = 1¢ — players never see credits): what's left of the subscription's
// monthly allowance, what's been bought, and the top-ups (bought on the payments site, like every purchase).
export function CreditsCard({ credits }: { credits: CreditBalance }) {
  const [packs, setPacks] = useState<Product[]>([]);

  useEffect(() => {
    api.products.list()
      .then(products => setPacks(products.filter(p => isCreditPack(p.code))))
      .catch(() => setPacks([]));
  }, []);

  return (
    <section className="tome--section">
      <h2 className="tome--heading">AI balance</h2>
      <p className="tome--text">
        <strong>{formatPrice(credits.total, 'usd')}</strong>
        {credits.allowance > 0 && <span className="staff--muted"> ({formatPrice(credits.allowance, 'usd')} left of this month's subscription allowance)</span>}
      </p>
      <p className="tome--text">
        Every action the AI game master takes in your games uses a little of your balance. Your subscription allowance is
        used first and resets each month; what you top up never expires.
      </p>
      <p className="tome--text">
        As a rough guide, a message to the AI game master costs about {formatPrice(CREDITS_PER_MESSAGE, 'usd')}, and creating a
        new campaign (its world, story and quests) about {formatPrice(CREDITS_PER_CAMPAIGN, 'usd')}. <span className="staff--muted">These are
        approximate averages, not exact: busy scenes, long fights and bigger worlds use more; quiet moments use less.</span>
      </p>
      <div className="staff--stack">
        {packs.map(p => (
          <Button key={p.code} variant="outline" onClick={() => window.location.assign(purchaseUrl(p.code as `credits_${string}`))}>
            {formatPrice(p.priceCents, p.currency)} · {packEstimate(p.credits ?? 0)}
          </Button>
        ))}
      </div>
    </section>
  );
}

/** "about 250 messages or 1 new campaign" — the rough play a pack buys. */
function packEstimate(credits: number): string {
  const { messages, campaigns } = creditEstimate(credits);
  return `about ${messages.toLocaleString()} messages or ${campaigns.toLocaleString()} new campaign${campaigns === 1 ? '' : 's'}`;
}

