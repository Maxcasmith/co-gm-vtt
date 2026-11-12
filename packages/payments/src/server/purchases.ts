// Buying, and everything that happens when the processor tells us money moved.
//
//   startCheckout()      customer clicks "Continue to checkout"  → we build a checkout page
//   handleGatewayEvent() processor webhook (paid / renewed / ended / refunded) → log + access
//   recordRefund()       the one place a refund is written down and access is removed
//
// Golden rule: access is granted ONLY after the processor confirms payment (a verified webhook),
// never because the browser says so. The browser's "success" page just shows a message.
import type mysql from "mysql2/promise";
import * as db from "./db.ts";
import type { Config } from "./config.ts";
import type { GatewayEvent, PaymentGateway } from "./gateway.ts";
import type { Identity } from "./identity.ts";
import { HttpError, assertRule } from "./httpError.ts";
import { checkCanPurchase, checkConsents, consentText, requiredConsents, TERMS_VERSION } from "./rules.ts";

export interface Deps {
  pool: mysql.Pool;
  gateway: PaymentGateway;
  config: Pick<Config, "publicUrl" | "webUrl">;
  /** Injectable clock so tests can move time (refund windows). */
  now: () => Date;
}

// ── Checkout ─────────────────────────────────────────────────────────────────────────────────

// Checkout pages handed out in the last 25 minutes, per customer + product. Clicking "buy" twice,
// or in two tabs, returns the same page — and one page can only be paid once.
// ponytail: in-memory, so it resets on restart and isn't shared between instances. Fine for one
// server; move to the DB (or Stripe session lookup) if payments ever runs on more than one.
const openCheckouts = new Map<string, { url: string; expiresAt: number }>();
const REUSE_CHECKOUT_MS = 25 * 60 * 1000;

export async function startCheckout(deps: Deps, user: Identity, body: { productCode?: unknown; consents?: unknown }): Promise<{ url: string }> {
  const product = typeof body.productCode === "string" ? await db.getProductByCode(deps.pool, body.productCode) : null;
  // Ownership comes from our DB, not from anything the browser sent.
  assertRule(checkCanPurchase(product, await db.ownedProductCodes(deps.pool, user.id)));
  const consents = (body.consents && typeof body.consents === "object" ? body.consents : {}) as Record<string, unknown>;
  // product! is safe: checkCanPurchase above throws for a null product.
  assertRule(checkConsents(product!, consents));
  const forSale = product!;

  const key = `${user.id}:${forSale.code}`;
  const open = openCheckouts.get(key);
  if (open && open.expiresAt > deps.now().getTime()) return { url: open.url };

  const texts = consentText(forSale);
  const { url } = await deps.gateway.createCheckout({
    userId: user.id,
    email: user.email,
    // The price is the one in our database right now. Whatever the browser shows is display only.
    product: {
      code: forSale.code,
      name: forSale.name,
      priceCents: forSale.priceCents!, // checkCanPurchase rejects a null price
      currency: forSale.currency,
      billingInterval: forSale.billingInterval,
    },
    consent: {
      termsVersion: TERMS_VERSION,
      text: requiredConsents(forSale).map(k => texts[k]),
      consentedAt: deps.now().toISOString(),
    },
    successUrl: `${deps.config.publicUrl}/success?product=${forSale.code}`,
    cancelUrl: `${deps.config.publicUrl}/cancelled?product=${forSale.code}`,
  });
  openCheckouts.set(key, { url, expiresAt: deps.now().getTime() + REUSE_CHECKOUT_MS });
  return { url };
}

/** Test helper: forget handed-out checkout pages between tests. */
export function clearOpenCheckouts(): void {
  openCheckouts.clear();
}

// ── Webhook events ───────────────────────────────────────────────────────────────────────────

export type EventOutcome = "processed" | "duplicate" | "ignored" | "unmatched" | "duplicate_purchase_refunded";

