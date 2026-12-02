// HTTP routes. Thin on purpose: each route checks who's asking, then calls purchases.ts /
// refunds.ts, which call rules.ts. Built by createApp() so tests can plug in a fake gateway, a fake
// "who is logged in", and a fixed clock.
import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import * as db from "./db.ts";
import { FakeGateway } from "./fakeGateway.ts";
import { HttpError } from "./httpError.ts";
import { requirePermission, requireUser, type Identify, type Identity } from "./identity.ts";
import { createDiscount, deactivateDiscount } from "./discounts.ts";
import { cancelPriceChange, schedulePriceChange } from "./pricing.ts";
import { handleGatewayEvent, purchaseTerms, startCheckout, type Deps } from "./purchases.ts";
import { decideRefund, requestRefund } from "./refunds.ts";
import { changeRole } from "./roles.ts";
import {
  allowedSubscriptionActions, consentText, discountedCents, priceInWords, purchaseDisclosure, REFUND_REASONS, refundableCents,
  refundWindowEnds, requiredConsents, subscriptionActionText, subscriptionGivesAccess,
  type Discount, type ProductForSale, type PurchaseTerms,
} from "./rules.ts";
import { changeSubscription } from "./subscriptions.ts";

const PERMISSIONS = {
  viewRefunds: "payments.refunds.view",
  decideRefunds: "payments.refunds.decide",
  viewLogs: "payments.logs.view",
  manageRoles: "roles.manage",
  manageProducts: "products.manage",
  manageDiscounts: "discounts.manage",
} as const;

/** A product as the Purchase page shows it: price, disclosure and the exact consent sentences. */
function offer(p: ProductForSale, terms: PurchaseTerms) {
  const texts = consentText(p, terms);
  return {
    code: p.code,
    name: p.name,
    priceCents: p.priceCents,
    currency: p.currency,
    billingInterval: p.billingInterval,
    credits: p.credits,
    scheduledChange: terms.scheduled
      ? { priceCents: terms.scheduled.priceCents, effectiveAt: terms.scheduled.effectiveAt.toISOString() }
      : null,
    disclosure: purchaseDisclosure(p, terms),
    consents: requiredConsents(p).map(key => ({ key, text: texts[key] })),
  };
}

/** A promo code as the admin panel lists it. */
function discountView(d: Discount & { uses: number; createdAt: Date }, products: ProductForSale[]) {
  return {
    id: d.id,
    code: d.code,
    kind: d.kind,
    value: d.value,
    currency: d.currency,
    productCode: products.find(p => p.id === d.productId)?.code ?? null,
    duration: d.duration,
    durationMonths: d.durationMonths,
    expiresAt: d.expiresAt?.toISOString() ?? null,
    maxUses: d.maxUses,
    uses: d.uses,
    active: d.active,
    createdAt: d.createdAt.toISOString(),
  };
}

