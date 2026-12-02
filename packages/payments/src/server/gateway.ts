// The contract between our payments logic and the card processor. Everything Stripe-specific
// (its object shapes, API calls, signature checking) lives in stripeGateway.ts; fakeGateway.ts
// implements the same contract with no network so the whole system runs and is tested without a
// Stripe account. Nothing outside those two files knows what a Stripe object looks like.

import type { ProductCode } from "shared";

export interface CheckoutRequest {
  userId: string;
  email: string;
  product: {
    code: ProductCode;
    name: string;
    /** Tax-inclusive cents, read from OUR database — never from the browser. */
    priceCents: number;
    currency: string;
    billingInterval: "month" | null;
  };
  /** A promo code we've already checked (rules.ts checkDiscountUsable); the processor applies its coupon. */
  discount: { id: string; code: string; couponId: string } | null;
  /** Recorded with the purchase as proof of what the customer agreed to. */
  consent: { termsVersion: string; text: string[]; consentedAt: string };
  successUrl: string;
  cancelUrl: string;
}

/**
 * What a processor event means for us. The webhook handler (purchases.ts) only ever sees these.
 * `eventId` is the processor's unique event id — used to ignore duplicate deliveries.
 * `paymentRef` is what to refund later: a one-time payment's id, or a subscription invoice's id.
 */
export type GatewayEvent =
  | {
    kind: "purchase";
    eventId: string;
    userId: string;
    productCode: ProductCode;
    email: string;
    amountCents: number;
    taxCents: number;
    currency: string;
    paymentRef: string;
    subscriptionId: string | null;
    /** Our discounts.id if a promo code was used (carried in the checkout's metadata). */
    discountId: string | null;
  }
  | {
    kind: "renewal";
    eventId: string;
    subscriptionId: string;
    amountCents: number;
    taxCents: number;
    currency: string;
    paymentRef: string;
    /** End of the month this payment covers (ISO). */
    paidUntil: string;
  }
  /**
   * The processor reports a subscription's state changed — including changes made outside our pages
   * (e.g. cancelled in the processor's portal). Ended subscriptions come as subscription_ended.
   */
  | { kind: "subscription_updated"; eventId: string; subscriptionId: string; status: "active" | "paused" | "cancelling" }
  /** A subscription has ended: cancelled at period end, or payments finally failed. */
  | { kind: "subscription_ended"; eventId: string; subscriptionId: string }
  /** Money went back — from our own approve button OR from someone refunding in the Stripe dashboard. */
  | {
    kind: "refunded";
    eventId: string;
    refundId: string;
    paymentRef: string;
    amountCents: number;
    currency: string;
    /** True only for our automatic duplicate-payment refunds: money back, access untouched. */
    keepAccess: boolean;
  }
  /** An event we don't act on. Acknowledged so the processor stops retrying it. */
  | { kind: "ignored"; eventId: string; type: string };

export interface RefundArgs {
  paymentRef: string;
  amountCents: number;
  /** Same key = same refund. Protects against paying a refund out twice on a retry. */
  idempotencyKey: string;
  /** Recorded on the refund so its webhook knows not to remove access (duplicate payments). */
  keepAccess: boolean;
}

/** A promo code as the processor needs it (Stripe: a Coupon). Limits are enforced there too. */
export interface CouponArgs {
  code: string;
  kind: "percent" | "amount";
  value: number;
  currency: string | null;
  duration: "once" | "repeating" | "forever";
  durationMonths: number | null;
  expiresAt: Date | null;
  maxUses: number | null;
}

/** The new price a subscription moves to (from its next renewal). */
export interface NewSubscriptionPrice {
  priceCents: number;
  currency: string;
  billingInterval: "month";
}

export interface PaymentGateway {
  /** Create a hosted checkout page; returns the URL to send the customer to. */
  createCheckout(request: CheckoutRequest): Promise<{ url: string }>;

  /**
   * Check the webhook really came from the processor (signature over the raw body) and translate
   * it. Throws if the signature is missing or wrong — never trust an unsigned webhook.
   */
  parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): GatewayEvent;

  /** Send money back. Returns the processor's refund id. */
  refund(args: RefundArgs): Promise<{ refundId: string }>;

  /** End a subscription right now (used when a subscription payment is refunded). */
  cancelSubscriptionNow(subscriptionId: string): Promise<void>;

  /** Stop charging; keep the subscription (and saved card) so it can be resumed. */
  pauseSubscription(subscriptionId: string): Promise<void>;

  /**
   * Start charging again. chargeNow = the paid month has run out: charge today and renew monthly from
   * today. Otherwise nothing is charged until the usual renewal date.
   */
  resumeSubscription(subscriptionId: string, options: { chargeNow: boolean }): Promise<void>;

  /** Stop renewing; the subscription ends when the paid month does. */
  cancelSubscriptionAtPeriodEnd(subscriptionId: string): Promise<void>;

  /** Undo cancelSubscriptionAtPeriodEnd (only possible before the month ends). */
  keepSubscription(subscriptionId: string): Promise<void>;

  /** Make the processor-side coupon for a new promo code. Returns its id. */
  createCoupon(args: CouponArgs): Promise<{ couponId: string }>;

  /** Stop a coupon being used again. Customers already using it keep their discount. */
  deactivateCoupon(couponId: string): Promise<void>;

  /** Charge this subscription a new price from its next renewal. No proration, no charge today. */
  changeSubscriptionPrice(subscriptionId: string, price: NewSubscriptionPrice): Promise<void>;

  /** A page where the customer manages / cancels their subscription. Returns its URL. */
  createManageSubscriptionPage(args: { subscriptionId: string; returnUrl: string }): Promise<{ url: string }>;
}
