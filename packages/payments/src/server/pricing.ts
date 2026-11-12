// Price changes: booked for a date by a superadmin (web /profile/staff/products), never applied on the
// spot. The rules (30 days' notice for a subscription rise, one pending change per product…) are in
// rules.ts "Price changes"; this file applies them.
//
//   schedulePriceChange()   book it, and write a notice row for every live subscriber
//   cancelPriceChange()     call it off before its date
//   applyDuePriceChanges()  hourly (index.ts): on the date, move every subscriber, then the product
//   sendPriceChangeNotices() the email hook — no email provider yet, so it only reports what's waiting
import * as db from "./db.ts";
import { HttpError, assertRule } from "./httpError.ts";
import type { Identity } from "./identity.ts";
import type { Deps } from "./purchases.ts";
import { isAfter } from "shared";
import { checkPriceChange } from "./rules.ts";

export async function schedulePriceChange(
  deps: Deps,
  actor: Identity,
  productCode: string,
  body: { priceCents?: unknown; effectiveAt?: unknown },
): Promise<string> {
  const found = await db.getProductByCode(deps.pool, productCode);
  if (!found) throw new HttpError(404, "unknown_product", "That product doesn't exist.");
  const id = await db.withTransaction(deps.pool, async (conn) => {
    // The product row lock makes "is one already booked?" and the insert one step: two admins
    // booking at once can't both get in.
    const product = (await db.lockProduct(conn, found.id))!; // found above; products are never deleted
    const pending = await db.getPendingPriceChange(conn, product.id);
    const parsed = checkPriceChange(product, body.priceCents, body.effectiveAt, deps.now(), pending !== null);
    assertRule(parsed);
    const changeId = await db.insertPriceChange(conn, {
      productId: product.id,
      oldPriceCents: product.priceCents ?? 0,
      priceCents: parsed.value.priceCents,
      effectiveAt: parsed.value.effectiveAt,
      createdBy: actor.id,
    });
    // Everyone whose renewal price this changes must be told. (One-time products re-charge nobody.)
    if (product.billingInterval) {
      const subscribers = await db.listLiveSubscriptions(conn, product.id);
      await db.insertPriceChangeNotices(conn, changeId, subscribers.filter(s => s.email).map(s => ({ userId: s.userId, email: s.email! })));
    }
    return changeId;
  });
  await sendPriceChangeNotices(deps);
  return id;
}

/** Only before its date: once the date has come the hourly job may already be moving subscribers. */
export async function cancelPriceChange(deps: Deps, id: string): Promise<void> {
  await db.withTransaction(deps.pool, async (conn) => {
    const change = await db.getPriceChange(conn, id, { lock: true });
    if (!change) throw new HttpError(404, "not_found", "That price change doesn't exist.");
    if (change.appliedAt || change.cancelledAt || !isAfter(change.effectiveAt, deps.now())) {
      throw new HttpError(409, "change_closed", "This price change has already started or was cancelled.");
    }
    await db.markPriceChange(conn, id, "cancelled_at", deps.now());
    await db.deleteUnsentNotices(conn, id);
  });
}

/**
 * Apply every change whose date has come. Subscribers are moved FIRST (the processor call is safe
 * to repeat — it just sets the price), and the change is only marked applied once all of them moved,
 * so a processor error leaves it pending and the next hourly run tries again. Returns how many applied.
 */
export async function applyDuePriceChanges(deps: Deps): Promise<number> {
  let applied = 0;
  for (const change of await db.listDuePriceChanges(deps.pool, deps.now())) {
    const product = await db.getProductById(deps.pool, change.productId);
    if (!product) continue;
    if (product.billingInterval) {
      for (const sub of await db.listLiveSubscriptions(deps.pool, product.id)) {
        await deps.gateway.changeSubscriptionPrice(sub.stripeSubscriptionId, {
          priceCents: change.priceCents,
          currency: product.currency,
          billingInterval: product.billingInterval,
        });
      }
    }
    await db.withTransaction(deps.pool, async (conn) => {
      const fresh = await db.getPriceChange(conn, change.id, { lock: true });
      if (!fresh || fresh.appliedAt || fresh.cancelledAt) return;
      await db.lockProduct(conn, product.id);
      await db.setProductPrice(conn, product.id, change.priceCents);
      await db.markPriceChange(conn, change.id, "applied_at", deps.now());
      applied += 1;
    });
  }
  return applied;
}

/**
 * The email hook. No email provider is wired up yet, so nothing is sent and every notice stays
 * unsent (sent_at NULL) — the admin panel shows "0 of N told".
 * ponytail: when an email provider is chosen, send each unsent notice here and stamp sent_at.
 */
export async function sendPriceChangeNotices(deps: Pick<Deps, "pool">): Promise<void> {
  const waiting = await db.countUnsentNotices(deps.pool);
  if (waiting) console.warn(`payments: ${waiting} price-change notice(s) waiting — no email sender configured yet.`);
}
