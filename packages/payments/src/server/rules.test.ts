// Unit tests for rules.ts: every legal / money rule, no database, no processor.
import { addDays, addMinutes } from "shared";
import { describe, expect, it } from "vitest";
import {
  allowedSubscriptionActions, checkCanPurchase, checkConsents, checkDecision, checkRefundRequest, checkRoleChange, checkSubscriptionAction,
  consentText, purchaseDisclosure, resumeChargesNow, subscriptionActionText, subscriptionGivesAccess,
  REFUND_WINDOW_DAYS, refundableCents, refundWindowEnds, requiredConsents, MAX_DETAILS_LENGTH,
  checkDiscountDraft, checkDiscountUsable, checkPriceChange, discountedCents, priceInWords, scheduledPriceText,
  MIN_CHARGE_CENTS, PRICE_RISE_NOTICE_DAYS,
  type Discount, type ProductForSale, type RefundRequestInput,
} from "./rules.ts";

const cloud: ProductForSale = { id: "p1", code: "cloud", name: "Web & Cloud", priceCents: 1995, currency: "usd", billingInterval: "month", active: true, credits: 1500 };
const desktop: ProductForSale = { id: "p2", code: "desktop", name: "Desktop", priceCents: 6995, currency: "usd", billingInterval: null, active: true, credits: null };

const code = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

describe("buying", () => {
  it("allows buying a priced, active product you don't own", () => {
    expect(code(checkCanPurchase(cloud, []))).toBe("ok");
    expect(code(checkCanPurchase(desktop, ["cloud"]))).toBe("ok");
  });
  it("refuses an unknown product", () => expect(code(checkCanPurchase(null, []))).toBe("unknown_product"));
  it("refuses a product no longer for sale", () => expect(code(checkCanPurchase({ ...cloud, active: false }, []))).toBe("not_for_sale"));
  it("never sells an unpriced, zero, negative or fractional-cent product", () => {
    for (const priceCents of [null, 0, -100, 19.95]) {
      expect(code(checkCanPurchase({ ...cloud, priceCents }, []))).toBe("not_priced");
    }
  });
  it("refuses to charge again for something already owned (no double charge)", () => {
    expect(code(checkCanPurchase(cloud, ["cloud"]))).toBe("already_owned");
  });
});

describe("consent before payment", () => {
  it("subscriptions need terms + an auto-renewal acknowledgement", () => {
    expect(requiredConsents(cloud)).toEqual(["acceptedTerms", "acknowledgedRenewal"]);
  });
  it("one-time digital products need terms + the EU/UK immediate-delivery waiver", () => {
    expect(requiredConsents(desktop)).toEqual(["acceptedTerms", "waivedWithdrawal"]);
  });
  it("accepts only when every required box is ticked", () => {
    expect(code(checkConsents(cloud, { acceptedTerms: true, acknowledgedRenewal: true }))).toBe("ok");
    expect(code(checkConsents(desktop, { acceptedTerms: true, waivedWithdrawal: true }))).toBe("ok");
  });
  it("rejects a missing consent", () => {
    expect(code(checkConsents(cloud, { acceptedTerms: true }))).toBe("consent_required");
    expect(code(checkConsents(desktop, { waivedWithdrawal: true }))).toBe("consent_required");
    expect(code(checkConsents(cloud, {}))).toBe("consent_required");
  });
  it("only a literal true counts as consent (no truthy strings or numbers)", () => {
    expect(code(checkConsents(cloud, { acceptedTerms: "true", acknowledgedRenewal: true }))).toBe("consent_required");
    expect(code(checkConsents(cloud, { acceptedTerms: 1, acknowledgedRenewal: true }))).toBe("consent_required");
    expect(code(checkConsents(cloud, { acceptedTerms: true, acknowledgedRenewal: false }))).toBe("consent_required");
  });
  it("one product's consent doesn't stand in for another's", () => {
    expect(code(checkConsents(desktop, { acceptedTerms: true, acknowledgedRenewal: true }))).toBe("consent_required");
  });
});

