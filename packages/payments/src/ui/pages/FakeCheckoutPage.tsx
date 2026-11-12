import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { formatPriceWithTerm } from "shared";
import { Button } from "@web/components/Button/Button";
import { api } from "@/ui/api";
import { useLoad } from "@/ui/useLoad";

// FAKE processor only (PAYMENTS_FAKE=1): stands in for Stripe's hosted checkout page so the
// whole purchase can be clicked through with no Stripe account. No card is asked for.
export function FakeCheckoutPage() {
  const [params] = useSearchParams();
  const session = params.get("session") ?? "";
  const checkout = useLoad(() => api.fakeCheckout(session));
  const [busy, setBusy] = useState(false);

  if (checkout.loading) return <p className="pay--muted">Loading…</p>;
  if (!checkout.data) {
    return (
      <section className="pay--card pay--fake">
        <p className="pay--error">{checkout.error?.message}</p>
        <Link className="btn btn--outline btn--primary btn--md" to="/purchase">Back to Purchase</Link>
      </section>
    );
  }

  async function pay() {
    setBusy(true);
    window.location.assign((await api.fakePay(session)).redirect);
  }

  return (
    <section className="pay--card pay--fake">
      <p className="pay--fake-banner">TEST MODE — fake processor, no real money</p>
      <h1 className="pay--title">{checkout.data.product.name}</h1>
      <p className="pay--price">{formatPriceWithTerm(checkout.data.product)}</p>
      <div className="pay--row">
        <Button onClick={pay} disabled={busy}>Pay (fake)</Button>
        <a className="btn btn--outline btn--secondary btn--md" href={checkout.data.cancelUrl}>Cancel</a>
      </div>
    </section>
  );
}
