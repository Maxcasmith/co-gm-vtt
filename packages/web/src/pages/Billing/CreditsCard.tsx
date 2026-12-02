import { useEffect, useState } from 'react';
import { formatPrice, isCreditPack, type CreditBalance, type Product } from 'shared';
import { Button } from '../../components/Button/Button';
import { purchaseUrl } from '../../data/products';
import api from '../../api/client';

// The account's AI credits: what's left of the subscription's monthly allowance, what's been bought, and the packs to
// buy more (bought on the payments site, like every purchase).
export function CreditsCard({ credits }: { credits: CreditBalance }) {
  const [packs, setPacks] = useState<Product[]>([]);

  useEffect(() => {
    api.products.list()
      .then(products => setPacks(products.filter(p => isCreditPack(p.code))))
      .catch(() => setPacks([]));
  }, []);

  return (
    <section className="tome--section">
      <h2 className="tome--heading">AI credits</h2>
      <p className="tome--text">
        <strong>{credits.total.toLocaleString()}</strong> credits
        {credits.allowance > 0 && <span className="staff--muted"> ({credits.allowance.toLocaleString()} left of this month's subscription allowance)</span>}
      </p>
      <p className="tome--text">
        Every action the AI game master takes in your games uses some credits. Your subscription allowance is used first and
        resets each month; credits you buy never expire.
      </p>
      <div className="staff--stack">
        {packs.map(p => (
          <Button key={p.code} variant="outline" onClick={() => window.location.assign(purchaseUrl(p.code as `credits_${string}`))}>
            Buy {p.name} · {formatPrice(p.priceCents, p.currency)}
          </Button>
        ))}
      </div>
    </section>
  );
}
