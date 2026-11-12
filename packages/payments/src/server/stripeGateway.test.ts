// Unit tests for the REAL Stripe gateway — offline. Webhook signatures are produced with the
// Stripe SDK's own test helper, so the actual verification code runs, not a mock of it.
import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import type { CheckoutRequest } from "./gateway.ts";
import { buildCheckoutParams, buildCouponParams, StripeGateway } from "./stripeGateway.ts";

const SECRET = "whsec_test_secret";
const gateway = new StripeGateway("sk_test_offline", SECRET);
const stripe = new Stripe("sk_test_offline");

/** A webhook body + a valid Stripe-Signature header for it. */
function signed(event: object, secret = SECRET) {
  const payload = JSON.stringify(event);
  return { body: Buffer.from(payload), header: stripe.webhooks.generateTestHeaderString({ payload, secret }) };
}
const evt = (type: string, object: object) => ({ id: `evt_${type}`, object: "event", type, data: { object } });

const request = (billingInterval: "month" | null): CheckoutRequest => ({
  userId: "user-1",
  email: "buyer@example.com",
  product: { code: billingInterval ? "cloud" : "desktop", name: "Thing", priceCents: 1995, currency: "usd", billingInterval },
  discount: null,
  consent: { termsVersion: "2026-11-12", text: ["I agree to the terms.", "I understand it renews."], consentedAt: "2026-11-12T00:00:00.000Z" },
  successUrl: "https://payments.example.com/success",
  cancelUrl: "https://payments.example.com/cancelled",
});

describe("checkout page we ask Stripe for", () => {
  it("charges our DB price, tax-inclusive, with Stripe Tax on", () => {
    const params = buildCheckoutParams(request(null));
    const price = params.line_items![0]!.price_data!;
    expect(price.unit_amount).toBe(1995);
    expect(price.currency).toBe("usd");
    expect(price.tax_behavior).toBe("inclusive");
    expect(params.automatic_tax).toEqual({ enabled: true });
    expect(params.line_items![0]!.quantity).toBe(1);
  });
  it("one-time products are a single payment, with an invoice carrying the consent record", () => {
    const params = buildCheckoutParams(request(null));
    expect(params.mode).toBe("payment");
    expect(params.line_items![0]!.price_data!.recurring).toBeUndefined();
    expect(params.invoice_creation?.enabled).toBe(true);
    expect(params.invoice_creation?.invoice_data?.footer).toContain("I agree to the terms.");
  });
  it("subscriptions renew monthly and carry the consent record", () => {
    const params = buildCheckoutParams(request("month"));
    expect(params.mode).toBe("subscription");
    expect(params.line_items![0]!.price_data!.recurring).toEqual({ interval: "month" });
    expect(params.subscription_data?.description).toContain("I understand it renews.");
  });
  it("records who bought what and which terms they agreed to", () => {
    const params = buildCheckoutParams(request("month"));
    expect(params.client_reference_id).toBe("user-1");
    expect(params.metadata).toMatchObject({ userId: "user-1", productCode: "cloud", termsVersion: "2026-11-12" });
  });
  it("consent records respect Stripe's length limits", () => {
    const long = { ...request("month"), consent: { ...request("month").consent, text: ["x".repeat(6000)] } };
    expect(buildCheckoutParams(long).subscription_data!.description!.length).toBeLessThanOrEqual(500);
    const longOnce = { ...request(null), consent: { ...request(null).consent, text: ["x".repeat(6000)] } };
    expect(buildCheckoutParams(longOnce).invoice_creation!.invoice_data!.footer!.length).toBeLessThanOrEqual(5000);
  });
  it("the checkout page expires after 30 minutes", () => {
    const params = buildCheckoutParams(request(null));
    const inMinutes = (params.expires_at! - Date.now() / 1000) / 60;
    expect(inMinutes).toBeGreaterThan(29);
    expect(inMinutes).toBeLessThanOrEqual(30);
  });
});

