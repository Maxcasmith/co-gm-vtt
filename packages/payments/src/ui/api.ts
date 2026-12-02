import type { BillingPayment, ProductCode } from "shared";

// The payments pages' only way to talk to the server. Same origin (/api), so the login cookie
// rides along automatically. When the 15-minute access token expires, ask the api for a fresh one
// (the refresh cookie is only sent there) and retry once.

export const API_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:3001";
export const WEB_URL: string = import.meta.env.VITE_WEB_URL ?? "http://localhost:5174";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

// One refresh at a time: refresh tokens rotate, and the api treats a second use of the old one as
// theft (revoking every session). Requests that expire together all wait on this one.
let refreshing: Promise<boolean> | null = null;
function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${API_URL}/api/auth/refresh`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}" })
    .then(r => r.ok, () => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function call<T>(method: "GET" | "POST", path: string, body?: object, retried = false): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : null,
  });
  // Every endpoint answers JSON. Anything else (an HTML page, an empty body) is an error — never
  // hand it to a page as if it were data.
  const data = (await res.json().catch(() => null)) as ({ code?: string; error?: string } & object) | null;
  if (res.ok) {
    if (data === null) throw new ApiError(res.status, "bad_response", "Unexpected reply from the server. Please reload.");
    return data as T;
  }

  if (res.status === 401 && data?.code === "TOKEN_EXPIRED" && !retried && (await refreshSession())) {
    return call<T>(method, path, body, true);
  }
  throw new ApiError(res.status, data?.code ?? "error", data?.error ?? "Something went wrong.");
}

export type { ProductCode };
export type ConsentKey = "acceptedTerms" | "acknowledgedRenewal" | "waivedWithdrawal";

export interface Product {
  code: ProductCode;
  name: string;
  priceCents: number;
  currency: string;
  billingInterval: "month" | null;
  /** A credit pack's credits, or Cloud's monthly allowance; null for Desktop. */
  credits: number | null;
  /** A booked price change (ISO date), already worded into disclosure + consents. */
  scheduledChange: { priceCents: number; effectiveAt: string } | null;
  disclosure: string[];
  consents: { key: ConsentKey; text: string }[];
}

export interface AppliedDiscount {
  code: string;
  /** e.g. "$15.96 for the first month, then $19.95/month". */
  priceInWords: string;
}

export interface Me {
  id: string;
  email: string;
  firstName: string;
  products: string[];
  permissions: string[];
}

export const api = {
  products: () => call<{ products: Product[]; refundReasons: string[] }>("GET", "/api/products"),
  me: () => call<Me>("GET", "/api/me"),
  checkout: (productCode: ProductCode, consents: Partial<Record<ConsentKey, boolean>>, discountCode: string | null) =>
    call<{ url: string }>("POST", "/api/checkout", { productCode, consents, discountCode }),
  /** The product's wording redone with a promo code; ApiError with the reason if it can't be used. */
  previewDiscount: (productCode: ProductCode, code: string) =>
    call<{ product: Product; discount: AppliedDiscount }>("POST", "/api/discounts/preview", { productCode, code }),
  /** Used by the refund page to find the payment being refunded. Shape: shared BillingResponse. */
  billing: () => call<{ canManageSubscription: boolean; payments: BillingPayment[] }>("GET", "/api/billing"),
  requestRefund: (paymentLogId: string, reason: string, details: string) =>
    call<{ id: string }>("POST", "/api/refunds", { paymentLogId, reason, details }),
  fakeCheckout: (session: string) =>
    call<{ product: { name: string; priceCents: number; currency: string; billingInterval: "month" | null }; cancelUrl: string }>("GET", `/api/fake/checkout/${session}`),
  fakePay: (session: string) => call<{ redirect: string }>("POST", `/api/fake/checkout/${session}/pay`),
  fakeEndSubscription: (subscriptionId: string) => call<{ ok: true }>("POST", `/api/fake/subscriptions/${subscriptionId}/end`),
};
