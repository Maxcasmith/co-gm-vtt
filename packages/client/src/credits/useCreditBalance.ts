import { useEffect, useState } from 'react';
import type { CreditBalance } from 'shared';
import { useAppMeta } from '../AppMetaContext.tsx';
import { withLogin } from '../sessionControl.ts';

const API = `http://${window.location.hostname}:3001`;

/** The signed-in game owner's AI credits (api GET /api/credits), fetched each time `open` turns true. Null on
 * desktop (no credits there), for anyone but the owner, and until it loads. */
export function useCreditBalance(owner: boolean, open: boolean): CreditBalance | null {
  const { platform } = useAppMeta();
  const [balance, setBalance] = useState<CreditBalance | null>(null);
  useEffect(() => {
    if (!open || !owner || platform !== 'web') return;
    let live = true;
    withLogin(`${API}/api/credits`, {}, platform)
      .then(r => (r.ok ? r.json() as Promise<CreditBalance> : null))
      .then(b => { if (live) setBalance(b); })
      .catch(() => {});
    return () => { live = false; };
  }, [owner, open, platform]);
  return balance;
}
