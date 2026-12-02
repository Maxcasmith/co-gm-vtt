// The real card processor. This is the ONLY file that knows Stripe's object shapes; it turns
// them into our own GatewayEvent types (gateway.ts) so the rest of the service never changes if
// Stripe's API does. Written against stripe-node v23 (API version 2026-10-28) — see README
// "Assumptions to verify" for the parts that can only be confirmed against a real Stripe account.
//
// Card details never touch our servers: customers type them into Stripe's hosted Checkout page.
import Stripe from "stripe";
import { ProductCode } from "shared";
import type { CheckoutRequest, CouponArgs, GatewayEvent, NewSubscriptionPrice, PaymentGateway, RefundArgs } from "./gateway.ts";

export class StripeGateway implements PaymentGateway {
  private readonly stripe: Stripe;

  constructor(secretKey: string, private readonly webhookSecret: string) {
    this.stripe = new Stripe(secretKey);
  }

  async createCheckout(request: CheckoutRequest): Promise<{ url: string }> {
    const session = await this.stripe.checkout.sessions.create(buildCheckoutParams(request));
    if (!session.url) throw new Error("Stripe returned a checkout session without a URL");
    return { url: session.url };
  }

  parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): GatewayEvent {
    if (!signatureHeader) throw new Error("Missing Stripe-Signature header");
    // Throws if the body was not signed with our webhook secret (forged, or tampered in transit),
    // or if the signature is older than 5 minutes (a replayed old request).
    const event = this.stripe.webhooks.constructEvent(rawBody, signatureHeader, this.webhookSecret);
    return translateEvent(event);
  }

  async refund(args: RefundArgs): Promise<{ refundId: string }> {
    const paymentIntent = await this.paymentIntentFor(args.paymentRef);
    // The idempotency key makes a retried approve (double click, network blip) refund only once.
    const refund = await this.stripe.refunds.create(
      {
        payment_intent: paymentIntent,
        amount: args.amountCents,
        metadata: { paymentRef: args.paymentRef, keepAccess: String(args.keepAccess) },
      },
      { idempotencyKey: args.idempotencyKey },
    );
    return { refundId: refund.id };
  }

  async cancelSubscriptionNow(subscriptionId: string): Promise<void> {
    // Safe to call twice: an already-ended subscription is left alone instead of erroring.
    const subscription = await this.stripe.subscriptions.retrieve(subscriptionId);
    if (subscription.status === "canceled") return;
    await this.stripe.subscriptions.cancel(subscriptionId);
  }

  async pauseSubscription(subscriptionId: string): Promise<void> {
    // "void": invoices that come due while paused are voided — the customer is never charged for them.
    await this.stripe.subscriptions.update(subscriptionId, { pause_collection: { behavior: "void" }, cancel_at_period_end: false });
  }

  async resumeSubscription(subscriptionId: string, options: { chargeNow: boolean }): Promise<void> {
    const params: Stripe.SubscriptionUpdateParams = { pause_collection: "" }; // "" clears the pause
    if (options.chargeNow) {
      // Paid month ran out: restart the cycle today. Stripe invoices and charges immediately, and renews
      // monthly from today. No proration: a full month for the full price.
      params.billing_cycle_anchor = { type: "now" }; // an object in API 2026-10-28 ("now" as a plain string in older versions)
      params.proration_behavior = "none";
    }
    await this.stripe.subscriptions.update(subscriptionId, params);
  }

  async cancelSubscriptionAtPeriodEnd(subscriptionId: string): Promise<void> {
    await this.stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true, pause_collection: "" });
  }

  async keepSubscription(subscriptionId: string): Promise<void> {
    await this.stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: false });
  }

  async createCoupon(args: CouponArgs): Promise<{ couponId: string }> {
    const coupon = await this.stripe.coupons.create(buildCouponParams(args));
    return { couponId: coupon.id };
  }

  async deactivateCoupon(couponId: string): Promise<void> {
    // Deleting a coupon stops new checkouts using it; subscriptions already discounted keep it (Stripe docs).
    await this.stripe.coupons.del(couponId);
  }

  async changeSubscriptionPrice(subscriptionId: string, price: NewSubscriptionPrice): Promise<void> {
    // Our checkouts use inline price_data, so each subscription has one item with its own price. Swap
    // that item's price; "none" = no proration and no charge today — the new price starts at renewal.
    const subscription = await this.stripe.subscriptions.retrieve(subscriptionId);
    if (subscription.status === "canceled") return;
    const item = subscription.items.data[0];
    if (!item) throw new Error(`Subscription ${subscriptionId} has no items`);
    const product = typeof item.price.product === "string" ? item.price.product : item.price.product.id;
    await this.stripe.subscriptions.update(subscriptionId, {
      items: [{
        id: item.id,
        price_data: {
          currency: price.currency,
          unit_amount: price.priceCents,
          tax_behavior: "inclusive",
          product,
          recurring: { interval: price.billingInterval },
        },
      }],
      proration_behavior: "none",
    });
  }

  async createManageSubscriptionPage(args: { subscriptionId: string; returnUrl: string }): Promise<{ url: string }> {
    // Stripe's hosted Customer Portal: update card, see invoices, cancel. Cancel-at-period-end is
    // set in the Stripe dashboard (Settings → Billing → Customer portal).
    const subscription = await this.stripe.subscriptions.retrieve(args.subscriptionId);
    const customer = typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
    const portal = await this.stripe.billingPortal.sessions.create({ customer, return_url: args.returnUrl });
    return { url: portal.url };
  }

  /** One-time payments are refunded by PaymentIntent; subscription invoices by their paid payment. */
  private async paymentIntentFor(paymentRef: string): Promise<string> {
    if (paymentRef.startsWith("pi_")) return paymentRef;
    const invoice = await this.stripe.invoices.retrieve(paymentRef, { expand: ["payments"] });
    const paid = invoice.payments?.data.find(p => p.status === "paid");
    const pi = paid?.payment.payment_intent;
    if (!pi) throw new Error(`No paid payment found on invoice ${paymentRef}`);
    return typeof pi === "string" ? pi : pi.id;
  }
}

