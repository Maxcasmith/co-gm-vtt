import { useEffect, useState, type FormEvent } from 'react';
import { addDays, formatDate, formatPrice, formatPriceWithTerm, PRICE_RISE_NOTICE_DAYS, type AdminProduct, type PriceChange } from 'shared';
import { Button } from '../../components/Button/Button';
import { LedgerRow, Seal, Tome, type SealTone } from '../../components/Tome/Tome';
import api from '../../api/client';
import './Staff.css';

// Prices (products.manage). A price is never changed on the spot: a change is booked for a date,
// subscribers are told, and on that date new buyers AND existing subscribers move to it. The payments
// service enforces the rules (30 days' notice for a subscription rise, one booking per product).
const CHANGE_SEAL: Record<PriceChange['status'], { tone: SealTone; label: string }> = {
  scheduled: { tone: 'warning', label: 'Booked' },
  applied: { tone: 'good', label: 'Applied' },
  cancelled: { tone: 'over', label: 'Cancelled' },
};

export function Products() {
  const [data, setData] = useState<{ products: AdminProduct[]; changes: PriceChange[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load() {
    api.payments.products()
      .then(setData)
      .catch((e: { message?: string }) => setError(e.message ?? 'Could not load prices.'));
  }
  useEffect(load, []);

  return (
    <Tome title="Prices" subtitle="Book a price change for a date; subscribers are told before it starts.">
      {error && <p className="staff--error" role="alert">{error}</p>}
      {!data && !error && <p className="staff--muted">Loading…</p>}
      {data?.products.map(p => (
        <ProductPrice
          key={p.code}
          product={p}
          booked={data.changes.find(c => c.productCode === p.code && c.status === 'scheduled') ?? null}
          onChanged={load}
        />
      ))}
      {data && data.changes.length > 0 && (
        <section className="tome--section">
          <h2 className="tome--heading">Price history</h2>
          <div className="staff--scroll">
            <table className="staff--table">
              <thead>
                <tr><th>Product</th><th className="staff--num">From</th><th className="staff--num">To</th><th>Starts</th><th>Status</th><th>Subscribers told</th></tr>
              </thead>
              <tbody>
                {data.changes.map(c => {
                  const product = data.products.find(p => p.code === c.productCode);
                  const currency = product?.currency ?? 'usd';
                  return (
                    <tr key={c.id}>
                      <td>{product?.name ?? c.productCode}</td>
                      <td className="staff--num">{formatPrice(c.oldPriceCents, currency)}</td>
                      <td className="staff--num">{formatPrice(c.priceCents, currency)}</td>
                      <td>{formatDate(c.effectiveAt)}</td>
                      <td><Seal {...CHANGE_SEAL[c.status]} /></td>
                      <td>{product?.billingInterval ? `${c.noticesSent} of ${c.noticesTotal}` : 'No subscribers'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </Tome>
  );
}

function ProductPrice({ product, booked, onChanged }: { product: AdminProduct; booked: PriceChange | null; onChanged: () => void }) {
  const [price, setPrice] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const term = { currency: product.currency, billingInterval: product.billingInterval };
  const tomorrow = addDays(new Date(), 1).toISOString().slice(0, 10);
  // One extra day so a date picked at local midnight is still a full 30 days away.
  const earliestRise = formatDate(addDays(new Date(), PRICE_RISE_NOTICE_DAYS + 1));

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setPrice('');
      setStartsOn('');
      onChanged();
    } catch (e) {
      setError((e as { message?: string }).message ?? 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  function book(e: FormEvent) {
    e.preventDefault();
    const cents = Math.round(Number(price) * 100);
    const effectiveAt = new Date(`${startsOn}T00:00:00`).toISOString(); // midnight, the buyer's day the price starts
    void run(() => api.payments.schedulePriceChange(product.code, cents, effectiveAt));
  }

  return (
    <section className="tome--section" data-testid={`price-${product.code}`}>
      <h2 className="tome--heading">{product.name}</h2>
      <dl className="ledger">
        <LedgerRow label="Price now">{product.priceCents === null ? 'Not priced' : formatPriceWithTerm({ ...term, priceCents: product.priceCents })}</LedgerRow>
        {booked && (
          <LedgerRow label={`From ${formatDate(booked.effectiveAt)}`}>{formatPriceWithTerm({ ...term, priceCents: booked.priceCents })}</LedgerRow>
        )}
      </dl>

      {booked ? (
        <>
          {product.billingInterval && (
            <p className="tome--text">
              {booked.noticesTotal === 0
                ? 'No current subscribers to tell.'
                : `${booked.noticesSent} of ${booked.noticesTotal} subscribers told. Emails aren't sent yet. Tell them yourself until an email sender is set up.`}
            </p>
          )}
          <Button variant="outline" color="danger" disabled={busy} onClick={() => run(() => api.payments.cancelPriceChange(booked.id))}>
            Cancel this change
          </Button>
        </>
      ) : (
        <form className="staff--form" onSubmit={book}>
          <label className="staff--field">
            <span>New price ({product.currency.toUpperCase()}, tax included)</span>
            <input name="price" type="number" inputMode="decimal" min="0.50" step="0.01" required value={price} onChange={e => setPrice(e.target.value)} />
          </label>
          <label className="staff--field">
            <span>Starts on</span>
            <input name="startsOn" type="date" min={tomorrow} required value={startsOn} onChange={e => setStartsOn(e.target.value)} />
          </label>
          <Button type="submit" disabled={busy}>{busy ? 'Booking…' : 'Book price change'}</Button>
          {product.billingInterval && (
            <p className="staff--muted staff--wide">
              Subscribers move to the new price too, from their next renewal. A rise needs {PRICE_RISE_NOTICE_DAYS} days' notice, so it can start {earliestRise} or later. A drop can start tomorrow.
            </p>
          )}
        </form>
      )}
      {error && <p className="staff--error" role="alert">{error}</p>}
    </section>
  );
}
