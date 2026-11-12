import { Outlet } from "react-router-dom";
import { WEB_URL } from "@/ui/api";

// Just the parchment look — no site header or navigation. These pages are steps in a journey
// (buy, or ask for a refund); everything else (billing, staff tools) lives on the web site.
export function Layout() {
  return (
    <div className="parchment-shell">
      <main className="pay--page parchment-container">
        <Outlet />
        <footer className="pay--footer">
          Payments are processed securely by Stripe. We never see or store your card details.{" "}
          <a href={`${WEB_URL}/profile`}>Back to your account</a>
        </footer>
      </main>
    </div>
  );
}