describe("what the customer is told before paying", () => {
  it("subscription disclosure states price incl. tax, renewal frequency, and how to cancel", () => {
    const text = purchaseDisclosure(cloud).join(" ");
    expect(text).toContain("$19.95/month");
    expect(text).toMatch(/tax is included/i);
    expect(text).toMatch(/automatically every month until you cancel/);
    expect(text).toMatch(/cancel any time online/i);
    expect(text).toMatch(/keep access until the end of the period/);
  });
  it("one-time disclosure says there are no further charges", () => {
    const text = purchaseDisclosure(desktop).join(" ");
    expect(text).toContain("$69.95 one-time");
    expect(text).toMatch(/not be charged again/);
    expect(text).not.toMatch(/every month/);
  });
  it("both disclose the refund policy, including faults at any time", () => {
    for (const p of [cloud, desktop]) {
      const text = purchaseDisclosure(p).join(" ");
      expect(text).toContain(`within ${REFUND_WINDOW_DAYS} days`);
      expect(text).toMatch(/faulty .* at any time/);
    }
  });
  it("the renewal consent repeats price, frequency and cancellation", () => {
    const t = consentText(cloud).acknowledgedRenewal;
    expect(t).toContain("$19.95/month");
    expect(t).toMatch(/every month until I cancel/);
    expect(t).toMatch(/cancel online at any time/);
  });
  it("the withdrawal waiver names the right being given up", () => {
    expect(consentText(desktop).waivedWithdrawal).toMatch(/lose my 14-day right of withdrawal/);
  });
  it("the terms consent records the terms version", () => {
    expect(consentText(cloud).acceptedTerms).toMatch(/version \d{4}-\d{2}-\d{2}/);
  });
});

describe("refund requests", () => {
  const paidAt = new Date("2026-11-01T12:00:00Z");
  const base: RefundRequestInput = {
    payment: { userId: "u1", event: "purchase", amountCents: 6995, createdAt: paidAt },
    requesterId: "u1",
    reason: "changed_mind",
    details: "Not what I expected, sorry.",
    now: addDays(paidAt, 3),
    alreadyRefundedCents: 0,
    hasOpenRequest: false,
  };
  const check = (over: Partial<RefundRequestInput>) => code(checkRefundRequest({ ...base, ...over }));

  it("accepts a valid request inside the window", () => expect(check({})).toBe("ok"));
  it("accepts renewal payments too", () => expect(check({ payment: { ...base.payment, event: "renewal" } })).toBe("ok"));
  it("only the payer can ask — someone else's payment looks like it doesn't exist", () => {
    expect(check({ requesterId: "u2" })).toBe("not_found");
    expect(check({ payment: { ...base.payment, userId: null } })).toBe("not_found");
  });
  it("a refund entry can't itself be refunded", () => expect(check({ payment: { ...base.payment, event: "refund" } })).toBe("not_a_payment"));
  it("needs a reason from the list", () => {
    expect(check({ reason: "because" })).toBe("invalid_reason");
    expect(check({ reason: undefined })).toBe("invalid_reason");
  });
  it("needs a few words of explanation, and not unlimited text", () => {
    expect(check({ details: "meh" })).toBe("details_required");
    expect(check({ details: "          x" })).toBe("details_required");
    expect(check({ details: 42 })).toBe("details_required");
    expect(check({ details: "x".repeat(MAX_DETAILS_LENGTH + 1) })).toBe("details_too_long");
  });
  it("one open request per payment", () => expect(check({ hasOpenRequest: true })).toBe("already_requested"));
  it("nothing left to refund = no request", () => {
    expect(check({ alreadyRefundedCents: 6995 })).toBe("already_refunded");
    expect(check({ alreadyRefundedCents: 9999 })).toBe("already_refunded");
  });
  it("a partly refunded payment can still be asked about", () => expect(check({ alreadyRefundedCents: 1000 })).toBe("ok"));
  it("the window is open up to exactly 14 days after payment", () => {
    expect(check({ now: refundWindowEnds(paidAt) })).toBe("ok");
    expect(check({ now: addMinutes(refundWindowEnds(paidAt), 1) })).toBe("window_closed");
    expect(check({ now: addDays(paidAt, 365) })).toBe("window_closed");
  });
  it("a product-fault claim is accepted at any time (Australian Consumer Law)", () => {
    expect(check({ now: addDays(paidAt, 365), reason: "product_fault" })).toBe("ok");
  });
  it("the fault exception doesn't bypass the other rules", () => {
    expect(check({ now: addDays(paidAt, 365), reason: "product_fault", requesterId: "u2" })).toBe("not_found");
    expect(check({ now: addDays(paidAt, 365), reason: "product_fault", hasOpenRequest: true })).toBe("already_requested");
  });
});

