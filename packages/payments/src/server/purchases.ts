// Buying, and everything that happens when the processor tells us money moved.
//
//   startCheckout()      customer clicks "Continue to checkout"  → we build a checkout page
//   handleGatewayEvent() processor webhook (paid / renewed / ended / refunded) → log + access
//   recordRefund()       the one place a refund is written down and access is removed
//
// Credit packs grant no access: a paid pack adds its credits to the buyer's balance, and a refund takes
// back the credits it refunds. A Cloud purchase or renewal sets the month's credit allowance.
//
// Golden rule: access is granted ONLY after the processor confirms payment (a verified webhook),
// never because the browser says so. The browser's "success" page just shows a message.
import type mysql from "mysql2/promise";
import * as db from "./db.ts";
import type { Config } from "./config.ts";
import type { GatewayEvent, PaymentGateway } from "./gateway.ts";
import type { Identity } from "./identity.ts";
import { HttpError, assertRule } from "./httpError.ts";
import {
  checkCanPurchase, checkConsents, checkDiscountUsable, consentText, creditPackRefund, requiredConsents, TERMS_VERSION,
  type Discount, type ProductForSale, type PurchaseTerms,
} from "./rules.ts";
import { addMonths, isCreditPack, MILLI_PER_CREDIT } from "shared";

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

/**
 * Everything that changes what a buyer is told and charged: a promo code they typed (checked here —
 * throws a 400 with the reason if it can't be used) and a price change already booked.
 */
export async function purchaseTerms(
  deps: Deps,
  product: ProductForSale,
  discountCode: unknown,
): Promise<PurchaseTerms & { discount: Discount | null }> {
  const pending = await db.getPendingPriceChange(deps.pool, product.id);
  const scheduled = pending ? { priceCents: pending.priceCents, effectiveAt: pending.effectiveAt } : null;
  if (typeof discountCode !== "string" || discountCode.trim() === "") return { discount: null, scheduled };
  const discount = await db.getDiscountByCode(deps.pool, discountCode);
  const uses = discount ? await db.countDiscountUses(deps.pool, discount.id) : 0;
  assertRule(checkDiscountUsable(discount, product, deps.now(), uses));
  return { discount, scheduled };
}

export async function startCheckout(deps: Deps, user: Identity, body: { productCode?: unknown; consents?: unknown; discountCode?: unknown }): Promise<{ url: string }> {
  const product = typeof body.productCode === "string" ? await db.getProductByCode(deps.pool, body.productCode) : null;
  // Ownership comes from our DB, not from anything the browser sent.
  assertRule(checkCanPurchase(product, await db.ownedProductCodes(deps.pool, user.id)));
  const consents = (body.consents && typeof body.consents === "object" ? body.consents : {}) as Record<string, unknown>;
  // product! is safe: checkCanPurchase above throws for a null product.
  assertRule(checkConsents(product!, consents));
  const forSale = product!;
  // The code is checked again here, server-side: whatever the Purchase page showed is display only.
  const terms = await purchaseTerms(deps, forSale, body.discountCode);
  const { discount } = terms;

  // Keyed by code too: applying a code after a first click must give a new page with the discount.
  const key = `${user.id}:${forSale.code}:${discount?.id ?? ""}`;
  const open = openCheckouts.get(key);
  if (open && open.expiresAt > deps.now().getTime()) return { url: open.url };

  const texts = consentText(forSale, terms);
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
    discount: discount ? { id: discount.id, code: discount.code, couponId: discount.stripeCouponId } : null,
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
    case "subscription_updated": return handleSubscriptionUpdated(deps, event);
    case "refunded": return handleRefunded(deps, event);
    case "ignored": return "ignored";
  }
}

