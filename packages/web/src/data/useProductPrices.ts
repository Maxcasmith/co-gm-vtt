import { useEffect, useState } from 'react';
import type { Product } from 'shared';
import api from '../api/client';
import type { ProductPlan } from './products';

// Current price data for every plan, from the database. null until loaded (or if the api is
// unreachable — the cards then show no price rather than a stale hardcoded one). Formatting is
// done where it's shown (formatPriceParts), not here.
export function useProductPrices(): Partial<Record<ProductPlan['id'], Product>> | null {
  const [prices, setPrices] = useState<Partial<Record<ProductPlan['id'], Product>> | null>(null);

  useEffect(() => {
    api.products.list()
      .then(products => setPrices(Object.fromEntries(products.map(p => [p.code, p]))))
      .catch(() => setPrices(null));
  }, []);

  return prices;
}
