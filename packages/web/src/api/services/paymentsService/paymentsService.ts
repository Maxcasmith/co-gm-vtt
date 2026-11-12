import {
  AccountResponse,
  AccountsResponse,
  AdminDiscountsResponse,
  AdminPaymentsResponse,
  AdminProductsResponse,
  AdminRefundsResponse,
  BillingResponse,
  CreatedResponse,
  RedirectResponse,
  RolesResponse,
  SubscriptionResponse,
  type NewDiscount,
  type SubscriptionAction,
} from "shared";
import { PAYMENTS_URL } from "../../../data/products";
import type { AuthService } from "../authService/authService";

interface ApiError {
  code?: string;
  message: string;
  status: number;
}

// Billing and the staff pages live on this site, but their data comes from the payments service
// (payments.domain.com) — it's the one that talks to Stripe. The login cookie is shared across our
// subdomains, so these calls just include it. When the access token has expired, refresh it through
// the api (the same single refresh every other request waits on) and retry once.
export class PaymentsService {
  private readonly auth: AuthService;

  constructor(auth: AuthService) {
    this.auth = auth;
  }

  private async call(method: "GET" | "POST", path: string, body?: object, retried = false): Promise<unknown> {
    const res = await fetch(`${PAYMENTS_URL}/api/${path}`, {
      method,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : null,
    });
    const data = (await res.json().catch(() => null)) as { code?: string; error?: string } | null;
    if (res.ok && data !== null) return data;

    if (res.status === 401 && data?.code === "TOKEN_EXPIRED" && !retried) {
      await this.auth.refreshToken();
      return this.call(method, path, body, true);
    }
    const error: ApiError = { code: data?.code, message: data?.error ?? "Something went wrong.", status: res.status };
    throw error;
  }

  async billing() {
    return BillingResponse.parse(await this.call("GET", "billing"));
  }

  /** Pause / resume / cancel / keep the customer's subscription. Returns it as it is afterwards. */
  async changeSubscription(action: SubscriptionAction) {
    return SubscriptionResponse.parse(await this.call("POST", "billing/subscription", { action })).subscription;
  }

  /** URL of the processor's page where the customer updates their payment card. */
  async manageSubscription() {
    return RedirectResponse.parse(await this.call("POST", "billing/manage")).url;
  }

  async refundRequests() {
    return AdminRefundsResponse.parse(await this.call("GET", "admin/refunds")).requests;
  }

  async decideRefund(requestId: string, decision: "approve" | "deny", note: string) {
    await this.call("POST", `admin/refunds/${requestId}/decision`, { decision, note });
  }

  async paymentLogs() {
    return AdminPaymentsResponse.parse(await this.call("GET", "admin/payments")).payments;
  }

  async roles() {
    return RolesResponse.parse(await this.call("GET", "admin/roles")).roles;
  }

  async searchAccounts(email: string) {
    return AccountsResponse.parse(await this.call("GET", `admin/accounts?email=${encodeURIComponent(email)}`)).accounts;
  }

  async changeRole(accountId: string, action: "grant" | "revoke", roleCode: string) {
    return AccountResponse.parse(await this.call("POST", `admin/accounts/${accountId}/roles`, { action, roleCode })).account;
  }

  /** Every product, plus booked / past price changes (products.manage). */
  async products() {
    return AdminProductsResponse.parse(await this.call("GET", "admin/products"));
  }

  /** Book a price change for a date. Nothing changes until then. */
  async schedulePriceChange(productCode: string, priceCents: number, effectiveAt: string) {
    return CreatedResponse.parse(await this.call("POST", `admin/products/${productCode}/price-changes`, { priceCents, effectiveAt })).id;
  }

  async cancelPriceChange(changeId: string) {
    await this.call("POST", `admin/price-changes/${changeId}/cancel`);
  }

  async discounts() {
    return AdminDiscountsResponse.parse(await this.call("GET", "admin/discounts")).discounts;
  }

  async createDiscount(discount: NewDiscount) {
    return CreatedResponse.parse(await this.call("POST", "admin/discounts", discount)).id;
  }

  async deactivateDiscount(discountId: string) {
    await this.call("POST", `admin/discounts/${discountId}/deactivate`);
  }
}