export async function handleGatewayEvent(deps: Deps, event: GatewayEvent): Promise<EventOutcome> {
  switch (event.kind) {
    case "purchase": return handlePurchase(deps, event);
    case "renewal": return handleRenewal(deps, event);
    case "subscription_ended": return handleSubscriptionEnded(deps, event);
    case "refunded": return handleRefunded(deps, event);
    case "ignored": return "ignored";
  }
}

async function handlePurchase(deps: Deps, event: Extract<GatewayEvent, { kind: "purchase" }>): Promise<EventOutcome> {
  const product = await db.getProductByCode(deps.pool, event.productCode);
  if (!product) throw new Error(`Paid for unknown product ${event.productCode}`);

  const result = await db.withTransaction(deps.pool, async (conn) => {
    // One purchase per account at a time (see lockUser). A deleted account can still have paid —
    // the money is logged with no user and refunded below.
    const accountExists = await db.lockUser(conn, event.userId);
    const alreadyOwned = accountExists && (await db.ownedProductCodes(conn, event.userId)).includes(product.code);
    const user = accountExists ? await db.getUser(conn, event.userId) : null;

    const log = await db.insertPaymentLog(conn, {
      userId: accountExists ? event.userId : null,
      email: event.email || user?.email || "",
      productId: product.id,
      event: "purchase",
      amountCents: event.amountCents,
      taxCents: event.taxCents,
      currency: event.currency,
      refundOfId: null,
      stripeEventId: event.eventId,
      stripePaymentRef: event.paymentRef,
      stripeSubscriptionId: event.subscriptionId,
    });
    if (log.status === "duplicate") return { outcome: "duplicate" as const };

    // Paid twice for something they already have (or the account is gone): keep the record,
    // don't grant anything twice, and give the money back automatically after commit.
    if (alreadyOwned || !user) return { outcome: "refund_duplicate" as const, paymentId: log.id };

    await db.grantProduct(conn, event.userId, product.id);
    if (product.code === "desktop") await db.createLicenseIfMissing(conn, user.name, user.email);
    return { outcome: "processed" as const };
  });

  if (result.outcome === "refund_duplicate") {
    await refundInFull(deps, result.paymentId, { keepAccess: true, idempotencyKey: `duplicate:${result.paymentId}` });
    return "duplicate_purchase_refunded";
  }
  return result.outcome;
}

async function handleRenewal(deps: Deps, event: Extract<GatewayEvent, { kind: "renewal" }>): Promise<EventOutcome> {
  const purchase = await db.getSubscriptionPurchase(deps.pool, event.subscriptionId);
  if (!purchase) return "unmatched";
  const log = await db.insertPaymentLog(deps.pool, {
    userId: purchase.userId,
    email: purchase.email,
    productId: purchase.productId,
    event: "renewal",
    amountCents: event.amountCents,
    taxCents: event.taxCents,
    currency: event.currency,
    refundOfId: null,
    stripeEventId: event.eventId,
    stripePaymentRef: event.paymentRef,
    stripeSubscriptionId: event.subscriptionId,
  });
  return log.status === "duplicate" ? "duplicate" : "processed";
}

/**
 * A subscription ended (cancelled at period end, failed payments, or cancelled by a refund).
 * Access goes only if this was the customer's current subscription — ending an old or duplicate
 * one must not cut off the one they're paying for.
 */
async function handleSubscriptionEnded(deps: Deps, event: Extract<GatewayEvent, { kind: "subscription_ended" }>): Promise<EventOutcome> {
  const purchase = await db.getSubscriptionPurchase(deps.pool, event.subscriptionId);
  if (!purchase?.userId) return "unmatched";
  const current = await db.currentSubscriptionId(deps.pool, purchase.userId);
  if (current === null || current === event.subscriptionId) {
    await db.revokeProduct(deps.pool, purchase.userId, purchase.productId);
  }
  return "processed";
}

