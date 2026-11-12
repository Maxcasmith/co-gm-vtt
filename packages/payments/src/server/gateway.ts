// The contract between our payments logic and the card processor. Everything Stripe-specific
// (its object shapes, API calls, signature checking) lives in stripeGateway.ts; fakeGateway.ts
// implements the same contract with no network so the whole system runs and is tested without a
// Stripe account. Nothing outside those two files knows what a Stripe object looks like.

export interface CheckoutRequest {
  userId: string;
  email: string;
  product: {
    code: "cloud" | "desktop";
    name: string;
    /** Tax-inclusive cents, read from OUR database — never from the browser. */
    priceCents: number;
    currency: string;
    billingInterval: "month" | null;
  };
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
    productCode: "cloud" | "desktop";
    email: string;
    amountCents: number;
    taxCents: number;
    currency: string;
    paymentRef: string;
    subscriptionId: string | null;
  }
  | {
    kind: "renewal";
    eventId: string;
    subscriptionId: string;
    amountCents: number;
    taxCents: number;
    currency: string;
    paymentRef: string;
  }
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

  /** A page where the customer manages / cancels their subscription. Returns its URL. */
  createManageSubscriptionPage(args: { subscriptionId: string; returnUrl: string }): Promise<{ url: string }>;
}