describe("refund maths", () => {
  it("refundable = paid minus already refunded, never below zero", () => {
    expect(refundableCents(1995, 0)).toBe(1995);
    expect(refundableCents(1995, 995)).toBe(1000);
    expect(refundableCents(1995, 2000)).toBe(0);
  });
  it("window ends 14 days after payment", () => {
    expect(refundWindowEnds(new Date("2026-01-01T00:00:00Z")).toISOString()).toBe("2026-01-15T00:00:00.000Z");
  });
});

describe("reviewing a request", () => {
  const pending = { status: "pending" as const };
  it("approve needs no note; deny must explain", () => {
    expect(code(checkDecision(pending, "approve", undefined))).toBe("ok");
    expect(code(checkDecision(pending, "deny", "Outside policy: used for 3 weeks"))).toBe("ok");
    expect(code(checkDecision(pending, "deny", undefined))).toBe("note_required");
    expect(code(checkDecision(pending, "deny", "   "))).toBe("note_required");
  });
  it("only approve or deny", () => expect(code(checkDecision(pending, "maybe", undefined))).toBe("invalid_decision"));
  it("a decided request can't be decided again (no double refund)", () => {
    expect(code(checkDecision({ status: "approved" }, "approve", undefined))).toBe("already_decided");
    expect(code(checkDecision({ status: "denied" }, "approve", undefined))).toBe("already_decided");
  });
  it("notes are limited text", () => {
    expect(code(checkDecision(pending, "approve", { evil: true }))).toBe("invalid_note");
    expect(code(checkDecision(pending, "approve", "x".repeat(MAX_DETAILS_LENGTH + 1)))).toBe("invalid_note");
  });
});

describe("role changes", () => {
  const base = {
    action: "grant", roleExists: true, roleCode: "support", actorId: "admin", targetId: "user",
    targetHasRole: false, superadminCount: 2,
  };
  const check = (over: Partial<typeof base>) => code(checkRoleChange({ ...base, ...over }));

  it("grants and revokes ordinary roles", () => {
    expect(check({})).toBe("ok");
    expect(check({ action: "revoke", targetHasRole: true })).toBe("ok");
  });
  it("only grant or revoke, only existing roles", () => {
    expect(check({ action: "delete" })).toBe("invalid_action");
    expect(check({ roleExists: false })).toBe("unknown_role");
  });
  it("no granting twice, no revoking what isn't there", () => {
    expect(check({ targetHasRole: true })).toBe("already_has_role");
    expect(check({ action: "revoke" })).toBe("missing_role");
  });
  it("you can't remove your own superadmin", () => {
    expect(check({ action: "revoke", roleCode: "superadmin", targetHasRole: true, targetId: "admin" })).toBe("self_superadmin");
  });
  it("the last superadmin can't be removed", () => {
    expect(check({ action: "revoke", roleCode: "superadmin", targetHasRole: true, superadminCount: 1 })).toBe("last_superadmin");
    expect(check({ action: "revoke", roleCode: "superadmin", targetHasRole: true, superadminCount: 2 })).toBe("ok");
  });
  it("removing yourself from a non-superadmin role is fine", () => {
    expect(check({ action: "revoke", targetHasRole: true, targetId: "admin" })).toBe("ok");
  });
});

