import { Link, useSearchParams } from "react-router-dom";

export function CancelledPage() {
  const [params] = useSearchParams();
  return (
    <section className="pay--card">
      <h1 className="pay--title">Checkout cancelled</h1>
      <p>No payment was taken.</p>
      <Link className="btn btn--outline btn--primary btn--md" to={`/purchase?product=${params.get("product") ?? ""}`}>Back to purchase</Link>
    </section>
  );
}
