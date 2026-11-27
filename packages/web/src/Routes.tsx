import { BrowserRouter, Routes, Route } from "react-router-dom";
import { About } from "./pages/About/About";
import { GameListings } from "./pages/GameListings/GameListings";
import { GameSystems } from "./pages/GameSystems/GameSystems";
import { Home } from "./pages/Home/Home";
import { Login } from "./pages/Login/Login";
import { ForgotPassword } from "./pages/ForgotPassword/ForgotPassword";
import { ResetPassword } from "./pages/ResetPassword/ResetPassword";
import { Products } from "./pages/Products/Products";
import { Profile } from "./pages/Profile/Profile";
import { Settings } from "./pages/Settings/Settings";
import { Signup } from "./pages/Signup/Signup";
import { RequireAuth } from "./components/RequireAuth/RequireAuth";
import { Billing } from "./pages/Billing/Billing";
import { RefundRequests } from "./pages/Staff/RefundRequests";
import { PaymentLogs } from "./pages/Staff/PaymentLogs";
import { Roles } from "./pages/Staff/Roles";
import { Products as StaffProducts } from "./pages/Staff/Products";
import { Discounts } from "./pages/Staff/Discounts";
import { ReportBug } from "./pages/ReportBug/ReportBug";

export function Router() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/">
          <Route index element={<Home />} />
          <Route path="login" element={<Login />} />
          <Route path="forgot-password" element={<ForgotPassword />} />
          <Route path="reset-password" element={<ResetPassword />} />
          <Route path="signup" element={<Signup />} />
          <Route path="products" element={<Products />} />
          <Route path="systems" element={<GameSystems />} />
          <Route path="about" element={<About />} />
          <Route path="profile" element={<RequireAuth><Profile /></RequireAuth>} />
          <Route path="profile/my-games" element={<RequireAuth><GameListings /></RequireAuth>} />
          <Route path="profile/settings" element={<RequireAuth><Settings /></RequireAuth>} />
          <Route path="profile/billing" element={<RequireAuth><Billing /></RequireAuth>} />
          <Route path="report-bug" element={<RequireAuth><ReportBug /></RequireAuth>} />
          {/* Staff pages: the payments service checks the permission on every request. */}
          <Route path="profile/staff/refunds" element={<RequireAuth><RefundRequests /></RequireAuth>} />
          <Route path="profile/staff/payments" element={<RequireAuth><PaymentLogs /></RequireAuth>} />
          <Route path="profile/staff/roles" element={<RequireAuth><Roles /></RequireAuth>} />
          <Route path="profile/staff/products" element={<RequireAuth><StaffProducts /></RequireAuth>} />
          <Route path="profile/staff/discounts" element={<RequireAuth><Discounts /></RequireAuth>} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
