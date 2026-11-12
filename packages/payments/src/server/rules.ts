// ─────────────────────────────────────────────────────────────────────────────────────────────
// THE RULES. Every legal / money rule the payments service enforces lives in this one file, as
// plain functions with no database or Stripe access, so each can be read and unit-tested alone
// (see rules.test.ts — one test per rule).
//
// Laws these rules are written against (we sell worldwide — see README "Legal coverage"):
//   • US state automatic-renewal laws (e.g. California ARL) + FTC rules: show the renewal price,
//     how often it renews and how to cancel BEFORE purchase; get affirmative consent (a box the
//     customer ticks themselves, never pre-ticked); online cancellation as easy as signing up.
//   • EU Consumer Rights Directive / UK CCR: 14-day right of withdrawal. For digital content
//     delivered immediately (the Desktop license) the customer must expressly consent to immediate
//     delivery and acknowledge losing that right.
//   • Australian Consumer Law / NZ CGA: a refund for a faulty product can't be time-limited.
//   • Prices shown tax-inclusive (EU/UK/AU require consumers see the full price).
// ─────────────────────────────────────────────────────────────────────────────────────────────
import { addDays, formatPriceWithTerm, isAfter } from "shared";

/** Refund requests are accepted for this many days after a payment (except product faults). */
export const REFUND_WINDOW_DAYS = 14;

/** Bump when the Terms of Service change; recorded with every purchase in Stripe metadata. */
export const TERMS_VERSION = "2026-11-12";