describe("subscriptions: pause / resume / cancel / keep", () => {
  const paidUntil = new Date("2026-12-12T12:00:00Z");
  const during = new Date("2026-12-01T12:00:00Z");
  const after = new Date("2026-12-20T12:00:00Z");

  it("each state offers only the actions that make sense", () => {
    expect(allowedSubscriptionActions("active", paidUntil, during)).toEqual(["pause", "cancel"]);
    expect(allowedSubscriptionActions("paused", paidUntil, after)).toEqual(["resume", "cancel"]);
    expect(allowedSubscriptionActions("cancelling", paidUntil, during)).toEqual(["keep"]);
    expect(allowedSubscriptionActions("ended", paidUntil, during)).toEqual([]);
  });
  it("a cancellation can be undone only while the paid month lasts", () => {
    expect(allowedSubscriptionActions("cancelling", paidUntil, paidUntil)).toEqual(["keep"]);
    expect(allowedSubscriptionActions("cancelling", paidUntil, after)).toEqual([]);
  });
  it("refuses actions that don't fit the state, unknown actions, and no subscription", () => {
    const sub = (status: "active" | "paused" | "cancelling" | "ended") => ({ status, paidUntil });
    expect(code(checkSubscriptionAction(sub("active"), "resume", during))).toBe("not_allowed_now");
    expect(code(checkSubscriptionAction(sub("paused"), "pause", during))).toBe("not_allowed_now");
    expect(code(checkSubscriptionAction(sub("ended"), "resume", during))).toBe("not_allowed_now");
    expect(code(checkSubscriptionAction(sub("active"), "delete", during))).toBe("invalid_action");
    expect(code(checkSubscriptionAction(null, "pause", during))).toBe("no_subscription");
    expect(code(checkSubscriptionAction(sub("active"), "pause", during))).toBe("ok");
  });
  it("resuming charges now only once the paid month has run out", () => {
    expect(resumeChargesNow(paidUntil, during)).toBe(false);
    expect(resumeChargesNow(paidUntil, paidUntil)).toBe(false);
    expect(resumeChargesNow(paidUntil, after)).toBe(true);
  });
  it("paused and cancelling keep access to the end of the paid month, then lose it", () => {
    for (const status of ["paused", "cancelling"] as const) {
      expect(subscriptionGivesAccess(status, paidUntil, during)).toBe(true);
      expect(subscriptionGivesAccess(status, paidUntil, after)).toBe(false);
    }
    expect(subscriptionGivesAccess("active", paidUntil, after)).toBe(true);
    expect(subscriptionGivesAccess("ended", paidUntil, during)).toBe(false);
  });
  it("the customer is told what each action does before confirming", () => {
    expect(subscriptionActionText("pause", cloud, paidUntil, during)).toMatch(/stops all future charges.*until 12 Dec 2026/);
    expect(subscriptionActionText("cancel", cloud, paidUntil, during)).toMatch(/stops all future charges.*change your mind/);
    expect(subscriptionActionText("keep", cloud, paidUntil, during)).toMatch(/nothing is charged today.*\$19\.95\/month on 12 Dec 2026/);
    expect(subscriptionActionText("resume", cloud, paidUntil, during)).toMatch(/^Nothing is charged today/);
    expect(subscriptionActionText("resume", cloud, paidUntil, after)).toBe("You'll be charged $19.95 now, and then $19.95/month from today.");
  });
});