/**
 * The checkout page we ask Stripe for. Exported so a unit test can check, without network, that:
 * the price is ours (from the DB), tax is included not added, Stripe Tax and receipts are on,
 * and what the customer consented to is recorded.
 */
export function buildCheckoutParams(request: CheckoutRequest): Stripe.Checkout.SessionCreateParams {
  const { product } = request;
  const isSubscription = product.billingInterval !== null;
  const metadata = {
    userId: request.userId,
    productCode: product.code,
    termsVersion: request.consent.termsVersion,
    consentedAt: request.consent.consentedAt,
    ...(request.discount ? { discountId: request.discount.id, discountCode: request.discount.code } : {}),
  };
  // The consent sentences, as a durable record the customer also receives (receipt/invoice).
  // Stripe caps descriptions at 500 characters and invoice footers at 5000.
  const consentRecord = `Agreed at checkout: ${request.consent.text.join(" ")}`;

  return {
    mode: isSubscription ? "subscription" : "payment",
    customer_email: request.email,
    client_reference_id: request.userId,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: product.currency,
        unit_amount: product.priceCents,
        // "inclusive": the price already contains tax; Stripe Tax works out the VAT/GST inside it,
        // so the customer pays exactly the advertised price in every country.
        tax_behavior: "inclusive",
        product_data: { name: product.name },
        ...(isSubscription ? { recurring: { interval: product.billingInterval! } } : {}),
      },
    }],
    automatic_tax: { enabled: true },
    // Our own promo code, already checked by us; Stripe applies the matching coupon (and re-checks its
    // expiry / use limit). Customers can't type Stripe codes themselves: we don't allow_promotion_codes.
    ...(request.discount ? { discounts: [{ coupon: request.discount.couponId }] } : {}),
    metadata,
    // The page stops working after 30 minutes (Stripe's minimum). Within that time purchases.ts hands
    // the same page back if the customer clicks "buy" again, so one checkout can't be paid twice.
    expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    success_url: request.successUrl,
    cancel_url: request.cancelUrl,
    ...(isSubscription
      ? { subscription_data: { metadata, description: consentRecord.slice(0, 500) } }
      : {
        payment_intent_data: { metadata },
        // One-time payments don't get an invoice by default; ask for one so the customer gets a
        // proper invoice email with the consent record in its footer.
        invoice_creation: { enabled: true, invoice_data: { metadata, footer: consentRecord.slice(0, 5000) } },
      }),
  };
}

