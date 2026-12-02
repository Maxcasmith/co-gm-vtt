// Pause / resume / cancel / keep for Cloud subscriptions, and the hourly check that ends access once
// a paused or cancelled subscription's paid month runs out. The rules (who may do what, when resuming
// charges) are in rules.ts; this file applies them.
import * as db from "./db.ts";
import type { Identity } from "./identity.ts";
import { assertRule } from "./httpError.ts";
import type { Deps } from "./purchases.ts";
import { checkSubscriptionAction, resumeChargesNow, type SubscriptionAction } from "./rules.ts";

/**
 * Apply one action to the customer's subscription. The processor is called first, inside the
 * transaction that holds the subscription row: if it refuses, nothing here changes. The row lock
 * stops two clicks (or two tabs) acting on the same subscription at once.
 */
export async function changeSubscription(deps: Deps, user: Identity, action: unknown): Promise<void> {
  await db.withTransaction(deps.pool, async (conn) => {
    const sub = await db.getLatestSubscription(conn, user.id, { live: true, lock: true });
    const now = deps.now();
    assertRule(checkSubscriptionAction(sub, action, now));
    const live = sub!; // checkSubscriptionAction rejects a missing subscription
    const lapsed = resumeChargesNow(live.paidUntil, now); // the paid month has run out

    switch (action as SubscriptionAction) {
      case "pause":
        await deps.gateway.pauseSubscription(live.stripeSubscriptionId);
        await db.updateSubscription(conn, live.id, { status: "paused", pausedAt: now });
        break;

      case "resume":
        // Within the paid month: nothing charged now, renews as usual. After it: charged now (the
        // processor's charge arrives as a renewal webhook, which extends paid_until and restores access).
        await deps.gateway.resumeSubscription(live.stripeSubscriptionId, { chargeNow: lapsed });
        await db.updateSubscription(conn, live.id, { status: "active", pausedAt: null });
        break;

      case "cancel":
        if (lapsed) {
          // A pause whose paid month is already over: nothing left to run down — end it now.
          await deps.gateway.cancelSubscriptionNow(live.stripeSubscriptionId);
          await db.updateSubscription(conn, live.id, { status: "ended" });
          if (live.userId) {
            await db.revokeProduct(conn, live.userId, live.productId);
            await db.setAllowance(conn, live.userId, 0);
          }
        } else {
          await deps.gateway.cancelSubscriptionAtPeriodEnd(live.stripeSubscriptionId);
          await db.updateSubscription(conn, live.id, { status: "cancelling", pausedAt: null });
        }
        break;

      case "keep":
        await deps.gateway.keepSubscription(live.stripeSubscriptionId);
        await db.updateSubscription(conn, live.id, { status: "active" });
        break;
    }
  });
}

/**
 * Take access away from paused / cancelling subscriptions whose paid month has run out. A cancelled
 * one is then over (the processor also reports it ended; recording it twice is harmless). A paused one
 * stays paused, ready to resume. Runs hourly (index.ts) and is safe to run any time.
 */
export async function expireLapsedSubscriptions(deps: Pick<Deps, "pool" | "now">): Promise<number> {
  const lapsed = await db.listLapsedSubscriptions(deps.pool, deps.now());
  for (const sub of lapsed) {
    await db.withTransaction(deps.pool, async (conn) => {
      if (sub.userId) {
        await db.revokeProduct(conn, sub.userId, sub.productId);
        await db.setAllowance(conn, sub.userId, 0); // the month's allowance goes with the access
      }
      if (sub.status === "cancelling") await db.updateSubscription(conn, sub.id, { status: "ended" });
    });
  }
  return lapsed.length;
}