async function handleRefunded(deps: Deps, event: Extract<GatewayEvent, { kind: "refunded" }>): Promise<EventOutcome> {
  const payment = await db.getPaymentByRef(deps.pool, event.paymentRef);
  if (!payment) return "unmatched";
  const recorded = await db.withTransaction(deps.pool, conn =>
    recordRefund(conn, { payment, refundId: event.refundId, amountCents: event.amountCents, keepAccess: event.keepAccess }));
  await afterRefund(deps, payment);
  return recorded ? "processed" : "duplicate";
}

// ── Refunds (shared by the approve button, duplicate payments and dashboard refunds) ────────

/**
 * Write a refund down and, unless told not to, take away what it paid for:
 *   Desktop → remove access and revoke the license (stops working on next app start)
 *   Cloud   → remove access (afterRefund then ends the subscription: no further charges)
 * Keyed by the processor's refund id, so the same refund arriving twice (our approve call AND its
 * webhook) is written once. Returns false if it was already recorded.
 */
export async function recordRefund(
  conn: mysql.PoolConnection,
  args: { payment: db.PaymentLog; refundId: string; amountCents: number; keepAccess: boolean },
): Promise<boolean> {
  const { payment } = args;
  const log = await db.insertPaymentLog(conn, {
    userId: payment.userId,
    email: payment.email,
    productId: payment.productId,
    event: "refund",
    amountCents: args.amountCents,
    taxCents: 0,
    currency: payment.currency,
    refundOfId: payment.id,
    stripeEventId: `refund:${args.refundId}`,
    stripePaymentRef: payment.stripePaymentRef,
    stripeSubscriptionId: payment.stripeSubscriptionId,
  });
  if (log.status === "duplicate") return false;

  if (!args.keepAccess && payment.userId) {
    await db.revokeProduct(conn, payment.userId, payment.productId);
    if (payment.productCode === "desktop") await db.revokeLicenses(conn, payment.email);
  }
  return true;
}

/**
 * After a refund is committed: a refunded subscription payment always ends that subscription, so
 * it can't charge again — even a duplicate one. Ending it triggers subscription_ended, which only
 * removes access if it was the customer's current subscription. Runs outside the transaction
 * (it's a processor call) and is safe to repeat.
 */
export async function afterRefund(deps: Deps, payment: db.PaymentLog): Promise<void> {
  if (payment.stripeSubscriptionId) await deps.gateway.cancelSubscriptionNow(payment.stripeSubscriptionId);
}

/**
 * Refund whatever is left of a payment, in full.
 *
 * The processor call happens while the payment row is locked, so two refunds of the same payment
 * can't both go out. If our DB write fails after the processor already paid out, nothing is lost:
 * the processor's refund webhook records it (and the idempotency key stops a retry paying twice).
 */
export async function refundInFull(
  deps: Deps,
  paymentId: string,
  opts: { keepAccess: boolean; idempotencyKey: string },
  /** Runs under the same locks just before money moves; throw to stop the refund. */
  beforeRefund?: (conn: mysql.PoolConnection, payment: db.PaymentLog) => Promise<void>,
): Promise<void> {
  const payment = await db.withTransaction(deps.pool, async (conn) => {
    const payment = await db.getPayment(conn, paymentId, { lock: true });
    if (!payment?.stripePaymentRef) throw new HttpError(404, "not_found", "Payment not found");
    await beforeRefund?.(conn, payment);
    const amount = payment.amountCents - (await db.refundedCentsFor(conn, payment.id));
    if (amount > 0) {
      const { refundId } = await deps.gateway.refund({
        paymentRef: payment.stripePaymentRef, amountCents: amount, idempotencyKey: opts.idempotencyKey, keepAccess: opts.keepAccess,
      });
      await recordRefund(conn, { payment, refundId, amountCents: amount, keepAccess: opts.keepAccess });
    }
    return payment;
  });
  await afterRefund(deps, payment);
}
