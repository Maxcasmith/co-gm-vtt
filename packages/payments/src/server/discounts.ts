// Promo codes: created and deactivated by a superadmin (web /profile/staff/discounts), typed by buyers
// on the Purchase page. What makes a code valid, and usable, is in rules.ts "Discounts"; applying one
// at checkout is purchases.ts purchaseTerms().
import * as db from "./db.ts";
import { HttpError, assertRule } from "./httpError.ts";
import type { Identity } from "./identity.ts";
import type { Deps } from "./purchases.ts";
import { checkDiscountDraft } from "./rules.ts";

export async function createDiscount(deps: Deps, actor: Identity, body: Record<string, unknown>): Promise<string> {
  const parsed = checkDiscountDraft(body, await db.listProducts(deps.pool), deps.now());
  assertRule(parsed);
  const draft = parsed.value;
  const taken = () => new HttpError(409, "code_taken", `The code ${draft.code} is already in use.`);
  // Checked before making the processor coupon, so a typo'd duplicate doesn't leave a stray coupon behind.
  if (await db.codeTaken(deps.pool, draft.code)) throw taken();

  const { couponId } = await deps.gateway.createCoupon(draft);
  const result = await db.insertDiscount(deps.pool, { ...draft, stripeCouponId: couponId, createdBy: actor.id });
  if (result.status === "duplicate") {
    // Someone saved the same code a moment ago: retire the coupon we just made.
    await deps.gateway.deactivateCoupon(couponId);
    throw taken();
  }
  return result.id;
}

/** Stops new uses. Subscriptions already discounted keep their discount for its duration. */
export async function deactivateDiscount(deps: Deps, id: string): Promise<void> {
  const discount = await db.getDiscount(deps.pool, id);
  if (!discount) throw new HttpError(404, "not_found", "That code doesn't exist.");
  if (!discount.active) return;
  await deps.gateway.deactivateCoupon(discount.stripeCouponId);
  await db.deactivateDiscount(deps.pool, id);
}
