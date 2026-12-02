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
import { addDays, formatDate, formatPrice, formatPriceWithTerm, isAfter, isCreditPack, PRICE_RISE_NOTICE_DAYS, type ProductCode } from "shared";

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
type Failure = { ok: false; code: string; message: string };
const fail = (code: string, message: string): Failure => ({ ok: false, code, message });

export interface ProductForSale {
  id: string;
  code: ProductCode;
  name: string;
  /** Tax-inclusive, integer cents. NULL in the DB = not priced yet = can't be sold. */
  priceCents: number | null;
  currency: string;
  /** 'month' = subscription, null = one-time purchase. */
  billingInterval: "month" | null;
  active: boolean;
  /** Credit packs: credits one purchase adds. Cloud: its monthly allowance. Null for Desktop. */
  credits: number | null;
}

// ── Buying ───────────────────────────────────────────────────────────────────────────────────

/**
 * Can this customer start a checkout for this product?
 *  - the product must exist, be for sale, and have a real price (never sell at $0 by accident)
 *  - the customer must not already own it (no double charge for the same thing) — except credit packs,
 *    which are bought as often as the customer likes
 */
export function checkCanPurchase(product: ProductForSale | null, ownedProductCodes: string[]): RuleResult {
  if (!product) return fail("unknown_product", "That product doesn't exist.");
  if (!product.active) return fail("not_for_sale", "That product is no longer for sale.");
  if (product.priceCents === null || !Number.isInteger(product.priceCents) || product.priceCents <= 0) {
    return fail("not_priced", "That product isn't available to buy yet.");
  }
  if (!isCreditPack(product.code) && ownedProductCodes.includes(product.code)) {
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

/** What can change the purchase wording: a promo code, and a price change already booked. */
export interface PurchaseTerms {
  discount?: Pick<Discount, "code" | "kind" | "value" | "duration" | "durationMonths"> | null;
  scheduled?: ScheduledPrice | null;
}

/**
 * The exact sentences shown next to each consent box, and recorded with the purchase. Kept here
 * (not in the UI) so the wording the customer agreed to and the wording we test are the same text.
 */
export function consentText(product: Pick<ProductForSale, "name" | "priceCents" | "currency" | "billingInterval"> & { code?: string }, terms: PurchaseTerms = {}): Record<keyof Consents, string> {
  const price = priceInWords(product, terms.discount ?? null);
  const later = product.billingInterval && terms.scheduled
    ? ` (${scheduledPriceText(product, terms.scheduled).replace(/\.$/, "").replace(/^From/, "from")})`
    : "";
  return {
    acceptedTerms: `I agree to the Terms of Service (version ${TERMS_VERSION}).`,
    acknowledgedRenewal:
      `I understand ${product.name} costs ${price} (tax included)${later}, is charged automatically every ` +
      `${product.billingInterval} until I cancel, and that I can cancel online at any time from the Billing page.`,
    waivedWithdrawal: product.code && isCreditPack(product.code)
      ? `I want ${product.name} added to my account immediately. I understand that once I start using them I lose ` +
        `my 14-day right of withdrawal under EU/UK law for the credits used. Unused credits can still be refunded ` +
        `for ${REFUND_WINDOW_DAYS} days, and at any time for a fault.`
      : `I want access to ${product.name} immediately. I understand that once it is delivered I lose my ` +
      `14-day right of withdrawal under EU/UK law. Refund requests are still reviewed for ` +
      `${REFUND_WINDOW_DAYS} days, and for faults at any time.`,
  };
}

/**
 * The disclosure shown above the checkout button (auto-renewal laws require price, frequency and
 * how to cancel to be clear BEFORE the customer pays).
 */
export function purchaseDisclosure(product: Pick<ProductForSale, "name" | "priceCents" | "currency" | "billingInterval"> & { code?: string }, terms: PurchaseTerms = {}): string[] {
  const discount = terms.discount ?? null;
  const price = priceInWords(product, discount);
  const today = formatPrice(discount ? discountedCents(product.priceCents ?? 0, discount) : product.priceCents ?? 0, product.currency);
  const lines = [`${product.name}: ${price}. Tax is included in this price.`];
  if (discount) lines.push(`Code ${discount.code} applied.`);
  if (product.billingInterval) {
    lines.push(
      `This is a subscription. You will be charged ${today} today and then automatically every ` +
        `${product.billingInterval} until you cancel.`,
      `Cancel any time online from the Billing page. Cancelling stops future charges; you keep access ` +
        `until the end of the period you've paid for.`,
    );
  } else {
    lines.push("This is a one-time payment. You will not be charged again.");
  }
  if (product.billingInterval && terms.scheduled) lines.push(scheduledPriceText(product, terms.scheduled));
  if (product.code && isCreditPack(product.code)) {
    lines.push(
      "Credits pay for the AI in your games: each action the AI game master takes uses some, at the AI's cost plus a markup. Credits never expire.",
      `You can ask for a refund of the credits you haven't used within ${REFUND_WINDOW_DAYS} days of paying, or at any time if the product is faulty. Every request is reviewed by a person.`,
    );
    return lines;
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

/**
 * A credit pack refunds only the credits not yet used: the pack's credits, less any already refunded, capped
 * by the account's bought balance (credits spent are gone). Returns the credits and their share of the price.
 * shortcut: "unused" is the account's whole bought balance, not tracked per pack (oldest-first) — a customer with
 * two packs who spent the first can refund the second in full. Track per pack if refund requests ever lean on it.
 */
export function creditPackRefund(
  pack: { paidCents: number; alreadyRefundedCents: number; credits: number; alreadyRefundedCredits: number },
  purchasedBalanceCredits: number,
): { credits: number; cents: number } {
  const credits = Math.max(0, Math.min(pack.credits - pack.alreadyRefundedCredits, Math.floor(purchasedBalanceCredits)));
  const cents = Math.min(refundableCents(pack.paidCents, pack.alreadyRefundedCents), Math.floor((pack.paidCents * credits) / pack.credits));
  return { credits, cents };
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
  /** Credit packs: the credits a refund could still return now (creditPackRefund). Undefined for other products. */
  refundableCredits?: number;
}

/**
 * May this customer file this refund request?
 *  - only for your own payment (and only a payment, not a refund row)
 *  - a reason from the fixed list, plus a few words of explanation (not unlimited text)
 *  - one open request per payment
 *  - not for money already refunded
 *  - within 14 days of the payment, unless the reason is a product fault (Australian Consumer Law)
 *  - credit packs: only while some of the pack's credits are unused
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
  if (input.refundableCredits === 0) return fail("credits_used", "The credits from this purchase have all been used.");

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

// ── Subscriptions: pause / resume / cancel / keep ────────────────────────────────────────────
//
// Paused and cancelled subscriptions both keep the month already paid for, and are never charged
// again unless the customer resumes / keeps them. Online, one click, as easy as signing up (US
// auto-renewal laws). Resuming after the paid month has run out charges straight away and starts a
// new monthly cycle from that day; resuming within it charges nothing until the usual renewal date.

export type SubscriptionStatus = "active" | "paused" | "cancelling" | "ended";
export type SubscriptionAction = "pause" | "resume" | "cancel" | "keep";

/** What the customer may do from each state. "keep" = undo a cancellation. */
export function allowedSubscriptionActions(status: SubscriptionStatus, paidUntil: Date, now: Date): SubscriptionAction[] {
  switch (status) {
    case "active": return ["pause", "cancel"];
    case "paused": return ["resume", "cancel"];
    // Undo is only possible while the paid month lasts; after that, buying again starts a new one.
    case "cancelling": return isAfter(now, paidUntil) ? [] : ["keep"];
    case "ended": return [];
  }
}

export function checkSubscriptionAction(
  subscription: { status: SubscriptionStatus; paidUntil: Date } | null,
  action: unknown,
  now: Date,
): RuleResult {
  if (!subscription) return fail("no_subscription", "You don't have a subscription.");
  if (action !== "pause" && action !== "resume" && action !== "cancel" && action !== "keep") {
    return fail("invalid_action", "Unknown subscription action.");
  }
  if (!allowedSubscriptionActions(subscription.status, subscription.paidUntil, now).includes(action)) {
    return fail("not_allowed_now", ACTION_NOT_ALLOWED[subscription.status]);
  }
  return OK;
}

const ACTION_NOT_ALLOWED: Record<SubscriptionStatus, string> = {
  active: "Your subscription is already active.",
  paused: "Your subscription is paused — resume or cancel it.",
  cancelling: "Your subscription is ending. Buy it again from the Products page to come back.",
  ended: "This subscription has ended. Buy it again from the Products page to come back.",
};

/** Resuming charges today only if the month already paid for has run out. */
export function resumeChargesNow(paidUntil: Date, now: Date): boolean {
  return isAfter(now, paidUntil);
}

/** Can the customer use the product? Yes while paid for, whatever the status (except ended). */
export function subscriptionGivesAccess(status: SubscriptionStatus, paidUntil: Date, now: Date): boolean {
  if (status === "ended") return false;
  if (status === "active") return true; // renewal (or its failure → ended) is the processor's job
  return !isAfter(now, paidUntil);
}

/**
 * Exactly what each button will do, shown before the customer confirms (auto-renewal laws want the
 * consequences of resuming — a charge, and when — stated up front).
 */
export function subscriptionActionText(
  action: SubscriptionAction,
  product: Pick<ProductForSale, "name" | "priceCents" | "currency" | "billingInterval">,
  paidUntil: Date,
  now: Date,
): string {
  const price = formatPriceWithTerm({ priceCents: product.priceCents ?? 0, currency: product.currency, billingInterval: product.billingInterval });
  const until = formatDate(paidUntil);
  switch (action) {
    case "pause":
      return `Pausing stops all future charges. You keep ${product.name} until ${until}, then it's paused until you resume.`;
    case "cancel":
      return `Cancelling stops all future charges. You keep ${product.name} until ${until}. You can change your mind until then.`;
    case "keep":
      return `Your subscription carries on: nothing is charged today, and it renews at ${price} on ${until}.`;
    case "resume":
      return resumeChargesNow(paidUntil, now)
        ? `You'll be charged ${price.replace(/\/.*/, "")} now, and then ${price} from today.`
        : `Nothing is charged today. Your subscription renews at ${price} on ${until}.`;
  }
}

// ── Price changes ────────────────────────────────────────────────────────────────────────────
//
// Prices are never changed on the spot: a change is booked for a date, subscribers are told, and on
// that date the new price applies to new buyers AND every existing subscriber (from their next
// renewal) — up or down. Auto-renewal laws (EU, UK, several US states) want advance notice before a
// renewal price goes UP, so a rise on a subscription must be booked at least 30 days ahead.

export { PRICE_RISE_NOTICE_DAYS };
/** Stripe won't take a card payment under $0.50 (or about that in other currencies). */
export const MIN_CHARGE_CENTS = 50;
const MAX_PRICE_CENTS = 10_000_000; // $100,000 — a typo guard, not a business limit

/** A rule that also hands back the cleaned-up input when it passes. */
export type Parsed<T> = { ok: true; value: T } | Failure;

/** A booked, not-yet-applied price change — shown on the Purchase page and the admin panel. */
export interface ScheduledPrice {
  priceCents: number;
  effectiveAt: Date;
}

/**
 * May this price change be booked?
 *  - a whole number of cents, at least Stripe's minimum, and different from today's price
 *  - a date in the future (never "now": nothing changes before people can be told)
 *  - a rise on a subscription: at least 30 days away (notice before renewals cost more)
 *  - one pending change per product (cancel it first) so there's never doubt which price applies
 */
export function checkPriceChange(
  product: Pick<ProductForSale, "priceCents" | "billingInterval">,
  priceCents: unknown,
  effectiveAt: unknown,
  now: Date,
  hasPendingChange: boolean,
): Parsed<ScheduledPrice> {
  if (hasPendingChange) return fail("already_scheduled", "This product already has a price change booked. Cancel it first.");
  if (typeof priceCents !== "number" || !Number.isInteger(priceCents) || priceCents < MIN_CHARGE_CENTS || priceCents > MAX_PRICE_CENTS) {
    return fail("invalid_price", "Enter a price of at least $0.50, in whole cents.");
  }
  if (priceCents === product.priceCents) return fail("same_price", "That's already the price.");
  const when = typeof effectiveAt === "string" ? new Date(effectiveAt) : null;
  if (!when || Number.isNaN(when.getTime())) return fail("invalid_date", "Choose the date the new price starts.");
  if (!isAfter(when, now)) return fail("date_in_past", "The new price must start in the future.");
  const isRise = priceCents > (product.priceCents ?? 0);
  if (product.billingInterval && isRise && isAfter(addDays(now, PRICE_RISE_NOTICE_DAYS), when)) {
    return fail(
      "notice_too_short",
      `Subscribers must be told ${PRICE_RISE_NOTICE_DAYS} days before a price rise. Choose ${formatDate(addDays(now, PRICE_RISE_NOTICE_DAYS))} or later.`,
    );
  }
  return { ok: true, value: { priceCents, effectiveAt: when } };
}

// ── Discounts (promo codes) ──────────────────────────────────────────────────────────────────

export type DiscountKind = "percent" | "amount";
export type DiscountDuration = "once" | "repeating" | "forever";

export interface Discount {
  id: string;
  code: string;
  kind: DiscountKind;
  /** percent: 1–100. amount: cents off, in `currency`. */
  value: number;
  currency: string | null;
  /** null = every product. */
  productId: string | null;
  duration: DiscountDuration;
  durationMonths: number | null;
  expiresAt: Date | null;
  maxUses: number | null;
  active: boolean;
  stripeCouponId: string;
}

/** A discount as typed into the admin panel, checked and tidied, before it's saved. */
export type DiscountDraft = Omit<Discount, "id" | "active" | "stripeCouponId">;

export const MAX_DISCOUNT_MONTHS = 24;
const CODE_PATTERN = /^[A-Z0-9]{3,20}$/;

/** The price after a discount, in cents. Never below zero. */
export function discountedCents(priceCents: number, discount: Pick<Discount, "kind" | "value">): number {
  const off = discount.kind === "percent" ? Math.round((priceCents * discount.value) / 100) : discount.value;
  return Math.max(0, priceCents - off);
}

/**
 * Is this new promo code sensible? Checks everything the admin typed:
 *  - code: 3–20 letters/digits (stored uppercase; buyers' typing is uppercased to match)
 *  - percent 1–100, or an amount no bigger than the price it comes off, in that product's currency
 *  - never leaves a price between $0 and Stripe's $0.50 minimum (free is fine; 12¢ can't be charged)
 *  - "repeating" says for how many months (1–24); a one-time product's code is always "once"
 *  - an expiry date in the future, a use limit of at least 1 (both optional)
 */
export function checkDiscountDraft(
  input: Record<string, unknown>,
  products: ProductForSale[],
  now: Date,
): Parsed<DiscountDraft> {
  const bad = (code: string, message: string) => fail(code, message);
  const code = typeof input.code === "string" ? input.code.trim().toUpperCase() : "";
  if (!CODE_PATTERN.test(code)) return fail("invalid_code", "Codes are 3–20 letters or digits, no spaces.");

  const kind = input.kind;
  if (kind !== "percent" && kind !== "amount") return fail("invalid_kind", "Choose percent off or amount off.");

  let applies = products.filter(p => p.priceCents !== null);
  let productId: string | null = null;
  if (input.productCode !== undefined && input.productCode !== null && input.productCode !== "") {
    const product = products.find(p => p.code === input.productCode);
    if (!product) return fail("unknown_product", "That product doesn't exist.");
    applies = [product];
    productId = product.id;
  }

  const value = input.value;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return fail("invalid_value", "Enter how much off, as a whole number.");
  if (kind === "percent" && value > 100) return fail("invalid_value", "A percentage can't be over 100.");

  let currency: string | null = null;
  if (kind === "amount") {
    const currencies = new Set(applies.map(p => p.currency));
    if (currencies.size !== 1) return fail("mixed_currency", "Amount-off codes need products in one currency. Pick a product.");
    currency = [...currencies][0]!; // size is 1, checked above
    if (applies.some(p => value > p.priceCents!)) return fail("too_much_off", "That's more than the price.");
  }
  for (const p of applies) {
    const after = discountedCents(p.priceCents!, { kind, value }); // `applies` only holds priced products
    if (after > 0 && after < MIN_CHARGE_CENTS) {
      return fail("below_minimum", `That leaves ${p.name} under $0.50, which can't be charged. Make it free or smaller.`);
    }
  }

  const duration = input.duration ?? "once";
  if (duration !== "once" && duration !== "repeating" && duration !== "forever") return fail("invalid_duration", "Choose how long the discount lasts.");
  if (productId && applies[0]!.billingInterval === null && duration !== "once") {
    return fail("one_time_product", "This product is paid once, so its discount can only be once.");
  }
  let durationMonths: number | null = null;
  if (duration === "repeating") {
    const months = input.durationMonths;
    if (typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > MAX_DISCOUNT_MONTHS) {
      return fail("invalid_months", `Choose 1–${MAX_DISCOUNT_MONTHS} months.`);
    }
    durationMonths = months;
  }

  let expiresAt: Date | null = null;
  if (input.expiresAt !== undefined && input.expiresAt !== null && input.expiresAt !== "") {
    expiresAt = typeof input.expiresAt === "string" ? new Date(input.expiresAt) : null;
    if (!expiresAt || Number.isNaN(expiresAt.getTime())) return fail("invalid_expiry", "That expiry date isn't a date.");
    if (!isAfter(expiresAt, now)) return fail("expiry_in_past", "The expiry date must be in the future.");
  }

  let maxUses: number | null = null;
  if (input.maxUses !== undefined && input.maxUses !== null && input.maxUses !== "") {
    if (typeof input.maxUses !== "number" || !Number.isInteger(input.maxUses) || input.maxUses < 1) {
      return fail("invalid_max_uses", "The use limit must be a whole number, at least 1.");
    }
    maxUses = input.maxUses;
  }

  return { ok: true, value: { code, kind, value, currency, productId, duration, durationMonths, expiresAt, maxUses } };
}

/**
 * Can this code be used on this product right now? Checked when the buyer applies it AND again when
 * the checkout starts (the browser's word is never taken for it).
 */
export function checkDiscountUsable(
  discount: Discount | null,
  product: Pick<ProductForSale, "id" | "name" | "currency">,
  now: Date,
  timesUsed: number,
): RuleResult {
  if (!discount) return fail("unknown_code", "That code isn't valid.");
  if (!discount.active) return fail("code_inactive", "That code is no longer active.");
  if (discount.expiresAt && !isAfter(discount.expiresAt, now)) return fail("code_expired", "That code has expired.");
  if (discount.productId !== null && discount.productId !== product.id) return fail("code_wrong_product", `That code doesn't apply to ${product.name}.`);
  if (discount.kind === "amount" && discount.currency !== product.currency) return fail("code_wrong_product", `That code doesn't apply to ${product.name}.`);
  if (discount.maxUses !== null && timesUsed >= discount.maxUses) return fail("code_used_up", "That code has been fully used.");
  return OK;
}

/**
 * The price in words, as every purchase text says it:
 *   no code:   "$19.95/month"            / "$69.95 one-time"
 *   once:      "$15.96 for the first month, then $19.95/month"
 *   repeating: "$15.96/month for the first 3 months, then $19.95/month"
 *   forever:   "$15.96/month"            / one-time: "$55.96 one-time"
 */
export function priceInWords(
  product: Pick<ProductForSale, "priceCents" | "currency" | "billingInterval">,
  discount: Pick<Discount, "kind" | "value" | "duration" | "durationMonths"> | null,
): string {
  const base = { currency: product.currency, billingInterval: product.billingInterval };
  const full = formatPriceWithTerm({ ...base, priceCents: product.priceCents ?? 0 });
  if (!discount) return full;
  const cut = discountedCents(product.priceCents ?? 0, discount);
  const cutWithTerm = formatPriceWithTerm({ ...base, priceCents: cut });
  if (!product.billingInterval || discount.duration === "forever") return cutWithTerm;
  if (discount.duration === "once") return `${formatPrice(cut, product.currency)} for the first ${product.billingInterval}, then ${full}`;
  return `${cutWithTerm} for the first ${discount.durationMonths} months, then ${full}`;
}

/** The line every subscription purchase shows while a price change is booked. */
export function scheduledPriceText(
  product: Pick<ProductForSale, "currency" | "billingInterval">,
  scheduled: ScheduledPrice,
): string {
  const price = formatPriceWithTerm({ priceCents: scheduled.priceCents, currency: product.currency, billingInterval: product.billingInterval });
  return `From ${formatDate(scheduled.effectiveAt)} the price changes to ${price}, starting from your first renewal on or after that date.`;
}
