import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { isCreditPack } from "shared";
import { api, WEB_URL } from "@/ui/api";

// Where Stripe sends the customer after paying. Access is granted by the webhook, not by this
// page, so we wait (briefly) until the account actually shows the product.
// Credit packs grant no product to wait for: their credits arrive with the same webhook.
export function SuccessPage() {
  const [params] = useSearchParams();
  const product = params.get("product");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (isCreditPack(product ?? "")) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      const me = await api.me().catch(() => null);
      if (me?.products.includes(product ?? "") || tries > 15) {
        setReady(true);
        clearInterval(timer);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [product]);

  return (
    <section className="pay--card">
      <h1 className="pay--title">Thank you — payment received</h1>
      <p>A receipt has been emailed to you.</p>
      {product === "cloud" && (
        <p>
          Your subscription renews automatically every month until you cancel. You can cancel any time
          from the <a href={`${WEB_URL}/profile/billing`}>Billing</a> page.
        </p>
      )}
      {product === "desktop" && <p>Your license key is on your account page.</p>}
      {isCreditPack(product ?? "")
        ? <p>Your credits are added to your account as soon as the payment is confirmed, usually within seconds. See your balance on the <a href={`${WEB_URL}/profile/billing`}>Billing</a> page.</p>
        : <p className="pay--muted">{ready ? "Your purchase is active." : "Activating your purchase…"}</p>}
      <a className="btn btn--fill btn--primary btn--md" href={`${WEB_URL}/profile`}>Go to my account</a>
    </section>
  );
}