/** The Stripe coupon behind a promo code. Exported for a unit test. */
export function buildCouponParams(args: CouponArgs): Stripe.CouponCreateParams {
  return {
    name: args.code,
    ...(args.kind === "percent" ? { percent_off: args.value } : { amount_off: args.value, currency: args.currency! }), // amount codes always have a currency (rules.ts)
    duration: args.duration,
    ...(args.duration === "repeating" ? { duration_in_months: args.durationMonths! } : {}), // repeating always has months (rules.ts)
    ...(args.expiresAt ? { redeem_by: Math.floor(args.expiresAt.getTime() / 1000) } : {}),
    ...(args.maxUses ? { max_redemptions: args.maxUses } : {}),
    metadata: { code: args.code },
  };
}

/** Translate a verified Stripe event into what it means for us. Exported for unit tests. */
export function translateEvent(event: Stripe.Event): GatewayEvent {
  switch (event.type) {
    // A checkout finished. For cards the money is already taken ("paid"); for slower methods
    // (bank debits) it isn't yet, and "async_payment_succeeded" arrives later instead.
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      if (session.payment_status !== "paid") return { kind: "ignored", eventId: event.id, type: `${event.type}:unpaid` };
      const userId = session.metadata?.userId ?? session.client_reference_id;
      const productCode = ProductCode.safeParse(session.metadata?.productCode).data;
      if (!userId || !productCode) {
        throw new Error(`Checkout session ${session.id} is missing our userId/productCode metadata`);
      }
      const subscriptionId = idOf(session.subscription);
      // Subscriptions are refunded through their invoice; one-time payments through the PaymentIntent.
      const paymentRef = subscriptionId ? idOf(session.invoice) : idOf(session.payment_intent);
      if (!paymentRef) throw new Error(`Checkout session ${session.id} has no payment or invoice`);
      return {
        kind: "purchase",
        eventId: event.id,
        userId,
        productCode,
        email: session.customer_details?.email ?? session.customer_email ?? "",
        amountCents: session.amount_total ?? 0,
        taxCents: session.total_details?.amount_tax ?? 0,
        currency: session.currency ?? "usd",
        paymentRef,
        subscriptionId,
        discountId: session.metadata?.discountId ?? null,
      };
    }

    // Money taken for a subscription: a monthly renewal, or the charge when a lapsed subscription is
    // resumed (we restart its cycle, which Stripe bills as a "subscription_update"). The first payment
    // is already logged as the purchase by checkout.session.completed.
    case "invoice.paid": {
      const invoice = event.data.object;
      if (invoice.billing_reason !== "subscription_cycle" && invoice.billing_reason !== "subscription_update") {
        return { kind: "ignored", eventId: event.id, type: `invoice.paid:${invoice.billing_reason}` };
      }
      const subscriptionId = idOf(invoice.parent?.subscription_details?.subscription ?? null);
      if (!subscriptionId) throw new Error(`Renewal invoice ${invoice.id} has no subscription`);
      return {
        kind: "renewal",
        eventId: event.id,
        subscriptionId,
        amountCents: invoice.amount_paid,
        taxCents: (invoice.total_taxes ?? []).reduce((sum, t) => sum + t.amount, 0),
        currency: invoice.currency,
        paymentRef: invoice.id,
        paidUntil: new Date((invoice.lines.data[0]?.period.end ?? invoice.period_end) * 1000).toISOString(),
      };
    }

    // State changes, including ones made outside our pages (the Stripe portal, the dashboard).
    case "customer.subscription.updated": {
      const subscription = event.data.object;
      if (subscription.status === "canceled") return { kind: "ignored", eventId: event.id, type: "customer.subscription.updated:canceled" };
      const status = subscription.pause_collection ? "paused" : subscription.cancel_at_period_end ? "cancelling" : "active";
      return { kind: "subscription_updated", eventId: event.id, subscriptionId: subscription.id, status };
    }

    case "customer.subscription.deleted":
      return { kind: "subscription_ended", eventId: event.id, subscriptionId: event.data.object.id };

    case "refund.created": {
      const refund = event.data.object;
      // Our own refunds carry the payment they belong to; dashboard refunds only have the PaymentIntent.
      const paymentRef = refund.metadata?.paymentRef ?? idOf(refund.payment_intent);
      if (!paymentRef) return { kind: "ignored", eventId: event.id, type: "refund.created:no-payment" };
      return {
        kind: "refunded",
        eventId: event.id,
        refundId: refund.id,
        paymentRef,
        amountCents: refund.amount,
        currency: refund.currency,
        keepAccess: refund.metadata?.keepAccess === "true",
      };
    }

    default:
      return { kind: "ignored", eventId: event.id, type: event.type };
  }
}

/** Stripe fields are either an id string or the expanded object; we only ever want the id. */
function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}
