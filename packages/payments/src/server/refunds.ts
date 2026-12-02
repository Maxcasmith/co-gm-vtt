// Refund requests: a customer asks (requestRefund), a person with permission decides (decideRefund).
// Nothing is refunded automatically here — every request is a manual review.
import * as db from "./db.ts";
import type { Identity } from "./identity.ts";
import { HttpError, assertRule } from "./httpError.ts";
import { refundInFull, type Deps } from "./purchases.ts";
import { checkDecision, checkRefundRequest, creditPackRefund, type RefundReason } from "./rules.ts";
import { isCreditPack } from "shared";

export async function requestRefund(
  deps: Deps,
  user: Identity,
  body: { paymentLogId?: unknown; reason?: unknown; details?: unknown },
): Promise<{ id: string }> {
  if (typeof body.paymentLogId !== "string") throw new HttpError(400, "invalid_payment", "Choose a payment.");
  const paymentLogId = body.paymentLogId;

  return db.withTransaction(deps.pool, async (conn) => {
    // Lock the payment so two requests sent at the same moment are checked one after the other
    // (otherwise both could see "no open request" and both get in).
    const payment = await db.getPayment(conn, paymentLogId, { lock: true });
    if (!payment) throw new HttpError(404, "not_found", "We couldn't find that payment on your account.");

    const alreadyRefundedCents = await db.refundedCentsFor(conn, payment.id);
    // A credit pack can only be refunded while some of its credits are unused (checked again on approval).
    const pack = isCreditPack(payment.productCode) && payment.userId === user.id
      ? creditPackRefund({
          paidCents: payment.amountCents, alreadyRefundedCents,
          credits: payment.productCredits ?? 0, alreadyRefundedCredits: await db.refundedCreditsFor(conn, payment.id),
        }, (await db.getCreditBalance(conn, user.id)).purchased)
      : null;
    assertRule(checkRefundRequest({
      payment,
      requesterId: user.id,
      reason: body.reason,
      details: body.details,
      now: deps.now(),
      alreadyRefundedCents,
      hasOpenRequest: await db.hasOpenRefundRequest(conn, payment.id),
      ...(pack ? { refundableCredits: pack.credits } : {}),
    }));

    const id = await db.insertRefundRequest(conn, {
      userId: user.id,
      paymentLogId: payment.id,
      reason: body.reason as RefundReason,
      details: body.details as string,
    });
    return { id };
  });
}

/**
 * Approve = refund the payment in full and remove what it paid for (see recordRefund).
 * Deny    = record why; the customer sees the note on their Billing page.
 * If the processor refuses the refund, the request stays pending and nothing changes.
 */
export async function decideRefund(
  deps: Deps,
  reviewer: Identity,
  requestId: string,
  body: { decision?: unknown; note?: unknown },
): Promise<void> {
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : null;

  // Peek first (no lock) to fail fast on bad input and find the payment.
  const peek = await db.getRefundRequest(deps.pool, requestId);
  if (!peek) throw new HttpError(404, "not_found", "Refund request not found.");
  assertRule(checkDecision(peek, body.decision, body.note));

  if (body.decision === "deny") {
    await db.withTransaction(deps.pool, async (conn) => {
      // request! is safe: it existed a moment ago and requests are never deleted (FK RESTRICT chain).
      const request = await db.getRefundRequest(conn, requestId, { lock: true });
      assertRule(checkDecision(request!, body.decision, body.note)); // re-check under the lock
      await db.recordRefundDecision(conn, requestId, { status: "denied", decidedBy: reviewer.id, note });
    });
    return;
  }

  // The request id is the idempotency key: approving the same request twice can only pay out once.
  await refundInFull(deps, peek.paymentLogId, { keepAccess: false, idempotencyKey: `refund-request:${requestId}` },
    async (conn) => {
      const request = await db.getRefundRequest(conn, requestId, { lock: true }); // non-null: see deny branch
      // Re-check under the lock (someone else may have decided meanwhile), BEFORE any money moves.
      // If the processor then refuses the refund, this whole transaction — decision included — rolls back.
      assertRule(checkDecision(request!, body.decision, body.note));
      await db.recordRefundDecision(conn, requestId, { status: "approved", decidedBy: reviewer.id, note });
    });
}
