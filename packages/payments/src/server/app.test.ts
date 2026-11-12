// Integration tests: real HTTP routes + real MySQL (co_gm_vtt_test) + the fake processor.
// Reset the database first with `pnpm --filter payments test:db`.
import { addDays } from "shared";
import type mysql from "mysql2/promise";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAKE_SIGNATURE } from "./fakeGateway.ts";
import type { GatewayEvent } from "./gateway.ts";
import { clearOpenCheckouts } from "./purchases.ts";
import { cleanup, createUser, PUBLIC_URL, setup, WEB_URL } from "./test/fixtures.ts";

const { pool, gateway, clock, app } = setup();
type Rows = mysql.RowDataPacket[];

const CLOUD_CONSENTS = { acceptedTerms: true, acknowledgedRenewal: true };
const DESKTOP_CONSENTS = { acceptedTerms: true, waivedWithdrawal: true };

const as = (userId: string) => ({
  get: (url: string) => request(app).get(url).set("x-test-user", userId),
  post: (url: string, body: object = {}) => request(app).post(url).set("x-test-user", userId).set("Origin", PUBLIC_URL).send(body),
});
const webhook = (event: GatewayEvent, signature = FAKE_SIGNATURE) =>
  request(app).post("/webhooks/stripe").set("stripe-signature", signature).set("Content-Type", "application/json").send(JSON.stringify(event));

/** Start + "pay" a checkout through the same pages a customer clicks. Returns the session id. */
async function buy(userId: string, productCode: "cloud" | "desktop") {
  const consents = productCode === "cloud" ? CLOUD_CONSENTS : DESKTOP_CONSENTS;
  const res = await as(userId).post("/api/checkout", { productCode, consents });
  expect(res.status).toBe(200);
  const session = new URL(res.body.url).searchParams.get("session")!;
  expect((await as(userId).post(`/api/fake/checkout/${session}/pay`)).status).toBe(200);
  return session;
}
async function owned(userId: string): Promise<string[]> {
  const [rows] = await pool.query<Rows>("SELECT p.code FROM user_product up JOIN products p ON p.id = up.productId WHERE up.userId = ?", [userId]);
  return rows.map(r => r.code);
}
async function logs(userId: string) {
  const [rows] = await pool.query<Rows>("SELECT * FROM payment_logs WHERE user_id = ? ORDER BY created_at, event", [userId]);
  return rows;
}
async function liveLicenses(email: string) {
  const [rows] = await pool.query<Rows>("SELECT * FROM licenses WHERE email_address = ? AND revoked_at IS NULL", [email]);
  return rows;
}
async function requestRefundFor(userId: string, reason = "changed_mind") {
  const [payment] = await logs(userId);
  const res = await as(userId).post("/api/refunds", { paymentLogId: payment!.id, reason, details: "Not for me after all, sorry." });
  return { res, paymentId: payment!.id as string };
}

beforeEach(() => {
  clock.now = new Date();
  gateway.sessions.clear();
  gateway.refunds.length = 0;
  gateway.cancelledSubscriptions.length = 0;
  clearOpenCheckouts();
});
afterEach(() => cleanup(pool));
afterAll(() => pool.end());

describe("prices", () => {
  it("come from the database, with disclosures and consent wording", async () => {
    const res = await request(app).get("/api/products");
    const byCode = Object.fromEntries(res.body.products.map((p: { code: string }) => [p.code, p]));
    expect(byCode.cloud).toMatchObject({ priceCents: 1499, billingInterval: "month" });
    expect(byCode.desktop).toMatchObject({ priceCents: 6999, billingInterval: null });
    expect(byCode.cloud.disclosure.join(" ")).toContain("$14.99/month");
    expect(byCode.cloud.consents.map((c: { key: string }) => c.key)).toEqual(["acceptedTerms", "acknowledgedRenewal"]);
  });
});

