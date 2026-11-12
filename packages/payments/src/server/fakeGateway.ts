// A stand-in for Stripe, used when PAYMENTS_FAKE=1 (local dev, unit/integration/e2e tests) — no
// account, no network, no real money. It honours the same PaymentGateway contract, and serves its
// own tiny "checkout" and "manage subscription" pages (see the /fake routes in app.ts) so the
// whole flow can be clicked through in a browser.
//
// It must never be reachable in production: index.ts only builds it when PAYMENTS_FAKE=1, and
// config.ts refuses to start without real Stripe keys otherwise.
import { randomUUID } from "node:crypto";
import { addMonths } from "shared";
import type { CheckoutRequest, CouponArgs, GatewayEvent, NewSubscriptionPrice, PaymentGateway, RefundArgs } from "./gateway.ts";
import { discountedCents } from "./rules.ts";

/** Webhooks sent to the fake must carry this header value (stands in for Stripe's signature). */
export const FAKE_SIGNATURE = "fake-signature-for-tests";

export class FakeGateway implements PaymentGateway {
  /** Checkouts started but not yet "paid", by fake session id. */
  readonly sessions = new Map<string, CheckoutRequest>();
  /** Every refund and cancellation asked for, so tests can assert on them. */
  readonly refunds: (RefundArgs & { refundId: string })[] = [];
  readonly cancelledSubscriptions: string[] = [];
  /** Set to make the next refund() call fail, to test that a failed refund changes nothing. */
  failNextRefund = false;
  /** Subscription calls made, in order, e.g. "pause:fake_sub_1", "resume-charge:fake_sub_1". */
  readonly subscriptionCalls: string[] = [];
  /**
   * Webhooks the fake has "sent" but not yet delivered. Like Stripe's, they arrive after the action
   * that caused them has finished: app.ts calls deliverPending() once the action's response is ready.
   */
  readonly pendingEvents: GatewayEvent[] = [];
  /** Where pending webhooks are delivered: app.ts points this at the real event handler. */
  onEvent: ((event: GatewayEvent) => Promise<unknown>) | null = null;

  async deliverPending(): Promise<void> {
    while (this.pendingEvents.length) await this.onEvent?.(this.pendingEvents.shift()!);
  }
  /** Coupons made for promo codes, by fake coupon id. `deleted` once deactivated. */
  readonly coupons = new Map<string, CouponArgs & { deleted: boolean }>();
  /**
   * What each fake subscription is charged, like Stripe's subscription item + attached coupon:
   * `charges` counts payments taken, so a "repeating" coupon stops after its months.
   */
  readonly subscriptions = new Map<string, { priceCents: number; currency: string; couponId: string | null; charges: number }>();

  /** Clock for the events it makes; tests point it at their own clock. */
  now: () => Date = () => new Date();

  constructor(private readonly publicUrl: string) {}

  async createCheckout(request: CheckoutRequest): Promise<{ url: string }> {
    const sessionId = `fake_cs_${randomUUID()}`;
    this.sessions.set(sessionId, request);
    return { url: `${this.publicUrl}/fake-checkout?session=${sessionId}` };
  }

  /** "Pay" a fake checkout: produces the same purchase event Stripe would send. */
  completeCheckout(sessionId: string): GatewayEvent {
    const request = this.sessions.get(sessionId);
    if (!request) throw new Error("Unknown fake checkout session");
    this.sessions.delete(sessionId);
    const isSubscription = request.product.billingInterval !== null;
    const couponId = request.discount?.couponId ?? null;
    const subscriptionId = isSubscription ? `fake_sub_${randomUUID()}` : null;
    if (subscriptionId) {
      this.subscriptions.set(subscriptionId, { priceCents: request.product.priceCents, currency: request.product.currency, couponId, charges: 1 });
    }
    return {
      kind: "purchase",
      eventId: `fake_evt_${randomUUID()}`,
      userId: request.userId,
      productCode: request.product.code,
      email: request.email,
      amountCents: this.priceAfterCoupon(request.product.priceCents, couponId, 0),
      taxCents: 0, // the fake doesn't compute tax
      currency: request.product.currency,
      paymentRef: isSubscription ? `fake_in_${randomUUID()}` : `fake_pi_${randomUUID()}`,
      subscriptionId,
      discountId: request.discount?.id ?? null,
    };
  }