describe("promo codes at Stripe", () => {
  const withCode = { ...request("month"), discount: { id: "disc-1", code: "LAUNCH20", couponId: "co_1" } };
  it("checkout applies our coupon and records which code was used", () => {
    const params = buildCheckoutParams(withCode);
    expect(params.discounts).toEqual([{ coupon: "co_1" }]);
    expect(params.metadata).toMatchObject({ discountId: "disc-1", discountCode: "LAUNCH20" });
    // The price we send is still the full price; Stripe takes the coupon off it.
    expect(params.line_items![0]!.price_data!.unit_amount).toBe(1995);
  });
  it("without a code there's no discount, and customers can't type Stripe's own codes", () => {
    const params = buildCheckoutParams(request("month"));
    expect(params.discounts).toBeUndefined();
    expect(params.allow_promotion_codes).toBeUndefined();
    expect(params.metadata).not.toHaveProperty("discountId");
  });
  const coupon = { code: "LAUNCH20", kind: "percent" as const, value: 20, currency: null, duration: "once" as const, durationMonths: null, expiresAt: null, maxUses: null };
  it("a percent code is a percent_off coupon", () => {
    expect(buildCouponParams(coupon)).toEqual({ name: "LAUNCH20", percent_off: 20, duration: "once", metadata: { code: "LAUNCH20" } });
  });
  it("an amount code is amount_off in its currency, for N months, with Stripe enforcing expiry and use limit", () => {
    const expiresAt = new Date("2027-01-01T00:00:00Z");
    expect(buildCouponParams({ ...coupon, kind: "amount", value: 500, currency: "usd", duration: "repeating", durationMonths: 3, expiresAt, maxUses: 100 })).toEqual({
      name: "LAUNCH20", amount_off: 500, currency: "usd", duration: "repeating", duration_in_months: 3,
      redeem_by: expiresAt.getTime() / 1000, max_redemptions: 100, metadata: { code: "LAUNCH20" },
    });
  });
});

describe("webhook signature", () => {
  const event = evt("customer.subscription.deleted", { id: "sub_1" });
  it("accepts a correctly signed webhook", () => {
    const { body, header } = signed(event);
    expect(gateway.parseWebhook(body, header).kind).toBe("subscription_ended");
  });
  it("rejects a missing signature", () => {
    expect(() => gateway.parseWebhook(Buffer.from(JSON.stringify(event)), undefined)).toThrow();
  });
  it("rejects a webhook signed with someone else's secret", () => {
    const { body, header } = signed(event, "whsec_attacker");
    expect(() => gateway.parseWebhook(body, header)).toThrow();
  });
  it("rejects a body changed after signing (e.g. amount edited)", () => {
    const { header } = signed(event);
    const tampered = Buffer.from(JSON.stringify(evt("customer.subscription.deleted", { id: "sub_someone_else" })));
    expect(() => gateway.parseWebhook(tampered, header)).toThrow();
  });
  it("rejects an old replayed webhook (over 5 minutes)", () => {
    const payload = JSON.stringify(event);
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: Math.floor(Date.now() / 1000) - 600 });
    expect(() => gateway.parseWebhook(Buffer.from(payload), header)).toThrow();
  });
});