describe("checkout", () => {
  it("requires being logged in", async () => {
    expect((await request(app).post("/api/checkout").set("Origin", PUBLIC_URL).send({ productCode: "cloud" })).status).toBe(401);
  });
  it("refuses without the required consents, and creates no checkout", async () => {
    const user = await createUser(pool);
    const res = await as(user.id).post("/api/checkout", { productCode: "cloud", consents: { acceptedTerms: true } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("consent_required");
    expect(gateway.sessions.size).toBe(0);
  });
  it("charges the database price no matter what the browser sends", async () => {
    const user = await createUser(pool);
    const res = await as(user.id).post("/api/checkout", { productCode: "cloud", consents: CLOUD_CONSENTS, priceCents: 1, amount: 1 });
    const session = gateway.sessions.get(new URL(res.body.url).searchParams.get("session")!)!;
    expect(session.product.priceCents).toBe(1499);
  });
  it("clicking buy twice hands back the same checkout (can only be paid once)", async () => {
    const user = await createUser(pool);
    const a = await as(user.id).post("/api/checkout", { productCode: "desktop", consents: DESKTOP_CONSENTS });
    const b = await as(user.id).post("/api/checkout", { productCode: "desktop", consents: DESKTOP_CONSENTS });
    expect(b.body.url).toBe(a.body.url);
    expect(gateway.sessions.size).toBe(1);
  });
  it("refuses unknown products", async () => {
    const user = await createUser(pool);
    expect((await as(user.id).post("/api/checkout", { productCode: "gold", consents: CLOUD_CONSENTS })).status).toBe(404);
  });
  it("refuses a product that isn't priced", async () => {
    const user = await createUser(pool);
    await pool.query("UPDATE products SET price_cents = NULL WHERE code = 'desktop'");
    try {
      const res = await as(user.id).post("/api/checkout", { productCode: "desktop", consents: DESKTOP_CONSENTS });
      expect(res.body.code).toBe("not_priced");
    } finally {
      await pool.query("UPDATE products SET price_cents = 6999 WHERE code = 'desktop'");
    }
  });
  it("blocks requests from other websites (CSRF)", async () => {
    const user = await createUser(pool);
    const res = await request(app).post("/api/checkout").set("x-test-user", user.id).set("Origin", "http://evil.test")
      .send({ productCode: "cloud", consents: CLOUD_CONSENTS });
    expect(res.status).toBe(403);
  });
});

describe("after payment", () => {
  it("Desktop: logs the purchase, grants access and issues a license", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    const [log] = await logs(user.id);
    expect(log).toMatchObject({ event: "purchase", amount_cents: 6999, currency: "usd", email: user.email });
    expect(await owned(user.id)).toEqual(["desktop"]);
    expect(await liveLicenses(user.email)).toHaveLength(1);
  });
  it("Cloud: logs the purchase with its subscription and grants access", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    const [log] = await logs(user.id);
    expect(log).toMatchObject({ event: "purchase", amount_cents: 1499 });
    expect(log!.stripe_subscription_id).toMatch(/^fake_sub_/);
    expect(await owned(user.id)).toEqual(["cloud"]);
  });
  it("can't buy what you already own", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    const res = await as(user.id).post("/api/checkout", { productCode: "desktop", consents: DESKTOP_CONSENTS });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("already_owned");
  });
  it("a paid-twice duplicate is logged, refunded automatically, and access is kept", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    const duplicate: GatewayEvent = {
      kind: "purchase", eventId: "evt_dup", userId: user.id, productCode: "desktop", email: user.email,
      amountCents: 6999, taxCents: 0, currency: "usd", paymentRef: "fake_pi_dup", subscriptionId: null,
    };
    expect((await webhook(duplicate)).body.outcome).toBe("duplicate_purchase_refunded");
    expect(gateway.refunds).toMatchObject([{ paymentRef: "fake_pi_dup", amountCents: 6999, keepAccess: true }]);
    expect((await logs(user.id)).map(l => l.event).sort()).toEqual(["purchase", "purchase", "refund"]);
    expect(await owned(user.id)).toEqual(["desktop"]);
    expect(await liveLicenses(user.email)).toHaveLength(1);
  });
  it("a duplicate subscription is refunded and cancelled without cutting off the real one", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    const dup: GatewayEvent = {
      kind: "purchase", eventId: "evt_dup_sub", userId: user.id, productCode: "cloud", email: user.email,
      amountCents: 1499, taxCents: 0, currency: "usd", paymentRef: "fake_in_dup", subscriptionId: "fake_sub_dup",
    };
    await webhook(dup);
    expect(gateway.cancelledSubscriptions).toEqual(["fake_sub_dup"]);
    // Stripe then reports the duplicate subscription ended — access must stay.
    await webhook({ kind: "subscription_ended", eventId: "evt_end_dup", subscriptionId: "fake_sub_dup" });
    expect(await owned(user.id)).toEqual(["cloud"]);
  });
});