describe("booking a price change", () => {
  const now = new Date("2026-11-12T12:00:00Z");
  const inDays = (n: number) => addDays(now, n).toISOString();
  const check = (product: ProductForSale, price: unknown, when: unknown, pending = false) => code(checkPriceChange(product, price, when, now, pending));

  it("books a valid change and hands back the parsed date", () => {
    const r = checkPriceChange(cloud, 2495, inDays(31), now, false);
    expect(r).toEqual({ ok: true, value: { priceCents: 2495, effectiveAt: addDays(now, 31) } });
  });
  it("a subscription price RISE needs 30 days' notice", () => {
    expect(check(cloud, 2495, inDays(PRICE_RISE_NOTICE_DAYS - 1))).toBe("notice_too_short");
    expect(check(cloud, 2495, inDays(PRICE_RISE_NOTICE_DAYS))).toBe("ok");
  });
  it("a subscription price DROP needs no notice — tomorrow is fine", () => {
    expect(check(cloud, 1495, inDays(1))).toBe("ok");
  });
  it("a one-time product's rise needs no notice (nobody is being re-charged)", () => {
    expect(check(desktop, 7995, inDays(1))).toBe("ok");
  });
  it("never applies now or in the past", () => {
    expect(check(cloud, 1495, now.toISOString())).toBe("date_in_past");
    expect(check(cloud, 1495, inDays(-1))).toBe("date_in_past");
    expect(check(cloud, 1495, "not a date")).toBe("invalid_date");
    expect(check(cloud, 1495, undefined)).toBe("invalid_date");
  });
  it("only whole cents, at least Stripe's minimum, and not the current price", () => {
    for (const bad of [19.95, "2000", -100, 0, MIN_CHARGE_CENTS - 1, null]) expect(check(cloud, bad, inDays(40))).toBe("invalid_price");
    expect(check(cloud, 1995, inDays(40))).toBe("same_price");
  });
  it("one booked change per product at a time", () => {
    expect(check(cloud, 1495, inDays(5), true)).toBe("already_scheduled");
  });
  it("buyers are told about a booked change, with the date", () => {
    const scheduled = { priceCents: 2495, effectiveAt: new Date("2027-01-12T00:00:00Z") };
    expect(scheduledPriceText(cloud, scheduled)).toContain("From 12 Jan 2027 the price changes to $24.95/month");
    expect(purchaseDisclosure(cloud, { scheduled }).join(" ")).toContain("$24.95/month");
    expect(consentText(cloud, { scheduled }).acknowledgedRenewal).toContain("from 12 Jan 2027 the price changes to $24.95/month");
    expect(purchaseDisclosure(desktop, { scheduled }).join(" ")).not.toContain("changes to");
  });
});

describe("promo codes: creating one", () => {
  const now = new Date("2026-11-12T12:00:00Z");
  const draft = (over: Record<string, unknown>) => checkDiscountDraft({ code: "launch20", kind: "percent", value: 20, ...over }, [cloud, desktop], now);

  it("tidies the code to uppercase and defaults to once, every product, no limits", () => {
    expect(draft({})).toEqual({ ok: true, value: {
      code: "LAUNCH20", kind: "percent", value: 20, currency: null, productId: null,
      duration: "once", durationMonths: null, expiresAt: null, maxUses: null,
    } });
  });
  it("codes are 3–20 letters or digits", () => {
    for (const bad of ["ab", "has space", "x".repeat(21), "dash-ed", 42]) expect(code(draft({ code: bad }))).toBe("invalid_code");
  });
  it("percent is 1–100, whole numbers only", () => {
    for (const bad of [0, 101, 12.5, "20"]) expect(code(draft({ value: bad }))).toBe("invalid_value");
    expect(code(draft({ value: 100 }))).toBe("ok");
  });
  it("amount off takes the product's currency and can't exceed its price", () => {
    const r = draft({ kind: "amount", value: 500, productCode: "cloud" });
    expect(r.ok && r.value).toMatchObject({ currency: "usd", productId: "p1" });
    expect(code(draft({ kind: "amount", value: 2000, productCode: "cloud" }))).toBe("too_much_off");
    // An all-products amount must fit the cheapest product.
    expect(code(draft({ kind: "amount", value: 2000 }))).toBe("too_much_off");
  });
  it("amount off across products in different currencies is refused", () => {
    const eur = { ...desktop, id: "p3", code: "desktop" as const, currency: "eur" };
    expect(code(checkDiscountDraft({ code: "TENOFF", kind: "amount", value: 100 }, [cloud, eur], now))).toBe("mixed_currency");
  });
  it("never leaves a price Stripe can't charge (between $0 and $0.50); free is allowed", () => {
    expect(code(draft({ kind: "amount", value: 1960, productCode: "cloud" }))).toBe("below_minimum");
    expect(code(draft({ kind: "amount", value: 1995, productCode: "cloud" }))).toBe("ok");
  });
  it("repeating needs 1–24 months; once and forever ignore months", () => {
    expect(code(draft({ duration: "repeating" }))).toBe("invalid_months");
    expect(code(draft({ duration: "repeating", durationMonths: 25 }))).toBe("invalid_months");
    const r = draft({ duration: "repeating", durationMonths: 3 });
    expect(r.ok && r.value.durationMonths).toBe(3);
    const f = draft({ duration: "forever", durationMonths: 3 });
    expect(f.ok && f.value.durationMonths).toBe(null);
    expect(code(draft({ duration: "weekly" }))).toBe("invalid_duration");
  });
  it("a code just for a one-time product can only be once", () => {
    expect(code(draft({ productCode: "desktop", duration: "forever" }))).toBe("one_time_product");
    expect(code(draft({ productCode: "desktop" }))).toBe("ok");
  });
  it("unknown product, past expiry and bad use limits are refused", () => {
    expect(code(draft({ productCode: "free-stuff" }))).toBe("unknown_product");
    expect(code(draft({ expiresAt: "2026-11-01T00:00:00Z" }))).toBe("expiry_in_past");
    expect(code(draft({ expiresAt: "soon" }))).toBe("invalid_expiry");
    for (const bad of [0, -1, 1.5, "10"]) expect(code(draft({ maxUses: bad }))).toBe("invalid_max_uses");
    const ok = draft({ expiresAt: "2026-12-01T00:00:00Z", maxUses: 100 });
    expect(ok.ok && ok.value).toMatchObject({ expiresAt: new Date("2026-12-01T00:00:00Z"), maxUses: 100 });
  });
});

