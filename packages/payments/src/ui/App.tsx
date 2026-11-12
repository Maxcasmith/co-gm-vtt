import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./Layout";
import { CancelledPage } from "./pages/CancelledPage";
import { FakeCheckoutPage } from "./pages/FakeCheckoutPage";
import { FakePortalPage } from "./pages/FakePortalPage";
import { PurchasePage } from "./pages/PurchasePage";
import { RefundPage } from "./pages/RefundPage";
import { SuccessPage } from "./pages/SuccessPage";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<PurchasePage />} />
          <Route path="purchase" element={<PurchasePage />} />
          <Route path="success" element={<SuccessPage />} />
          <Route path="cancelled" element={<CancelledPage />} />
          <Route path="refund" element={<RefundPage />} />
          {/* Stand-ins for Stripe's hosted pages; their API only exists when PAYMENTS_FAKE=1. */}
          <Route path="fake-checkout" element={<FakeCheckoutPage />} />
          <Route path="fake-portal" element={<FakePortalPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
