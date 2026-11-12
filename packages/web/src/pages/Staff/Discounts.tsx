import { useEffect, useState, type FormEvent } from 'react';
import { formatDate, formatPrice, type AdminDiscount, type AdminProduct, type NewDiscount } from 'shared';
import { Button } from '../../components/Button/Button';
import { Seal, Tome } from '../../components/Tome/Tome';
import api from '../../api/client';
import './Staff.css';

// Promo codes (discounts.manage). Buyers type a code on the Purchase page; the payments service checks
// it there and again at checkout. A code can't be edited — deactivate it and make a new one.

const blank = { code: '', kind: 'percent' as NewDiscount['kind'], value: '', productCode: '', duration: 'once' as NewDiscount['duration'], durationMonths: '', expiresOn: '', maxUses: '' };

/** "20% off" / "$5.00 off". */
function discountText(d: Pick<AdminDiscount, 'kind' | 'value' | 'currency'>): string {
  return d.kind === 'percent' ? `${d.value}% off` : `${formatPrice(d.value, d.currency ?? 'usd')} off`;
}

/** How long it lasts on a subscription (a one-time purchase is only ever charged once). */
function lastsText(d: Pick<AdminDiscount, 'duration' | 'durationMonths'>): string {
  if (d.duration === 'once') return 'First payment';
  if (d.duration === 'forever') return 'Every payment';
  return `First ${d.durationMonths} months`;
}

function statusOf(d: AdminDiscount, now: Date) {
  if (!d.active) return { tone: 'over' as const, label: 'Deactivated' };
  if (d.expiresAt && new Date(d.expiresAt) <= now) return { tone: 'over' as const, label: 'Expired' };
  if (d.maxUses !== null && d.uses >= d.maxUses) return { tone: 'over' as const, label: 'Used up' };
  return { tone: 'good' as const, label: 'Active' };
}

export function Discounts() {
  const [discounts, setDiscounts] = useState<AdminDiscount[] | null>(null);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [form, setForm] = useState(blank);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (field: keyof typeof blank) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [field]: e.target.value }));
  const product = products.find(p => p.code === form.productCode);
  const isOneTime = product !== undefined && product.billingInterval === null;

  function load() {
    api.payments.discounts()
      .then(setDiscounts)
      .catch((e: { message?: string }) => setError(e.message ?? 'Could not load promo codes.'));
  }
  useEffect(() => {
    load();
    api.payments.products().then(d => setProducts(d.products)).catch(() => setProducts([]));
  }, []);

  async function act(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      after?.();
      load();
    } catch (e) {
      setError((e as { message?: string }).message ?? 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  function create(e: FormEvent) {
    e.preventDefault();
    const duration = isOneTime ? 'once' : form.duration;
    const discount: NewDiscount = {
      code: form.code,
      kind: form.kind,
      // Amount off is typed in dollars; the service takes cents.
      value: form.kind === 'percent' ? Number(form.value) : Math.round(Number(form.value) * 100),
      productCode: form.productCode || null,
      duration,
      durationMonths: duration === 'repeating' ? Number(form.durationMonths) : null,
      expiresAt: form.expiresOn ? new Date(`${form.expiresOn}T23:59:59`).toISOString() : null, // to the end of that day
      maxUses: form.maxUses ? Number(form.maxUses) : null,
    };
    void act(() => api.payments.createDiscount(discount), () => setForm(blank));
  }

  const now = new Date();
  return (
    <Tome title="Promo codes" subtitle="Codes buyers type on the purchase page.">
      <section className="tome--section">
        <h2 className="tome--heading">New code</h2>
        <form className="staff--form" onSubmit={create}>
          <label className="staff--field">
            <span>Code</span>
            <input name="code" required maxLength={20} pattern="[A-Za-z0-9]{3,20}" title="3–20 letters or digits" value={form.code} onChange={set('code')} />
          </label>
          <label className="staff--field">
            <span>Discount</span>
            <select name="kind" value={form.kind} onChange={set('kind')}>
              <option value="percent">Percent off</option>
              <option value="amount">Amount off</option>
            </select>
          </label>
          <label className="staff--field">
            <span>{form.kind === 'percent' ? 'Percent' : 'Amount (dollars)'}</span>
            <input name="value" type="number" required min={form.kind === 'percent' ? 1 : 0.01} max={form.kind === 'percent' ? 100 : undefined}
              step={form.kind === 'percent' ? 1 : 0.01} value={form.value} onChange={set('value')} />
          </label>
          <label className="staff--field">
            <span>Works on</span>
            <select name="productCode" value={form.productCode} onChange={set('productCode')}>
              <option value="">Every product</option>
              {products.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </label>
          {!isOneTime && (
            <label className="staff--field">
              <span>On subscriptions, lasts</span>
              <select name="duration" value={form.duration} onChange={set('duration')}>
                <option value="once">First payment</option>
                <option value="repeating">A number of months</option>
                <option value="forever">Every payment</option>
              </select>
            </label>
          )}
          {!isOneTime && form.duration === 'repeating' && (
            <label className="staff--field">
              <span>Months</span>
              <input name="durationMonths" type="number" required min={1} max={24} step={1} value={form.durationMonths} onChange={set('durationMonths')} />
            </label>
          )}
          <label className="staff--field">
            <span>Expires after (optional)</span>
            <input name="expiresOn" type="date" value={form.expiresOn} onChange={set('expiresOn')} />
          </label>
          <label className="staff--field">
            <span>Use limit (optional)</span>
            <input name="maxUses" type="number" min={1} step={1} value={form.maxUses} onChange={set('maxUses')} />
          </label>
          <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create code'}</Button>
        </form>
        {error && <p className="staff--error" role="alert">{error}</p>}
      </section>

      <section className="tome--section">
        <h2 className="tome--heading">Codes</h2>
        {!discounts && !error && <p className="staff--muted">Loading…</p>}
        {discounts?.length === 0 && <p className="staff--muted">No codes yet. Create one above.</p>}
        {discounts && discounts.length > 0 && (
          <div className="staff--scroll">
            <table className="staff--table">
              <thead>
                <tr><th>Code</th><th>Discount</th><th>Works on</th><th>Lasts</th><th>Expires</th><th className="staff--num">Used</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {discounts.map(d => {
                  const status = statusOf(d, now);
                  return (
                    <tr key={d.id} data-testid={`discount-${d.code}`}>
                      <td><strong>{d.code}</strong></td>
                      <td>{discountText(d)}</td>
                      <td>{products.find(p => p.code === d.productCode)?.name ?? (d.productCode ?? 'Every product')}</td>
                      <td>{lastsText(d)}</td>
                      <td>{d.expiresAt ? formatDate(d.expiresAt) : 'Never'}</td>
                      <td className="staff--num">{d.maxUses === null ? d.uses : `${d.uses} of ${d.maxUses}`}</td>
                      <td><Seal {...status} /></td>
                      <td>
                        {d.active && (
                          <Button variant="outline" color="danger" size="sm" disabled={busy} onClick={() => act(() => api.payments.deactivateDiscount(d.id))}>
                            Deactivate
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Tome>
  );
}