describe("promo codes: using one", () => {
  const now = new Date("2026-11-12T12:00:00Z");
  const discount: Discount = {
    id: "d1", code: "LAUNCH20", kind: "percent", value: 20, currency: null, productId: null, duration: "once",
    durationMonths: null, expiresAt: null, maxUses: null, active: true, stripeCouponId: "co_1",
  };
  const use = (over: Partial<Discount> | null, uses = 0, product = cloud) => code(checkDiscountUsable(over === null ? null : { ...discount, ...over }, product, now, uses));

  it("a live code works on any product it covers", () => {
    expect(use({})).toBe("ok");
    expect(use({}, 0, desktop)).toBe("ok");
  });
  it("unknown, deactivated and expired codes are refused", () => {
    expect(use(null)).toBe("unknown_code");
    expect(use({ active: false })).toBe("code_inactive");
    expect(use({ expiresAt: now })).toBe("code_expired");
  });
  it("a product-only code doesn't work on the other product", () => {
    expect(use({ productId: "p2" })).toBe("code_wrong_product");
  });
  it("an amount-off code only works in its currency", () => {
    expect(use({ kind: "amount", value: 500, currency: "eur" })).toBe("code_wrong_product");
  });
  it("a used-up code is refused", () => {
    expect(use({ maxUses: 10 }, 9)).toBe("ok");
    expect(use({ maxUses: 10 }, 10)).toBe("code_used_up");
  });
  it("the discount maths: percent rounds to the cent, amount never goes below zero", () => {
    expect(discountedCents(1995, { kind: "percent", value: 20 })).toBe(1596);
    expect(discountedCents(1995, { kind: "percent", value: 100 })).toBe(0);
    expect(discountedCents(1995, { kind: "amount", value: 5000 })).toBe(0);
  });
  it("the price in words says what you pay now AND after the discount ends", () => {
    expect(priceInWords(cloud, null)).toBe("$19.95/month");
    expect(priceInWords(cloud, discount)).toBe("$15.96 for the first month, then $19.95/month");
    expect(priceInWords(cloud, { ...discount, duration: "repeating", durationMonths: 3 })).toBe("$15.96/month for the first 3 months, then $19.95/month");
    expect(priceInWords(cloud, { ...discount, duration: "forever" })).toBe("$15.96/month");
    expect(priceInWords(desktop, discount)).toBe("$55.96 one-time");
  });
  it("the disclosure and renewal consent use the discounted wording", () => {
    const text = purchaseDisclosure(cloud, { discount }).join(" ");
    expect(text).toContain("Code LAUNCH20 applied.");
    expect(text).toContain("charged $15.96 today");
    expect(consentText(cloud, { discount }).acknowledgedRenewal).toContain("$15.96 for the first month, then $19.95/month");
  });
});
