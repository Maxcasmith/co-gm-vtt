import { useEffect, useState } from 'react';
import { formatPrice, isCreditPack, type Product } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { on } from '../events.ts';

const API = `http://${window.location.hostname}:3001`;
// The payments site (payments.<domain> in production); the web site's PAYMENTS_URL works the same way.
const PAYMENTS_URL: string = import.meta.env.VITE_PAYMENTS_URL ?? `http://${window.location.hostname}:5175`;

/**
 * Opens when the api refused what this player just sent because the game owner's AI credits ran out
 * (watchCredits.ts). The owner can buy credits (on the payments site, in a new tab) and send it again; anyone else
 * just hears it couldn't be done — never why.
 */
export function OutOfCreditsModal({ owner }: { owner: boolean }) {
  const [resend, setResend] = useState<(() => void) | null>(null);
  const [packs, setPacks] = useState<Product[]>([]);

  useEffect(() => on('vtt:credits:exhausted', ({ resend: again }) => setResend(() => again)), []);

  useEffect(() => {
    if (!resend || !owner || packs.length) return;
    fetch(`${API}/api/products`)
      .then(r => r.json() as Promise<{ products: Product[] }>)
      .then(r => setPacks(r.products.filter(p => isCreditPack(p.code))))
      .catch(() => {});
  }, [resend, owner, packs.length]);

  if (!resend) return null;
  const close = () => setResend(null);
  const sendAgain = () => { resend(); close(); };

  if (!owner) {
    return (
      <div className="modal-overlay" onClick={close}>
        <dialog className="modal" open onClick={e => e.stopPropagation()}>
          <div className="modal-header">
            <h2 className="modal-title">Process unavailable at this time</h2>
          </div>
          <div className="modal-actions">
            <Button onClick={close}>OK</Button>
          </div>
        </dialog>
      </div>
    );
  }

  return (
    <div className="modal-overlay" onClick={close}>
      <dialog className="modal" open onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Out of credits</h2>
          <p className="modal-hint">
            Your AI credits have run out, so that wasn't sent. Buy more credits, then send it again — nothing you sent is lost.
          </p>
        </div>
        <div className="modal-actions">
          {packs.map(p => (
            <Button key={p.code} variant="outline" onClick={() => window.open(`${PAYMENTS_URL}/purchase?product=${p.code}`, '_blank', 'noopener')}>
              {p.name} · {formatPrice(p.priceCents, p.currency)}
            </Button>
          ))}
        </div>
        <div className="modal-actions">
          <Button variant="outline" color="secondary" onClick={close}>Close</Button>
          <Button onClick={sendAgain}>Send again</Button>
        </div>
      </dialog>
    </div>
  );
}
