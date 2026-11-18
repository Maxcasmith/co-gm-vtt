import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { formatPriceWithTerm } from "shared";
import { Button } from "@web/components/Button/Button";
import { api, ApiError, WEB_URL, type AppliedDiscount, type ConsentKey, type Product } from "@/ui/api";
import { SignInPrompt } from "@/ui/SignInPrompt";
import { useLoad } from "@/ui/useLoad";

// Step 1 of buying: pick a product, read exactly what you're agreeing to, tick the boxes
// yourself (never pre-ticked), then go to Stripe's secure page to pay.
export function PurchasePage() {
  const [params, setParams] = useSearchParams();
  const products = useLoad(api.products);
  const me = useLoad(() => api.me().catch(() => null));

  if (products.loading || me.loading) return <p className="pay--muted">Loading…</p>;
  if (!products.data) return <p className="pay--error">{products.error?.message}</p>;

  const selected = products.data.products.find(p => p.code === params.get("product"));
  if (!selected) {
    return (
      <section>
        <h1 className="pay--title">Choose a plan</h1>
        <div className="pay--choices">
          {products.data.products.map(p => (
            <button key={p.code} className="pay--card pay--choice" onClick={() => setParams({ product: p.code })}>
              <span className="pay--choice-name">{p.name}</span>
              <span className="pay--price">{formatPriceWithTerm(p)}</span>
              <span className="pay--muted">Tax included</span>
            </button>
          ))}
        </div>
      </section>
    );
  }
  if (!me.data) return <SignInPrompt what={`buy ${selected.name}`} redirect />;
  if (me.data.products.includes(selected.code)) {
    return (
      <section className="pay--card">
        <h1 className="pay--title">You already have {selected.name}</h1>
        <p className="pay--muted">There's nothing more to pay. See your purchases on the <a href={`${WEB_URL}/profile/billing`}>Billing</a> page.</p>
      </section>
    );
  }
  return <Checkout product={selected} />;
}

function Checkout({ product: base }: { product: Product }) {
  const [ticked, setTicked] = useState<Partial<Record<ConsentKey, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // With a code applied, the server rewords the disclosure and consents — show (and agree to) those.
  const [applied, setApplied] = useState<{ product: Product; discount: AppliedDiscount } | null>(null);
  const product = applied?.product ?? base;
  const allTicked = product.consents.every(c => ticked[c.key] === true);

  function changeTerms(next: typeof applied) {
    setApplied(next);
    setTicked({}); // the wording changed, so the boxes must be ticked again for the new text
  }

  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.checkout(product.code, ticked, applied?.discount.code ?? null);
      window.location.assign(url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <section className="pay--card">
      <h1 className="pay--title">{product.name}</h1>
      <p className="pay--price">{applied ? applied.discount.priceInWords : formatPriceWithTerm(product)}</p>
      <ul className="pay--disclosure">
        {product.disclosure.map(line => <li key={line}>{line}</li>)}
      </ul>
      <PromoCode productCode={base.code} applied={applied?.discount ?? null} onChange={changeTerms} />
      <div className="pay--consents">
        {product.consents.map(c => (
          <label key={c.key} className="pay--consent">
            <input
              type="checkbox"
              name={c.key}
              checked={ticked[c.key] === true}
              onChange={e => setTicked(t => ({ ...t, [c.key]: e.target.checked }))}
            />
            <span>{c.text}</span>
          </label>
        ))}
      </div>
      {error && <p className="pay--error" role="alert">{error}</p>}
      <Button onClick={pay} disabled={!allTicked || busy}>
        {busy ? "Opening secure checkout…" : `Continue to secure checkout`}
      </Button>
    </section>
  );
}

/** "Have a code?" — checked by the server on Apply, and again when the checkout starts. */
function PromoCode({ productCode, applied, onChange }: {
  productCode: Product["code"];
  applied: AppliedDiscount | null;
  onChange: (next: { product: Product; discount: AppliedDiscount } | null) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function apply(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onChange(await api.previewDiscount(productCode, code));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  if (applied) {
    return (
      <p className="pay--promo-applied">
        Code <strong>{applied.code}</strong> applied.{" "}
        <button type="button" className="pay--link" onClick={() => { setCode(""); onChange(null); }}>Remove</button>
      </p>
    );
  }
  return (
    <form className="pay--promo" onSubmit={apply}>
      <label className="pay--field">
        <span>Have a code?</span>
        <input name="promo" value={code} onChange={e => setCode(e.target.value)} autoComplete="off" maxLength={20} />
      </label>
      <Button type="submit" variant="outline" disabled={!code.trim() || busy}>{busy ? "Checking…" : "Apply"}</Button>
      {error && <p className="pay--error" role="alert">{error}</p>}
    </form>
  );
}
