// A stand-in for Stripe, used when PAYMENTS_FAKE=1 (local dev, unit/integration/e2e tests) — no
// account, no network, no real money. It honours the same PaymentGateway contract, and serves its
// own tiny "checkout" and "manage subscription" pages (see the /fake routes in app.ts) so the
// whole flow can be clicked through in a browser.
//
// It must never be reachable in production: index.ts only builds it when PAYMENTS_FAKE=1, and
// config.ts refuses to start without real Stripe keys otherwise.
import { randomUUID } from "node:crypto";
import type { CheckoutRequest, GatewayEvent, PaymentGateway, RefundArgs } from "./gateway.ts";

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
    return {
      kind: "purchase",
      eventId: `fake_evt_${randomUUID()}`,
      userId: request.userId,
      productCode: request.product.code,
      email: request.email,
      amountCents: request.product.priceCents,
      taxCents: 0, // the fake doesn't compute tax
      currency: request.product.currency,
      paymentRef: isSubscription ? `fake_in_${randomUUID()}` : `fake_pi_${randomUUID()}`,
      subscriptionId: isSubscription ? `fake_sub_${randomUUID()}` : null,
    };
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

  async createManageSubscriptionPage(args: { subscriptionId: string; returnUrl: string }): Promise<{ url: string }> {
    const query = new URLSearchParams({ subscription: args.subscriptionId, return: args.returnUrl });
    return { url: `${this.publicUrl}/fake-portal?${query}` };
  }
}