export function createApp(deps: Deps & { identify: Identify; allowedOrigins: string[] }): Express {
  const app = express();
  const signedIn = requireUser(deps.identify);
  const user = (res: Response) => res.locals.user as Identity;

  // ── Webhooks (from the processor, not a browser) ───────────────────────────────────────────
  // Needs the exact raw bytes: the signature is computed over them, so this route is registered
  // BEFORE the JSON parser below would turn the body into an object.
  app.post("/webhooks/stripe", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
    let event;
    try {
      event = deps.gateway.parseWebhook(req.body as Buffer, req.header("stripe-signature") ?? undefined);
    } catch {
      // Unsigned / forged / tampered: refuse, change nothing.
      res.status(400).json({ error: "Invalid signature" });
      return;
    }
    try {
      const outcome = await handleGatewayEvent(deps, event);
      res.json({ received: true, outcome });
    } catch (error) {
      // A 500 makes the processor retry later; duplicates are harmless (stripe_event_id is unique).
      console.error("payments webhook failed:", error);
      res.status(500).json({ error: "Webhook handling failed" });
    }
  });

  app.use(express.json({ limit: "20kb" }));

  // The web site (a different origin) shows Billing and the staff pages by calling these endpoints
  // with the login cookie. Credentialed CORS for our own origins only; anyone else gets no CORS.
  app.use("/api", cors({ origin: deps.allowedOrigins, credentials: true }));

  // CSRF guard: a state-changing request from a browser must come from our own pages (this site or
  // the web site). The login cookie is SameSite=Lax (other websites can't send it at all); this also
  // covers sibling subdomains.
  app.use((req, _res, next) => {
    const origin = req.header("Origin");
    if (req.method !== "GET" && origin && !deps.allowedOrigins.includes(origin)) {
      next(new HttpError(403, "bad_origin", "Request blocked."));
      return;
    }
    next();
  });

  // ── Public ─────────────────────────────────────────────────────────────────────────────────

  /** Everything the Purchase page shows: price, disclosure, and the exact consent sentences. */
  app.get("/api/products", async (_req, res) => {
    const products = await db.listProductsForSale(deps.pool);
    res.json({
      products: await Promise.all(products.map(async p => offer(p, await purchaseTerms(deps, p, null)))),
      refundReasons: REFUND_REASONS,
    });
  });

  // ── Signed-in customer ─────────────────────────────────────────────────────────────────────

  /** Who am I + what may I see. Pages use `permissions` only to hide things; routes re-check. */
  app.get("/api/me", signedIn, (_req, res) => {
    const me = user(res);
    res.json({ id: me.id, email: me.email, firstName: me.firstName, products: me.products, permissions: me.permissions });
  });

  /**
   * "Apply" on the Purchase page: body { productCode, code }. 400 with the reason if the code can't be
   * used; otherwise the product's wording redone with the discount. Signed-in only, so codes can't be
   * guessed anonymously. Checkout checks the code again — this answer is display only.
   */
  app.post("/api/discounts/preview", signedIn, async (req, res) => {
    const body = req.body ?? {};
    const product = typeof body.productCode === "string" ? await db.getProductByCode(deps.pool, body.productCode) : null;
    if (!product || !product.active || product.priceCents === null) throw new HttpError(404, "unknown_product", "That product doesn't exist.");
    if (typeof body.code !== "string" || !body.code.trim()) throw new HttpError(400, "unknown_code", "Enter a code.");
    const terms = await purchaseTerms(deps, product, body.code);
    const discount = terms.discount!; // a non-empty code: purchaseTerms returns it or throws
    res.json({
      product: offer(product, terms),
      discount: {
        code: discount.code,
        priceInWords: priceInWords(product, discount),
        todayCents: discountedCents(product.priceCents, discount),
      },
    });
  });

  app.post("/api/checkout", signedIn, async (req, res) => {
    res.json(await startCheckout(deps, user(res), req.body ?? {}));
  });

  /** Billing page: my payments, what's refundable, refund request status, manage-subscription. */
  app.get("/api/billing", signedIn, async (_req, res) => {
    const me = user(res);
    const [payments, requests, subscription, credits] = await Promise.all([
      db.listPaymentsForUser(deps.pool, me.id),
      db.listRefundRequestsForUser(deps.pool, me.id),
      subscriptionView(me.id),
      db.getCreditBalance(deps.pool, me.id),
    ]);
    const refundedBy = new Map<string, number>();
    for (const p of payments) {
      if (p.refundOfId) refundedBy.set(p.refundOfId, (refundedBy.get(p.refundOfId) ?? 0) + p.amountCents);
    }
    res.json({
      // The processor's card-update page applies to any subscription that hasn't ended.
      canManageSubscription: subscription !== null && subscription.status !== "ended",
      subscription,
      credits,
      payments: payments.map(p => {
        const request = requests.find(r => r.paymentLogId === p.id) ?? null;
        const refundable = p.event === "refund" ? 0 : refundableCents(p.amountCents, refundedBy.get(p.id) ?? 0);
        return {
          id: p.id,
          productName: p.productName,
          event: p.event,
          amountCents: p.amountCents,
          taxCents: p.taxCents,
          currency: p.currency,
          createdAt: p.createdAt.toISOString(),
          refundableCents: refundable,
          refundWindowEndsAt: p.event === "refund" ? null : refundWindowEnds(p.createdAt).toISOString(),
          canRequestRefund: refundable > 0 && request?.status !== "pending",
          refundRequest: request && { status: request.status, decisionNote: request.decisionNote, createdAt: request.createdAt.toISOString() },
        };
      }),
    });
  });

  /**
   * The customer's subscription as Billing shows it: status, paid-until date, and the buttons they may
   * press — each with the exact wording of what it will do (shown before they confirm).
   */
  async function subscriptionView(userId: string) {
    const sub = await db.getLatestSubscription(deps.pool, userId);
    const product = sub && (await db.getProductById(deps.pool, sub.productId));
    if (!sub || !product) return null;
    const now = deps.now();
    return {
      productName: product.name,
      status: sub.status,
      paidUntil: sub.paidUntil.toISOString(),
      pausedAt: sub.pausedAt?.toISOString() ?? null,
      hasAccess: subscriptionGivesAccess(sub.status, sub.paidUntil, now),
      actions: allowedSubscriptionActions(sub.status, sub.paidUntil, now)
        .map(action => ({ action, confirmText: subscriptionActionText(action, product, sub.paidUntil, now) })),
    };
  }

  /** Pause / resume / cancel / keep (undo cancel). Body { action }. Returns the subscription after. */
  app.post("/api/billing/subscription", signedIn, async (req, res) => {
    await changeSubscription(deps, user(res), (req.body ?? {}).action);
    // Fake processor only: deliver the webhooks this caused (e.g. the charge when resuming), as Stripe would.
    if (deps.gateway instanceof FakeGateway) await deps.gateway.deliverPending();
    res.json({ subscription: await subscriptionView(user(res).id) });
  });

  /** Opens the processor's page where the customer updates their card. Returns to web Billing. */
  app.post("/api/billing/manage", signedIn, async (_req, res) => {
    const sub = await db.getLatestSubscription(deps.pool, user(res).id, { live: true });
    if (!sub) throw new HttpError(404, "no_subscription", "You don't have a subscription.");
    res.json(await deps.gateway.createManageSubscriptionPage({ subscriptionId: sub.stripeSubscriptionId, returnUrl: `${deps.config.webUrl}/profile/billing` }));
  });

  app.post("/api/refunds", signedIn, async (req, res) => {
    res.status(201).json(await requestRefund(deps, user(res), req.body ?? {}));
  });

  // ── Staff (permission-guarded) ─────────────────────────────────────────────────────────────

  app.get("/api/admin/refunds", signedIn, requirePermission(PERMISSIONS.viewRefunds), async (_req, res) => {
    const requests = await db.listRefundRequestsForReview(deps.pool);
    res.json({
      requests: requests.map(r => ({
        id: r.id,
        status: r.status,
        reason: r.reason,
        details: r.details,
        decisionNote: r.decisionNote,
        createdAt: r.createdAt.toISOString(),
        payment: {
          id: r.payment.id,
          email: r.payment.email,
          productName: r.payment.productName,
          event: r.payment.event,
          amountCents: r.payment.amountCents,
          currency: r.payment.currency,
          createdAt: r.payment.createdAt.toISOString(),
        },
      })),
    });
  });

  app.post("/api/admin/refunds/:id/decision", signedIn, requirePermission(PERMISSIONS.decideRefunds), async (req, res) => {
    await decideRefund(deps, user(res), String(req.params.id), req.body ?? {});
    res.json({ ok: true });
  });

  app.get("/api/admin/payments", signedIn, requirePermission(PERMISSIONS.viewLogs), async (_req, res) => {
    const payments = await db.listAllPayments(deps.pool);
    res.json({
      payments: payments.map(p => ({
        id: p.id,
        email: p.email,
        productName: p.productName,
        event: p.event,
        amountCents: p.amountCents,
        taxCents: p.taxCents,
        currency: p.currency,
        discountCode: p.discountCode,
        createdAt: p.createdAt.toISOString(),
      })),
    });
  });

  // ── Prices (products.manage): booked for a date, never changed on the spot ─────────────────

  /** Every product with its price, the booked change (if any), and recent change history. */
  app.get("/api/admin/products", signedIn, requirePermission(PERMISSIONS.manageProducts), async (_req, res) => {
    const [products, changes] = await Promise.all([db.listProducts(deps.pool), db.listPriceChanges(deps.pool)]);
    const view = (c: db.PriceChange) => ({
      id: c.id,
      productCode: products.find(p => p.id === c.productId)?.code ?? "",
      oldPriceCents: c.oldPriceCents,
      priceCents: c.priceCents,
      effectiveAt: c.effectiveAt.toISOString(),
      createdAt: c.createdAt.toISOString(),
      status: c.appliedAt ? "applied" : c.cancelledAt ? "cancelled" : "scheduled",
      noticesTotal: c.noticesTotal,
      noticesSent: c.noticesSent,
    });
    res.json({
      products: products.map(p => ({
        code: p.code,
        name: p.name,
        priceCents: p.priceCents,
        currency: p.currency,
        billingInterval: p.billingInterval,
        active: p.active,
      })),
      changes: changes.map(view),
    });
  });

  /** Book a change: body { priceCents, effectiveAt (ISO) }. */
  app.post("/api/admin/products/:code/price-changes", signedIn, requirePermission(PERMISSIONS.manageProducts), async (req, res) => {
    res.status(201).json({ id: await schedulePriceChange(deps, user(res), String(req.params.code), req.body ?? {}) });
  });

  app.post("/api/admin/price-changes/:id/cancel", signedIn, requirePermission(PERMISSIONS.manageProducts), async (req, res) => {
    await cancelPriceChange(deps, String(req.params.id));
    res.json({ ok: true });
  });

  // ── Promo codes (discounts.manage) ─────────────────────────────────────────────────────────

  app.get("/api/admin/discounts", signedIn, requirePermission(PERMISSIONS.manageDiscounts), async (_req, res) => {
    const [discounts, products] = await Promise.all([db.listDiscounts(deps.pool), db.listProducts(deps.pool)]);
    res.json({ discounts: discounts.map(d => discountView(d, products)) });
  });

  /** Body: { code, kind, value, productCode?, duration?, durationMonths?, expiresAt?, maxUses? }. */
  app.post("/api/admin/discounts", signedIn, requirePermission(PERMISSIONS.manageDiscounts), async (req, res) => {
    res.status(201).json({ id: await createDiscount(deps, user(res), req.body ?? {}) });
  });

  app.post("/api/admin/discounts/:id/deactivate", signedIn, requirePermission(PERMISSIONS.manageDiscounts), async (req, res) => {
    await deactivateDiscount(deps, String(req.params.id));
    res.json({ ok: true });
  });

  // ── Role management (roles.manage) ─────────────────────────────────────────────────────────

  /** Every role and what it allows. */
  app.get("/api/admin/roles", signedIn, requirePermission(PERMISSIONS.manageRoles), async (_req, res) => {
    res.json({ roles: (await db.listRoles(deps.pool)).map(({ code, name, permissions }) => ({ code, name, permissions })) });
  });

  /** Find accounts by email (at least 2 characters, at most 20 results). */
  app.get("/api/admin/accounts", signedIn, requirePermission(PERMISSIONS.manageRoles), async (req, res) => {
    const email = typeof req.query.email === "string" ? req.query.email.trim() : "";
    if (email.length < 2) throw new HttpError(400, "query_too_short", "Type at least 2 characters of an email.");
    res.json({ accounts: await db.searchAccounts(deps.pool, email) });
  });

  /** Grant or revoke one role: body { action: "grant" | "revoke", roleCode }. Returns the account's roles after. */
  app.post("/api/admin/accounts/:id/roles", signedIn, requirePermission(PERMISSIONS.manageRoles), async (req, res) => {
    res.json({ account: await changeRole(deps, user(res), String(req.params.id), req.body ?? {}) });
  });

  // ── Fake processor pages' API (only exists when running with FakeGateway) ──────────────────
  const fake = deps.gateway instanceof FakeGateway ? deps.gateway : null;
  if (fake) {
    // The fake's "webhooks" go straight to the real handler, on the same clock as everything else.
    fake.onEvent = event => handleGatewayEvent(deps, event);
    fake.now = deps.now;
    app.get("/api/fake/checkout/:session", signedIn, (req, res) => {
      const session = fake.sessions.get(String(req.params.session));
      // Fake sessions live in memory: a server restart (or tsx watch reload) forgets them.
      if (!session || session.userId !== user(res).id) {
        throw new HttpError(404, "checkout_expired", "This test checkout no longer exists (the payments server restarted). Start again from Purchase.");
      }
      res.json({ product: session.product, successUrl: session.successUrl, cancelUrl: session.cancelUrl });
    });
    app.post("/api/fake/checkout/:session/pay", signedIn, async (req, res) => {
      const session = fake.sessions.get(String(req.params.session));
      if (!session || session.userId !== user(res).id) {
        throw new HttpError(404, "checkout_expired", "This test checkout no longer exists (the payments server restarted). Start again from Purchase.");
      }
      await handleGatewayEvent(deps, fake.completeCheckout(String(req.params.session)));
      res.json({ redirect: session.successUrl });
    });
    /** Fake "cancel subscription": ends it immediately, standing in for "end of the paid period". */
    app.post("/api/fake/subscriptions/:id/end", signedIn, async (req, res) => {
      const purchase = await db.getSubscriptionPurchase(deps.pool, String(req.params.id));
      if (purchase?.userId !== user(res).id) throw new HttpError(404, "not_found", "Unknown subscription");
      await handleGatewayEvent(deps, { kind: "subscription_ended", eventId: `fake_evt_end_${req.params.id}`, subscriptionId: String(req.params.id) });
      res.json({ ok: true });
    });
  }

  // ── Errors ─────────────────────────────────────────────────────────────────────────────────
  app.use("/api", (_req, _res, next) => next(new HttpError(404, "not_found", "No such endpoint")));
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ code: error.code, error: error.message });
      return;
    }
    console.error("payments error:", error);
    res.status(500).json({ code: "server_error", error: "Something went wrong. Please try again." });
  });

  return app;
}
