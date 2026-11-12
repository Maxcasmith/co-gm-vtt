import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@web/components/Button/Button";
import { api, WEB_URL } from "@/ui/api";

// FAKE processor only: stands in for Stripe's Customer Portal. "Cancel" ends the subscription at
// once, standing in for "at the end of the paid period".
export function FakePortalPage() {
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);

  async function cancel() {
    setBusy(true);
    await api.fakeEndSubscription(params.get("subscription") ?? "");
    window.location.assign(params.get("return") ?? `${WEB_URL}/profile/billing`);
  }

  return (
    <section className="pay--card pay--fake">
      <p className="pay--fake-banner">TEST MODE — fake subscription management</p>
      <h1 className="pay--title">Your subscription</h1>
      <div className="pay--row">
        <Button variant="outline" color="danger" onClick={cancel} disabled={busy}>Cancel subscription</Button>
        <a className="btn btn--outline btn--secondary btn--md" href={params.get("return") ?? `${WEB_URL}/profile/billing`}>Back</a>
      </div>
    </section>
  );
}