describe("webhooks", () => {
  const purchaseFor = (userId: string, email: string, eventId = "evt_once"): GatewayEvent => ({
    kind: "purchase", eventId, userId, productCode: "desktop", email, amountCents: 6999, taxCents: 1167, currency: "usd",
    paymentRef: `fake_pi_${eventId}`, subscriptionId: null,
  });
  it("the same event delivered twice is logged and granted once", async () => {
    const user = await createUser(pool);
    expect((await webhook(purchaseFor(user.id, user.email))).body.outcome).toBe("processed");
    expect((await webhook(purchaseFor(user.id, user.email))).body.outcome).toBe("duplicate");
    expect(await logs(user.id)).toHaveLength(1);
    expect(await liveLicenses(user.email)).toHaveLength(1);
  });
  it("records tax separately", async () => {
    const user = await createUser(pool);
    await webhook(purchaseFor(user.id, user.email));
    expect((await logs(user.id))[0]).toMatchObject({ amount_cents: 6999, tax_cents: 1167 });
  });
  it("an unsigned or forged webhook changes nothing", async () => {
    const user = await createUser(pool);
    expect((await webhook(purchaseFor(user.id, user.email), "forged")).status).toBe(400);
    expect((await request(app).post("/webhooks/stripe").send(JSON.stringify(purchaseFor(user.id, user.email)))).status).toBe(400);
    expect(await logs(user.id)).toHaveLength(0);
    expect(await owned(user.id)).toEqual([]);
  });
  it("renewals are logged against the subscription, at the amount actually charged", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    const sub = (await logs(user.id))[0]!.stripe_subscription_id;
    await webhook({ kind: "renewal", eventId: "evt_renew_1", subscriptionId: sub, amountCents: 1499, taxCents: 250, currency: "usd", paymentRef: "fake_in_r1" });
    expect((await logs(user.id)).map(l => l.event)).toEqual(["purchase", "renewal"]);
  });
  it("a price change never rewrites history, and new checkouts use the new price", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    await pool.query("UPDATE products SET price_cents = 9999 WHERE code = 'desktop'");
    try {
      expect((await logs(user.id))[0]!.amount_cents).toBe(6999);
      const other = await createUser(pool);
      const res = await as(other.id).post("/api/checkout", { productCode: "desktop", consents: DESKTOP_CONSENTS });
      expect(gateway.sessions.get(new URL(res.body.url).searchParams.get("session")!)!.product.priceCents).toBe(9999);
    } finally {
      await pool.query("UPDATE products SET price_cents = 6999 WHERE code = 'desktop'");
    }
  });
  it("cancelling (end of paid period) removes Cloud access", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    const sub = (await logs(user.id))[0]!.stripe_subscription_id;
    await as(user.id).post(`/api/fake/subscriptions/${sub}/end`);
    expect(await owned(user.id)).toEqual([]);
  });
  it("a refund made in the processor's dashboard is logged and removes access", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    const ref = (await logs(user.id))[0]!.stripe_payment_ref;
    await webhook({ kind: "refunded", eventId: "evt_dash", refundId: "re_dash", paymentRef: ref, amountCents: 6999, currency: "usd", keepAccess: false });
    expect((await logs(user.id)).map(l => l.event)).toEqual(["purchase", "refund"]);
    expect(await owned(user.id)).toEqual([]);
    expect(await liveLicenses(user.email)).toHaveLength(0);
  });
});