export const REFUND_REASONS = [
  "changed_mind",
  "accidental_purchase",
  "not_as_described",
  "product_fault",
  "other",
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

/** The one reason accepted outside the 14-day window (Australian Consumer Law). */
export const FAULT_REASON: RefundReason = "product_fault";

export const MIN_DETAILS_LENGTH = 10;
export const MAX_DETAILS_LENGTH = 2000;

/** Every check returns either ok, or a machine code + a message safe to show the customer. */
export type RuleResult = { ok: true } | { ok: false; code: string; message: string };
const OK: RuleResult = { ok: true };
const fail = (code: string, message: string): RuleResult => ({ ok: false, code, message });

export interface ProductForSale {
  id: string;
  code: "cloud" | "desktop";
  name: string;
  /** Tax-inclusive, integer cents. NULL in the DB = not priced yet = can't be sold. */
  priceCents: number | null;
  currency: string;
  /** 'month' = subscription, null = one-time purchase. */
  billingInterval: "month" | null;
  active: boolean;
}

// ── Buying ───────────────────────────────────────────────────────────────────────────────────

/**
 * Can this customer start a checkout for this product?
 *  - the product must exist, be for sale, and have a real price (never sell at $0 by accident)
 *  - the customer must not already own it (no double charge for the same thing)
 */
export function checkCanPurchase(product: ProductForSale | null, ownedProductCodes: string[]): RuleResult {
  if (!product) return fail("unknown_product", "That product doesn't exist.");
  if (!product.active) return fail("not_for_sale", "That product is no longer for sale.");
  if (product.priceCents === null || !Number.isInteger(product.priceCents) || product.priceCents <= 0) {
    return fail("not_priced", "That product isn't available to buy yet.");
  }
  if (ownedProductCodes.includes(product.code)) {
    return fail("already_owned", `You already have ${product.name}.`);
  }
  return OK;
}

/** What the customer ticked on the Purchase page. Each must be ticked by the customer themselves. */
export interface Consents {
  acceptedTerms: boolean;
  /** Subscriptions only: "I understand this renews every month until I cancel." */
  acknowledgedRenewal: boolean;
  /** One-time digital products only: consent to immediate delivery + loss of withdrawal right. */
  waivedWithdrawal: boolean;
}

/** Which consents a product needs. Used by the checker below and by the Purchase page. */
export function requiredConsents(product: Pick<ProductForSale, "billingInterval">): (keyof Consents)[] {
  return product.billingInterval
    ? ["acceptedTerms", "acknowledgedRenewal"]
    : ["acceptedTerms", "waivedWithdrawal"];
}

/**
 * Were all required consents given? Only the literal value `true` counts — a missing field,
 * "true" as a string, or 1 is not consent.
 */
export function checkConsents(product: Pick<ProductForSale, "billingInterval">, consents: Partial<Record<keyof Consents, unknown>>): RuleResult {
  for (const key of requiredConsents(product)) {
    if (consents[key] !== true) return fail("consent_required", CONSENT_MISSING[key]);
  }
  return OK;
}

const CONSENT_MISSING: Record<keyof Consents, string> = {
  acceptedTerms: "Please accept the Terms of Service.",
  acknowledgedRenewal: "Please confirm you understand the subscription renews until you cancel.",
  waivedWithdrawal: "Please confirm you want immediate access to the download.",
};

/**
 * The exact sentences shown next to each consent box, and recorded with the purchase. Kept here
 * (not in the UI) so the wording the customer agreed to and the wording we test are the same text.
 */
export function consentText(product: Pick<ProductForSale, "name" | "priceCents" | "currency" | "billingInterval">): Record<keyof Consents, string> {
  const price = formatPriceWithTerm({ priceCents: product.priceCents ?? 0, currency: product.currency, billingInterval: product.billingInterval });
  return {
    acceptedTerms: `I agree to the Terms of Service (version ${TERMS_VERSION}).`,
    acknowledgedRenewal:
      `I understand ${product.name} costs ${price} (tax included), is charged automatically every ` +
      `${product.billingInterval} until I cancel, and that I can cancel online at any time from the Billing page.`,
    waivedWithdrawal:
      `I want access to ${product.name} immediately. I understand that once it is delivered I lose my ` +
      `14-day right of withdrawal under EU/UK law. Refund requests are still reviewed for ` +
      `${REFUND_WINDOW_DAYS} days, and for faults at any time.`,
  };
}

/**
 * The disclosure shown above the checkout button (auto-renewal laws require price, frequency and
 * how to cancel to be clear BEFORE the customer pays).
 */
export function purchaseDisclosure(product: Pick<ProductForSale, "name" | "priceCents" | "currency" | "billingInterval">): string[] {
  const price = formatPriceWithTerm({ priceCents: product.priceCents ?? 0, currency: product.currency, billingInterval: product.billingInterval });
  const lines = [`${product.name}: ${price}. Tax is included in this price.`];
  if (product.billingInterval) {
    lines.push(
      `This is a subscription. You will be charged ${price} today and then automatically every ` +
        `${product.billingInterval} until you cancel.`,
      `Cancel any time online from the Billing page. Cancelling stops future charges; you keep access ` +
        `until the end of the period you've paid for.`,
    );
  } else {
    lines.push("This is a one-time payment. You will not be charged again.");
  }
  lines.push(
    `You can request a refund within ${REFUND_WINDOW_DAYS} days of paying. If the product is faulty you ` +
      `can request one at any time. Every request is reviewed by a person.`,
  );
  return lines;
}

// ── Refunds ──────────────────────────────────────────────────────────────────────────────────

/** Last moment a refund can be requested for a payment made at `paidAt` (faults excepted). */
export function refundWindowEnds(paidAt: Date): Date {
  return addDays(paidAt, REFUND_WINDOW_DAYS);
}

/** How much of a payment hasn't been refunded yet. Never negative. */
export function refundableCents(paidCents: number, alreadyRefundedCents: number): number {
  return Math.max(0, paidCents - alreadyRefundedCents);
}

export interface RefundRequestInput {
  /** The payment being disputed, as stored in payment_logs. */
  payment: { userId: string | null; event: "purchase" | "renewal" | "refund"; amountCents: number; createdAt: Date };
  requesterId: string;
  reason: unknown;
  details: unknown;
  now: Date;
  /** Sum of refunds already made against this payment. */
  alreadyRefundedCents: number;
  /** Is there already a pending request for this payment? */
  hasOpenRequest: boolean;
}

/**
 * May this customer file this refund request?
 *  - only for your own payment (and only a payment, not a refund row)
 *  - a reason from the fixed list, plus a few words of explanation (not unlimited text)
 *  - one open request per payment
 *  - not for money already refunded
 *  - within 14 days of the payment, unless the reason is a product fault (Australian Consumer Law)
 */
export function checkRefundRequest(input: RefundRequestInput): RuleResult {
  const { payment } = input;
  if (payment.userId !== input.requesterId) return fail("not_found", "We couldn't find that payment on your account.");
  if (payment.event === "refund") return fail("not_a_payment", "That entry is a refund, not a payment.");

  if (typeof input.reason !== "string" || !(REFUND_REASONS as readonly string[]).includes(input.reason)) {
    return fail("invalid_reason", "Please choose a reason.");
  }
  if (typeof input.details !== "string" || input.details.trim().length < MIN_DETAILS_LENGTH) {
    return fail("details_required", `Please tell us a little more (at least ${MIN_DETAILS_LENGTH} characters).`);
  }
  if (input.details.length > MAX_DETAILS_LENGTH) {
    return fail("details_too_long", `Please keep it under ${MAX_DETAILS_LENGTH} characters.`);
  }

  if (input.hasOpenRequest) return fail("already_requested", "You already have a refund request open for this payment.");
  if (refundableCents(payment.amountCents, input.alreadyRefundedCents) === 0) {
    return fail("already_refunded", "This payment has already been refunded.");
  }

  const windowClosed = isAfter(input.now, refundWindowEnds(payment.createdAt));
  if (windowClosed && input.reason !== FAULT_REASON) {
    return fail(
      "window_closed",
      `Refund requests close ${REFUND_WINDOW_DAYS} days after payment. If the product is faulty, choose "It doesn't work" as the reason.`,
    );
  }
  return OK;
}

export type Decision = "approve" | "deny";

/**
 * May a reviewer make this decision?
 *  - only pending requests can be decided (no approving twice = no double refund)
 *  - a denial must say why (the customer is told; also our record if it's ever disputed)
 */
export function checkDecision(request: { status: "pending" | "approved" | "denied" }, decision: unknown, note: unknown): RuleResult {
  if (decision !== "approve" && decision !== "deny") return fail("invalid_decision", "Decision must be approve or deny.");
  if (request.status !== "pending") return fail("already_decided", `This request was already ${request.status}.`);
  if (note !== undefined && note !== null && (typeof note !== "string" || note.length > MAX_DETAILS_LENGTH)) {
    return fail("invalid_note", `Note must be text under ${MAX_DETAILS_LENGTH} characters.`);
  }
  if (decision === "deny" && (typeof note !== "string" || note.trim().length === 0)) {
    return fail("note_required", "Say why the request is denied — the customer will see it.");
  }
  return OK;
}

// ── Roles ────────────────────────────────────────────────────────────────────────────────────

/** The role that holds every permission. Guarded so nobody can lock everyone out. */
export const SUPERADMIN_ROLE = "superadmin";

export interface RoleChangeInput {
  action: unknown;
  /** Does this role exist? */
  roleExists: boolean;
  roleCode: string;
  actorId: string;
  targetId: string;
  targetHasRole: boolean;
  /** How many accounts hold superadmin right now (counted under a lock). */
  superadminCount: number;
}

/**
 * May this role be granted / revoked?
 *  - only grant or revoke, only roles that exist
 *  - no granting a role twice, no revoking one they don't have
 *  - you can't remove your own superadmin (no locking yourself out by accident)
 *  - the last superadmin can't be removed (someone must always be able to manage roles)
 */
export function checkRoleChange(input: RoleChangeInput): RuleResult {
  if (input.action !== "grant" && input.action !== "revoke") return fail("invalid_action", "Action must be grant or revoke.");
  if (!input.roleExists) return fail("unknown_role", "That role doesn't exist.");
  if (input.action === "grant") {
    return input.targetHasRole ? fail("already_has_role", "They already have that role.") : OK;
  }
  if (!input.targetHasRole) return fail("missing_role", "They don't have that role.");
  if (input.roleCode === SUPERADMIN_ROLE) {
    if (input.actorId === input.targetId) return fail("self_superadmin", "You can't remove your own superadmin role. Ask another superadmin.");
    if (input.superadminCount <= 1) return fail("last_superadmin", "This is the last superadmin. Grant superadmin to someone else first.");
  }
  return OK;
}