describe("translating Stripe events", () => {
  const parse = (event: object) => { const { body, header } = signed(event); return gateway.parseWebhook(body, header); };
  const paidSession = {
    id: "cs_1", payment_status: "paid", metadata: { userId: "user-1", productCode: "desktop" }, client_reference_id: "user-1",
    amount_total: 6995, total_details: { amount_tax: 1167 }, currency: "usd",
    payment_intent: "pi_1", subscription: null, invoice: "in_ignored", customer_details: { email: "buyer@example.com" },
  };

  it("a paid one-time checkout is a purchase refundable via its PaymentIntent", () => {
    expect(parse(evt("checkout.session.completed", paidSession))).toEqual({
      kind: "purchase", eventId: "evt_checkout.session.completed", userId: "user-1", productCode: "desktop",
      email: "buyer@example.com", amountCents: 6995, taxCents: 1167, currency: "usd", paymentRef: "pi_1", subscriptionId: null, discountId: null,
    });
  });
  it("a purchase with a promo code carries our discount id (to log which code was used)", () => {
    const e = parse(evt("checkout.session.completed", { ...paidSession, amount_total: 5596, metadata: { userId: "user-1", productCode: "desktop", discountId: "disc-1" } }));
    expect(e).toMatchObject({ kind: "purchase", amountCents: 5596, discountId: "disc-1" });
  });
  it("a paid subscription checkout is a purchase refundable via its first invoice", () => {
    const e = parse(evt("checkout.session.completed", { ...paidSession, metadata: { userId: "user-1", productCode: "cloud" }, payment_intent: null, subscription: "sub_1", invoice: "in_1" }));
    expect(e).toMatchObject({ kind: "purchase", productCode: "cloud", paymentRef: "in_1", subscriptionId: "sub_1" });
  });
  it("an unpaid checkout grants nothing (slow payment methods confirm later)", () => {
    expect(parse(evt("checkout.session.completed", { ...paidSession, payment_status: "unpaid" })).kind).toBe("ignored");
  });
  it("a delayed payment that succeeds later is a purchase", () => {
    expect(parse(evt("checkout.session.async_payment_succeeded", paidSession)).kind).toBe("purchase");
  });
  it("a checkout without our metadata is an error, not a silent grant", () => {
    expect(() => parse(evt("checkout.session.completed", { ...paidSession, metadata: {}, client_reference_id: null }))).toThrow();
    expect(() => parse(evt("checkout.session.completed", { ...paidSession, metadata: { userId: "u", productCode: "free-stuff" } }))).toThrow();
  });
  it("a monthly renewal is a renewal, with tax summed", () => {
    const invoice = {
      id: "in_2", billing_reason: "subscription_cycle", amount_paid: 1995, currency: "usd",
      total_taxes: [{ amount: 200 }, { amount: 50 }], parent: { subscription_details: { subscription: "sub_1" } },
      lines: { data: [{ period: { start: 1797000000, end: 1799600000 } }] },
    };
    expect(parse(evt("invoice.paid", invoice))).toEqual({
      kind: "renewal", eventId: "evt_invoice.paid", subscriptionId: "sub_1", amountCents: 1995, taxCents: 250, currency: "usd", paymentRef: "in_2",
      paidUntil: new Date(1799600000 * 1000).toISOString(),
    });
  });
  it("the charge when a lapsed subscription is resumed counts as a renewal", () => {
    const invoice = {
      id: "in_3", billing_reason: "subscription_update", amount_paid: 1995, currency: "usd", total_taxes: [],
      parent: { subscription_details: { subscription: "sub_1" } }, lines: { data: [{ period: { start: 1, end: 1799600000 } }] },
    };
    expect(parse(evt("invoice.paid", invoice))).toMatchObject({ kind: "renewal", paymentRef: "in_3" });
  });
  it("subscription changes made anywhere (e.g. Stripe's portal) come through as a status", () => {
    const sub = (over: object) => parse(evt("customer.subscription.updated", { id: "sub_1", status: "active", pause_collection: null, cancel_at_period_end: false, ...over }));
    expect(sub({})).toEqual({ kind: "subscription_updated", eventId: "evt_customer.subscription.updated", subscriptionId: "sub_1", status: "active" });
    expect(sub({ pause_collection: { behavior: "void" } })).toMatchObject({ status: "paused" });
    expect(sub({ cancel_at_period_end: true })).toMatchObject({ status: "cancelling" });
    expect(sub({ status: "canceled" }).kind).toBe("ignored");
  });
  it("the first subscription invoice isn't logged twice (checkout already logged it)", () => {
    expect(parse(evt("invoice.paid", { id: "in_1", billing_reason: "subscription_create" })).kind).toBe("ignored");
  });
  it("our refunds carry their payment and whether to keep access", () => {
    const e = parse(evt("refund.created", { id: "re_1", amount: 1995, currency: "usd", payment_intent: "pi_x", metadata: { paymentRef: "in_1", keepAccess: "true" } }));
    expect(e).toEqual({ kind: "refunded", eventId: "evt_refund.created", refundId: "re_1", paymentRef: "in_1", amountCents: 1995, currency: "usd", keepAccess: true });
  });
  it("a refund made in the Stripe dashboard matches by PaymentIntent and removes access", () => {
    const e = parse(evt("refund.created", { id: "re_2", amount: 6995, currency: "usd", payment_intent: "pi_1", metadata: {} }));
    expect(e).toMatchObject({ kind: "refunded", paymentRef: "pi_1", keepAccess: false });
  });
  it("events we don't use are acknowledged and ignored", () => {
    expect(parse(evt("customer.created", { id: "cus_1" })).kind).toBe("ignored");
  });
});
