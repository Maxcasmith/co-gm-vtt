// Unit tests for the credit-pack rules in rules.ts: buying packs again, their consent and disclosure wording,
// and refunding only what's unused.
import { addDays } from "shared";
import { describe, expect, it } from "vitest";
import {
  checkCanPurchase, checkRefundRequest, consentText, creditPackRefund, purchaseDisclosure, requiredConsents,
  type ProductForSale, type RefundRequestInput,
} from "./rules.ts";

const pack: ProductForSale = { id: "p3", code: "credits_10", name: "1,000 credits", priceCents: 1000, currency: "usd", billingInterval: null, active: true, credits: 1000 };
const code = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

describe("buying credit packs", () => {
  it("can be bought again and again", () => expect(code(checkCanPurchase(pack, ["credits_10", "cloud"]))).toBe("ok"));
  it("still refuses an unpriced pack", () => expect(code(checkCanPurchase({ ...pack, priceCents: null }, []))).toBe("not_priced"));
  it("needs terms + the withdrawal waiver, never a renewal box", () => {
    expect(requiredConsents(pack)).toEqual(["acceptedTerms", "waivedWithdrawal"]);
  });
  it("the waiver speaks of the AI balance, not a download", () => {
    const text = consentText(pack).waivedWithdrawal;
    expect(text).toContain("added to my account");
    expect(text).toContain("Unused balance can still be refunded");
  });
  it("says the balance never expires and is one-time, with the unused-balance refund", () => {
    const lines = purchaseDisclosure(pack).join(" ");
    expect(lines).toContain("one-time payment");
    expect(lines).toContain("never expires");
    expect(lines).toContain("haven't used");
  });
});

describe("refunding credit packs", () => {
  const unused = { paidCents: 1000, alreadyRefundedCents: 0, credits: 1000, alreadyRefundedCredits: 0 };

  it("refunds the whole pack when none of it is used", () => {
    expect(creditPackRefund(unused, 1000)).toEqual({ credits: 1000, cents: 1000 });
  });
  it("refunds only what's left of the balance", () => {
    expect(creditPackRefund(unused, 400.7)).toEqual({ credits: 400, cents: 400 });
  });
  it("never refunds more than the pack, even with a bigger balance", () => {
    expect(creditPackRefund(unused, 5000)).toEqual({ credits: 1000, cents: 1000 });
  });
  it("nothing back once the balance is spent or overdrawn", () => {
    expect(creditPackRefund(unused, 0)).toEqual({ credits: 0, cents: 0 });
    expect(creditPackRefund(unused, -12)).toEqual({ credits: 0, cents: 0 });
  });
  it("counts what was already refunded from this pack", () => {
    expect(creditPackRefund({ ...unused, alreadyRefundedCents: 600, alreadyRefundedCredits: 600 }, 1000)).toEqual({ credits: 400, cents: 400 });
  });
  it("rounds the money down, so it never pays out more than the share", () => {
    expect(creditPackRefund({ paidCents: 500, alreadyRefundedCents: 0, credits: 300, alreadyRefundedCredits: 0 }, 1)).toEqual({ credits: 1, cents: 1 });
  });

  const paidAt = new Date("2026-11-01T12:00:00Z");
  const base: RefundRequestInput = {
    payment: { userId: "u1", event: "purchase", amountCents: 1000, createdAt: paidAt },
    requesterId: "u1",
    reason: "changed_mind",
    details: "Didn't end up playing.",
    now: addDays(paidAt, 3),
    alreadyRefundedCents: 0,
    hasOpenRequest: false,
    refundableCredits: 500,
  };
  it("accepts a request while some credits are unused", () => expect(code(checkRefundRequest(base))).toBe("ok"));
  it("refuses once every credit from it is used", () => expect(code(checkRefundRequest({ ...base, refundableCredits: 0 }))).toBe("credits_used"));
  it("after 14 days only for a fault", () => {
    expect(code(checkRefundRequest({ ...base, now: addDays(paidAt, 20) }))).toBe("window_closed");
    expect(code(checkRefundRequest({ ...base, now: addDays(paidAt, 20), reason: "product_fault" }))).toBe("ok");
  });
});
