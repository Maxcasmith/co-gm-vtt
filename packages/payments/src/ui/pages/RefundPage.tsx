import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { formatDate, formatPrice, isAfter, REFUND_REASON_LABELS } from "shared";
import { Button } from "@web/components/Button/Button";
import { api, ApiError, WEB_URL } from "@/ui/api";
import { SignInPrompt } from "@/ui/SignInPrompt";
import { useLoad } from "@/ui/useLoad";

// Ask for money back on one payment. A person reviews every request; the outcome appears on the
// web site's Billing page. After 14 days only "It doesn't work" can be chosen (faults have no time limit).
export function RefundPage() {
  const [params] = useSearchParams();
  const billing = useLoad(api.billing);
  const products = useLoad(api.products);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (billing.loading || products.loading) return <p className="pay--muted">Loading…</p>;
  if (billing.error?.status === 401) return <SignInPrompt what="request a refund" />;
  const payment = billing.data?.payments.find(p => p.id === params.get("payment"));
  if (!payment || !payment.canRequestRefund) {
    return <p className="pay--muted">That payment can't be refunded. <a href={`${WEB_URL}/profile/billing`}>Back to billing</a></p>;
  }

  const windowClosed = payment.refundWindowEndsAt !== null && isAfter(new Date(), payment.refundWindowEndsAt);
  const reasons = (products.data?.refundReasons ?? []).filter(r => !windowClosed || r === "product_fault");

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api.requestRefund(payment!.id, reason, details); // submit is only rendered once payment is found
      // Billing lives on the web site, where the request now shows as pending.
      window.location.assign(`${WEB_URL}/profile/billing`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <section className="pay--card">
      <h1 className="pay--title">Request a refund</h1>
      <p>
        {payment.productName}, {formatPrice(payment.refundableCents, payment.currency)}, paid {formatDate(payment.createdAt)}.
      </p>
      <p className="pay--muted">
        {windowClosed
          ? "The 14-day refund window has passed. If the product is faulty you can still ask."
          : `You can ask until ${formatDate(payment.refundWindowEndsAt!)}.`}{" "}
        If approved, the full amount goes back to your card and access to {payment.productName} ends.
      </p>
      <label className="pay--field">
        <span>Reason</span>
        <select name="reason" value={reason} onChange={e => setReason(e.target.value)}>
          <option value="" disabled>Choose a reason</option>
          {reasons.map(r => <option key={r} value={r}>{REFUND_REASON_LABELS[r] ?? r}</option>)}
        </select>
      </label>
      <label className="pay--field">
        <span>Tell us what happened</span>
        <textarea name="details" rows={5} maxLength={2000} value={details} onChange={e => setDetails(e.target.value)} />
      </label>
      {error && <p className="pay--error" role="alert">{error}</p>}
      <Button onClick={submit} disabled={!reason || busy}>{busy ? "Sending…" : "Send request"}</Button>
    </section>
  );
}