async function handlePurchase(deps: Deps, event: Extract<GatewayEvent, { kind: "purchase" }>): Promise<EventOutcome> {
  const product = await db.getProductByCode(deps.pool, event.productCode);
  if (!product) throw new Error(`Paid for unknown product ${event.productCode}`);
  const discount = event.discountId ? await db.getDiscount(deps.pool, event.discountId) : null;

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
      discount: discount ? { id: discount.id, code: discount.code } : null,
    });
    if (log.status === "duplicate") return { outcome: "duplicate" as const };

    // Paid twice for something they already have (or the account is gone): keep the record,
    // don't grant anything twice, and give the money back automatically after commit.
    if (alreadyOwned || !user) return { outcome: "refund_duplicate" as const, paymentId: log.id };

    if (isCreditPack(product.code)) {
      await db.lockCredits(conn, event.userId);
      await db.changeCredits(conn, { userId: event.userId, kind: "purchase", purchasedMilli: (product.credits ?? 0) * MILLI_PER_CREDIT, paymentLogId: log.id });
      return { outcome: "processed" as const };
    }
    await db.grantProduct(conn, event.userId, product.id);
    if (product.code === "desktop") await db.createLicenseIfMissing(conn, user.name, user.email);
    if (event.subscriptionId) {
      // First month is paid from now. (Renewals then move paid_until on from the processor's invoice.)
      await db.insertSubscription(conn, { userId: event.userId, productId: product.id, stripeSubscriptionId: event.subscriptionId, paidUntil: addMonths(deps.now(), 1) });
      await db.setAllowance(conn, event.userId, product.credits ?? 0, log.id);
    }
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
  return db.withTransaction(deps.pool, async (conn) => {
    const log = await db.insertPaymentLog(conn, {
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
    if (log.status === "duplicate") return "duplicate";
    // Paid for another month: extend it, and give access back if a lapsed pause was just resumed.
    const sub = await db.getSubscriptionByStripeId(conn, event.subscriptionId, { lock: true });
    if (sub) await db.updateSubscription(conn, sub.id, { paidUntil: new Date(event.paidUntil) });
    if (purchase.userId) {
      await db.grantProduct(conn, purchase.userId, purchase.productId);
      // A new month's allowance: last month's leftover doesn't roll over.
      await db.setAllowance(conn, purchase.userId, purchase.productCredits ?? 0, log.id);
    }
    return "processed";
  });
}

/**
 * A subscription has ended (cancelled when its paid month ran out, payments finally failed, or ended by
 * a refund). Only subscriptions we granted have a row — an accidental duplicate (refunded and ended)
 * has none, so ending it can't cut off the one the customer pays for.
 */
async function handleSubscriptionEnded(deps: Deps, event: Extract<GatewayEvent, { kind: "subscription_ended" }>): Promise<EventOutcome> {
  return db.withTransaction(deps.pool, async (conn) => {
    const sub = await db.getSubscriptionByStripeId(conn, event.subscriptionId, { lock: true });
    if (!sub) return "unmatched";
    await db.updateSubscription(conn, sub.id, { status: "ended" });
    if (sub.userId) {
      await db.revokeProduct(conn, sub.userId, sub.productId);
      await db.setAllowance(conn, sub.userId, 0);
    }
    return "processed";
  });
}

/** State changed at the processor — including outside our pages (e.g. cancelled in Stripe's portal). */
async function handleSubscriptionUpdated(deps: Deps, event: Extract<GatewayEvent, { kind: "subscription_updated" }>): Promise<EventOutcome> {
  return db.withTransaction(deps.pool, async (conn) => {
    const sub = await db.getSubscriptionByStripeId(conn, event.subscriptionId, { lock: true });
    if (!sub) return "unmatched";
    if (sub.status === "ended" || sub.status === event.status) return "processed";
    await db.updateSubscription(conn, sub.id, {
      status: event.status,
      pausedAt: event.status === "paused" ? (sub.pausedAt ?? deps.now()) : null,
    });
    return "processed";
  });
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
  /** credits: a pack refund's credits to take back; worked out from the amount when not given (a dashboard refund). */
  args: { payment: db.PaymentLog; refundId: string; amountCents: number; keepAccess: boolean; credits?: number },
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

  if (isCreditPack(payment.productCode)) {
    if (!payment.userId) return true;
    const pack = payment.productCredits ?? 0;
    const left = pack - (await db.refundedCreditsFor(conn, payment.id));
    const credits = Math.min(left, args.credits ?? Math.floor((args.amountCents * pack) / payment.amountCents));
    await db.lockCredits(conn, payment.userId);
    await db.changeCredits(conn, { userId: payment.userId, kind: "refund", purchasedMilli: -credits * MILLI_PER_CREDIT, paymentLogId: payment.id });
    return true;
  }
  if (!args.keepAccess && payment.userId) {
    await db.revokeProduct(conn, payment.userId, payment.productId);
    if (payment.productCode === "desktop") await db.revokeLicenses(conn, payment.email);
    if (payment.stripeSubscriptionId) await db.setAllowance(conn, payment.userId, 0);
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
  if (!payment.stripeSubscriptionId) return;
  await deps.gateway.cancelSubscriptionNow(payment.stripeSubscriptionId);
  // Record it as ended now rather than waiting for the processor's webhook, so Billing is right at once.
  const sub = await db.getSubscriptionByStripeId(deps.pool, payment.stripeSubscriptionId);
  if (sub) await db.updateSubscription(deps.pool, sub.id, { status: "ended" });
}

/**
 * Refund whatever is left of a payment, in full; for a credit pack, whatever is left of its unused credits.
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
    const refundedCents = await db.refundedCentsFor(conn, payment.id);
    // A credit pack gives back only its unused credits, worked out under the credit row lock so a game
    // spending at the same moment can't spend credits being refunded.
    const pack = isCreditPack(payment.productCode) && payment.userId
      ? creditPackRefund({
          paidCents: payment.amountCents, alreadyRefundedCents: refundedCents,
          credits: payment.productCredits ?? 0, alreadyRefundedCredits: await db.refundedCreditsFor(conn, payment.id),
        }, (await db.lockCredits(conn, payment.userId)).purchasedMilli / MILLI_PER_CREDIT)
      : null;
    if (pack && pack.cents === 0) throw new HttpError(409, "credits_used", "The credits from this purchase have all been used.");
    const amount = pack ? pack.cents : payment.amountCents - refundedCents;
    if (amount > 0) {
      const { refundId } = await deps.gateway.refund({
        paymentRef: payment.stripePaymentRef, amountCents: amount, idempotencyKey: opts.idempotencyKey, keepAccess: opts.keepAccess,
      });
      await recordRefund(conn, { payment, refundId, amountCents: amount, keepAccess: opts.keepAccess, ...(pack ? { credits: pack.credits } : {}) });
    }
    return payment;
  });
  await afterRefund(deps, payment);
}