  /** What Stripe would charge: the coupon applies while its duration lasts (`charge` counts from 0). */
  private priceAfterCoupon(priceCents: number, couponId: string | null, charge: number): number {
    const coupon = couponId ? this.coupons.get(couponId) : undefined;
    if (!coupon) return priceCents;
    const lasts = coupon.duration === "forever" || (coupon.duration === "once" ? charge === 0 : charge < coupon.durationMonths!);
    return lasts ? discountedCents(priceCents, coupon) : priceCents;
  }

  /** Fake webhooks are our own GatewayEvent JSON, "signed" with FAKE_SIGNATURE. */
  parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): GatewayEvent {
    if (signatureHeader !== FAKE_SIGNATURE) throw new Error("Bad fake webhook signature");
    return JSON.parse(rawBody.toString("utf8")) as GatewayEvent;
  }

  async refund(args: RefundArgs): Promise<{ refundId: string }> {
    if (this.failNextRefund) {
      this.failNextRefund = false;
      throw new Error("Fake processor refused the refund");
    }
    // Same idempotency behaviour as Stripe: same key, same refund, no second payout.
    const existing = this.refunds.find(r => r.idempotencyKey === args.idempotencyKey);
    if (existing) return { refundId: existing.refundId };
    const refundId = `fake_re_${randomUUID()}`;
    this.refunds.push({ refundId, ...args });
    return { refundId };
  }

  async cancelSubscriptionNow(subscriptionId: string): Promise<void> {
    this.cancelledSubscriptions.push(subscriptionId);
  }

  async pauseSubscription(subscriptionId: string): Promise<void> {
    this.subscriptionCalls.push(`pause:${subscriptionId}`);
  }

  async resumeSubscription(subscriptionId: string, options: { chargeNow: boolean }): Promise<void> {
    this.subscriptionCalls.push(`${options.chargeNow ? "resume-charge" : "resume"}:${subscriptionId}`);
    if (!options.chargeNow) return;
    // Like Stripe restarting the cycle: an immediate charge covering a month from today, at the
    // subscription's own price. (A subscription this fake didn't start, e.g. hand-inserted: Cloud's seeded price.)
    const sub = this.subscriptions.get(subscriptionId) ?? { priceCents: 1995, currency: "usd", couponId: null, charges: 1 };
    const amountCents = this.priceAfterCoupon(sub.priceCents, sub.couponId, sub.charges);
    sub.charges += 1;
    this.pendingEvents.push({
      kind: "renewal",
      eventId: `fake_evt_${randomUUID()}`,
      subscriptionId,
      amountCents,
      taxCents: 0,
      currency: sub.currency,
      paymentRef: `fake_in_${randomUUID()}`,
      paidUntil: addMonths(this.now(), 1).toISOString(),
    });
  }

  async cancelSubscriptionAtPeriodEnd(subscriptionId: string): Promise<void> {
    this.subscriptionCalls.push(`cancel:${subscriptionId}`);
  }

  async keepSubscription(subscriptionId: string): Promise<void> {
    this.subscriptionCalls.push(`keep:${subscriptionId}`);
  }

  async createCoupon(args: CouponArgs): Promise<{ couponId: string }> {
    const couponId = `fake_coupon_${randomUUID()}`;
    this.coupons.set(couponId, { ...args, deleted: false });
    return { couponId };
  }

  async deactivateCoupon(couponId: string): Promise<void> {
    const coupon = this.coupons.get(couponId);
    if (coupon) coupon.deleted = true;
  }

  async changeSubscriptionPrice(subscriptionId: string, price: NewSubscriptionPrice): Promise<void> {
    this.subscriptionCalls.push(`price:${subscriptionId}:${price.priceCents}`);
    const sub = this.subscriptions.get(subscriptionId);
    if (sub) sub.priceCents = price.priceCents;
  }

  async createManageSubscriptionPage(args: { subscriptionId: string; returnUrl: string }): Promise<{ url: string }> {
    const query = new URLSearchParams({ subscription: args.subscriptionId, return: args.returnUrl });
    return { url: `${this.publicUrl}/fake-portal?${query}` };
  }
}