describe("refund requests (customer)", () => {
  it("can be filed for your own payment", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    expect((await requestRefundFor(user.id)).res.status).toBe(201);
  });
  it("can't be filed for someone else's payment", async () => {
    const owner = await createUser(pool);
    const stranger = await createUser(pool);
    await buy(owner.id, "desktop");
    const [payment] = await logs(owner.id);
    const res = await as(stranger.id).post("/api/refunds", { paymentLogId: payment!.id, reason: "changed_mind", details: "Give me their money please" });
    expect(res.status).toBe(404);
  });
  it("only one open request per payment", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    await requestRefundFor(user.id);
    const second = await requestRefundFor(user.id);
    expect(second.res.status).toBe(409);
  });
  it("two requests at the same instant: exactly one gets in", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    const [payment] = await logs(user.id);
    const body = { paymentLogId: payment!.id, reason: "changed_mind", details: "Not for me after all, sorry." };
    const results = await Promise.all([as(user.id).post("/api/refunds", body), as(user.id).post("/api/refunds", body)]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
  });
  it("closes after 14 days, except for product faults", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    clock.now = addDays(new Date(), 15);
    const late = await requestRefundFor(user.id);
    expect(late.res.body.code).toBe("window_closed");
    expect((await requestRefundFor(user.id, "product_fault")).res.status).toBe(201);
  });
  it("billing shows the window, refundable amount and request status", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    await requestRefundFor(user.id);
    const res = await as(user.id).get("/api/billing");
    expect(res.body.payments[0]).toMatchObject({ event: "purchase", refundableCents: 6999, canRequestRefund: false, refundRequest: { status: "pending" } });
    expect(res.body.payments[0].refundWindowEndsAt).toBeTruthy();
  });
});

