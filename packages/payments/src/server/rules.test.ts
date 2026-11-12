// Unit tests for rules.ts: every legal / money rule, no database, no processor.
import { addDays, addMinutes } from "shared";
import { describe, expect, it } from "vitest";
import {
  checkCanPurchase, checkConsents, checkDecision, checkRefundRequest, checkRoleChange, consentText, purchaseDisclosure,
  REFUND_WINDOW_DAYS, refundableCents, refundWindowEnds, requiredConsents, MAX_DETAILS_LENGTH,
  type ProductForSale, type RefundRequestInput,
} from "./rules.ts";

const cloud: ProductForSale = { id: "p1", code: "cloud", name: "Web & Cloud", priceCents: 1499, currency: "usd", billingInterval: "month", active: true };
const desktop: ProductForSale = { id: "p2", code: "desktop", name: "Desktop", priceCents: 6999, currency: "usd", billingInterval: null, active: true };

const code = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

describe("buying", () => {
  it("allows buying a priced, active product you don't own", () => {
    expect(code(checkCanPurchase(cloud, []))).toBe("ok");
    expect(code(checkCanPurchase(desktop, ["cloud"]))).toBe("ok");
  });
  it("refuses an unknown product", () => expect(code(checkCanPurchase(null, []))).toBe("unknown_product"));
  it("refuses a product no longer for sale", () => expect(code(checkCanPurchase({ ...cloud, active: false }, []))).toBe("not_for_sale"));
  it("never sells an unpriced, zero, negative or fractional-cent product", () => {
    for (const priceCents of [null, 0, -100, 14.99]) {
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
    expect(text).toContain("$14.99/month");
    expect(text).toMatch(/tax is included/i);
    expect(text).toMatch(/automatically every month until you cancel/);
    expect(text).toMatch(/cancel any time online/i);
    expect(text).toMatch(/keep access until the end of the period/);
  });
  it("one-time disclosure says there are no further charges", () => {
    const text = purchaseDisclosure(desktop).join(" ");
    expect(text).toContain("$69.99 one-time");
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
    expect(t).toContain("$14.99/month");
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
    payment: { userId: "u1", event: "purchase", amountCents: 6999, createdAt: paidAt },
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
    expect(check({ alreadyRefundedCents: 6999 })).toBe("already_refunded");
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
    expect(refundableCents(1499, 0)).toBe(1499);
    expect(refundableCents(1499, 499)).toBe(1000);
    expect(refundableCents(1499, 2000)).toBe(0);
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