describe("refund review (staff, permission-guarded)", () => {
  async function pendingRequest() {
    const customer = await createUser(pool);
    await buy(customer.id, "desktop");
    const { res } = await requestRefundFor(customer.id);
    return { customer, requestId: res.body.id as string };
  }

  it("a customer without permissions can't see or decide refunds", async () => {
    const { customer, requestId } = await pendingRequest();
    expect((await as(customer.id).get("/api/admin/refunds")).status).toBe(403);
    expect((await as(customer.id).post(`/api/admin/refunds/${requestId}/decision`, { decision: "approve" })).status).toBe(403);
    expect((await as(customer.id).get("/api/admin/payments")).status).toBe(403);
  });
  it("support can view requests and logs but not send money back", async () => {
    const { requestId } = await pendingRequest();
    const support = await createUser(pool, ["support"]);
    expect((await as(support.id).get("/api/admin/refunds")).status).toBe(200);
    expect((await as(support.id).get("/api/admin/payments")).status).toBe(200);
    expect((await as(support.id).post(`/api/admin/refunds/${requestId}/decision`, { decision: "approve" })).status).toBe(403);
    expect(gateway.refunds).toHaveLength(0);
  });
  it("superadmin approves: full refund, logged, access and license revoked", async () => {
    const { customer, requestId } = await pendingRequest();
    const admin = await createUser(pool, ["superadmin"]);
    expect((await as(admin.id).post(`/api/admin/refunds/${requestId}/decision`, { decision: "approve" })).status).toBe(200);
    expect(gateway.refunds).toMatchObject([{ amountCents: 6999, keepAccess: false }]);
    expect((await logs(customer.id)).map(l => l.event)).toEqual(["purchase", "refund"]);
    expect(await owned(customer.id)).toEqual([]);
    expect(await liveLicenses(customer.email)).toHaveLength(0);
    const [[req]] = await pool.query<Rows>("SELECT status, decided_by FROM refund_requests WHERE id = ?", [requestId]);
    expect(req).toMatchObject({ status: "approved", decided_by: admin.id });
  });
  it("approving twice pays out once", async () => {
    const { requestId } = await pendingRequest();
    const admin = await createUser(pool, ["superadmin"]);
    const results = await Promise.all([
      as(admin.id).post(`/api/admin/refunds/${requestId}/decision`, { decision: "approve" }),
      as(admin.id).post(`/api/admin/refunds/${requestId}/decision`, { decision: "approve" }),
    ]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(gateway.refunds).toHaveLength(1);
  });
  it("if the processor refuses the refund, nothing changes and the request stays pending", async () => {
    const { customer, requestId } = await pendingRequest();
    const admin = await createUser(pool, ["superadmin"]);
    gateway.failNextRefund = true;
    expect((await as(admin.id).post(`/api/admin/refunds/${requestId}/decision`, { decision: "approve" })).status).toBe(500);
    expect((await logs(customer.id)).map(l => l.event)).toEqual(["purchase"]);
    expect(await owned(customer.id)).toEqual(["desktop"]);
    const [[req]] = await pool.query<Rows>("SELECT status FROM refund_requests WHERE id = ?", [requestId]);
    expect(req!.status).toBe("pending");
  });
  it("denying needs a reason, which the customer then sees", async () => {
    const { customer, requestId } = await pendingRequest();
    const admin = await createUser(pool, ["superadmin"]);
    expect((await as(admin.id).post(`/api/admin/refunds/${requestId}/decision`, { decision: "deny" })).body.code).toBe("note_required");
    await as(admin.id).post(`/api/admin/refunds/${requestId}/decision`, { decision: "deny", note: "Used for 3 months" });
    const billing = await as(customer.id).get("/api/billing");
    expect(billing.body.payments[0].refundRequest).toMatchObject({ status: "denied", decisionNote: "Used for 3 months" });
    expect(await owned(customer.id)).toEqual(["desktop"]);
  });
  it("approving a Cloud refund ends the subscription now and removes access", async () => {
    const customer = await createUser(pool);
    await buy(customer.id, "cloud");
    const { res } = await requestRefundFor(customer.id);
    const admin = await createUser(pool, ["superadmin"]);
    await as(admin.id).post(`/api/admin/refunds/${res.body.id}/decision`, { decision: "approve" });
    const sub = (await logs(customer.id))[0]!.stripe_subscription_id;
    expect(gateway.cancelledSubscriptions).toEqual([sub]);
    expect(await owned(customer.id)).toEqual([]);
  });
  it("removing a role takes effect on the very next request", async () => {
    const admin = await createUser(pool, ["support"]);
    expect((await as(admin.id).get("/api/admin/refunds")).status).toBe(200);
    await pool.query("DELETE FROM user_roles WHERE user_id = ?", [admin.id]);
    expect((await as(admin.id).get("/api/admin/refunds")).status).toBe(403);
  });
  it("permissions add up across roles", async () => {
    const both = await createUser(pool, ["support", "superadmin"]);
    const me = await as(both.id).get("/api/me");
    expect(me.body.permissions.sort()).toEqual(["payments.logs.view", "payments.refunds.decide", "payments.refunds.view", "roles.manage"]);
  });
});

describe("record keeping", () => {
  it("deleting an account keeps its payment records (tax law), with the email", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    await pool.query("DELETE FROM users WHERE id = ?", [user.id]);
    const [rows] = await pool.query<Rows>("SELECT user_id, email FROM payment_logs WHERE email = ?", [user.email]);
    expect(rows).toEqual([{ user_id: null, email: user.email }]);
  });
  it("no card data is ever stored (no card columns anywhere in our payment tables)", async () => {
    const [cols] = await pool.query<Rows>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'co_gm_vtt_test' AND table_name IN ('payment_logs', 'refund_requests', 'products', 'users')`);
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) expect(String(c.column_name ?? c.COLUMN_NAME)).not.toMatch(/card|cvc|cvv|pan|expiry/i);
  });
  it("a payment can't be deleted while a refund or request points at it", async () => {
    const user = await createUser(pool);
    await buy(user.id, "desktop");
    const { paymentId } = await requestRefundFor(user.id);
    await expect(pool.query("DELETE FROM payment_logs WHERE id = ?", [paymentId])).rejects.toThrow();
  });
});

describe("role management (roles.manage)", () => {
  const rolesOf = async (userId: string) => {
    const [rows] = await pool.query<Rows>("SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.code", [userId]);
    return rows.map(r => r.code);
  };

  it("only roles.manage holders can see or change roles", async () => {
    const support = await createUser(pool, ["support"]);
    const target = await createUser(pool);
    expect((await as(support.id).get("/api/admin/roles")).status).toBe(403);
    expect((await as(support.id).get("/api/admin/accounts?email=pay-")).status).toBe(403);
    expect((await as(support.id).post(`/api/admin/accounts/${target.id}/roles`, { action: "grant", roleCode: "superadmin" })).status).toBe(403);
    expect(await rolesOf(target.id)).toEqual([]);
  });
  it("lists roles with their permissions", async () => {
    const admin = await createUser(pool, ["superadmin"]);
    const res = await as(admin.id).get("/api/admin/roles");
    const support = res.body.roles.find((r: { code: string }) => r.code === "support");
    expect(support.permissions).toEqual(["payments.logs.view", "payments.refunds.view"]);
  });
  it("finds accounts by part of their email, with their roles", async () => {
    const admin = await createUser(pool, ["superadmin"]);
    const target = await createUser(pool, ["support"]);
    const res = await as(admin.id).get(`/api/admin/accounts?email=${target.id.slice(0, 8)}`);
    expect(res.body.accounts).toEqual([{ id: target.id, email: target.email, name: "Test Buyer", roles: ["support"] }]);
  });
  it("search needs at least 2 characters, and % is matched literally (not 'everyone')", async () => {
    const admin = await createUser(pool, ["superadmin"]);
    expect((await as(admin.id).get("/api/admin/accounts?email=p")).status).toBe(400);
    expect((await as(admin.id).get("/api/admin/accounts?email=%25%25")).body.accounts).toEqual([]);
  });
  it("grants and revokes, effective on the account's next request", async () => {
    const admin = await createUser(pool, ["superadmin"]);
    const target = await createUser(pool);
    expect((await as(target.id).get("/api/admin/refunds")).status).toBe(403);

    const granted = await as(admin.id).post(`/api/admin/accounts/${target.id}/roles`, { action: "grant", roleCode: "support" });
    expect(granted.body.account.roles).toEqual(["support"]);
    expect((await as(target.id).get("/api/admin/refunds")).status).toBe(200);

    await as(admin.id).post(`/api/admin/accounts/${target.id}/roles`, { action: "revoke", roleCode: "support" });
    expect(await rolesOf(target.id)).toEqual([]);
    expect((await as(target.id).get("/api/admin/refunds")).status).toBe(403);
  });
  it("refuses unknown roles, double grants and revoking what isn't held", async () => {
    const admin = await createUser(pool, ["superadmin"]);
    const target = await createUser(pool, ["support"]);
    const post = (body: object) => as(admin.id).post(`/api/admin/accounts/${target.id}/roles`, body);
    expect((await post({ action: "grant", roleCode: "god" })).body.code).toBe("unknown_role");
    expect((await post({ action: "grant", roleCode: "support" })).body.code).toBe("already_has_role");
    expect((await post({ action: "revoke", roleCode: "superadmin" })).body.code).toBe("missing_role");
    expect((await post({ action: "nuke", roleCode: "support" })).body.code).toBe("invalid_action");
    expect((await as(admin.id).post("/api/admin/accounts/nobody/roles", { action: "grant", roleCode: "support" })).status).toBe(404);
  });
  it("you can't remove your own superadmin", async () => {
    const admin = await createUser(pool, ["superadmin"]);
    await createUser(pool, ["superadmin"]); // not the last one — the self rule alone blocks it
    const res = await as(admin.id).post(`/api/admin/accounts/${admin.id}/roles`, { action: "revoke", roleCode: "superadmin" });
    expect(res.body.code).toBe("self_superadmin");
    expect(await rolesOf(admin.id)).toEqual(["superadmin"]);
  });
  it("two superadmins removing each other at the same moment: one survives", async () => {
    // Clear other superadmins (e.g. the seeded one) for this test, restore after.
    const [others] = await pool.query<Rows>("SELECT ur.user_id, ur.role_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'");
    await pool.query("DELETE ur FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'");
    try {
      const a = await createUser(pool, ["superadmin"]);
      const b = await createUser(pool, ["superadmin"]);
      const results = await Promise.all([
        as(a.id).post(`/api/admin/accounts/${b.id}/roles`, { action: "revoke", roleCode: "superadmin" }),
        as(b.id).post(`/api/admin/accounts/${a.id}/roles`, { action: "revoke", roleCode: "superadmin" }),
      ]);
      const codes = results.map(r => r.status === 200 ? "ok" : r.body.code).sort();
      // One succeeds; the other is refused (now the last superadmin, or no longer a superadmin at all).
      expect(codes).toContain("ok");
      expect(codes.filter(c => c !== "ok")[0]).toMatch(/^(last_superadmin|FORBIDDEN)$/);
      const [count] = await pool.query<Rows>("SELECT COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = 'superadmin'");
      expect(Number(count[0]!.n)).toBe(1);
    } finally {
      for (const o of others) await pool.query("INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)", [o.user_id, o.role_id]);
    }
  });
});

describe("the web site calls billing and staff endpoints", () => {
  it("gets credentialed CORS; other websites get none", async () => {
    const user = await createUser(pool);
    const ours = await request(app).get("/api/billing").set("x-test-user", user.id).set("Origin", WEB_URL);
    expect(ours.status).toBe(200);
    expect(ours.headers["access-control-allow-origin"]).toBe(WEB_URL);
    expect(ours.headers["access-control-allow-credentials"]).toBe("true");
    const theirs = await request(app).get("/api/billing").set("x-test-user", user.id).set("Origin", "http://evil.test");
    expect(theirs.headers["access-control-allow-origin"]).toBeUndefined();
  });
  it("may post from the web site (e.g. a staff decision), but not from another website", async () => {
    const admin = await createUser(pool, ["superadmin"]);
    const target = await createUser(pool);
    const fromWeb = await request(app).post(`/api/admin/accounts/${target.id}/roles`).set("x-test-user", admin.id).set("Origin", WEB_URL)
      .send({ action: "grant", roleCode: "support" });
    expect(fromWeb.status).toBe(200);
    const fromEvil = await request(app).post(`/api/admin/accounts/${target.id}/roles`).set("x-test-user", admin.id).set("Origin", "http://evil.test")
      .send({ action: "revoke", roleCode: "support" });
    expect(fromEvil.status).toBe(403);
  });
  it("manage subscription returns to the web site's Billing page", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    const res = await as(user.id).post("/api/billing/manage");
    expect(new URL(res.body.url).searchParams.get("return")).toBe(`${WEB_URL}/profile/billing`);
  });
});
