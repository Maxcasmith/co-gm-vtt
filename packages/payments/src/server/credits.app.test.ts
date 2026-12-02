// Integration tests for credits: packs bought and refunded, and the Cloud subscription's monthly allowance.
// Real HTTP routes + real MySQL (co_gm_vtt_test) + the fake processor. Reset first with `pnpm --filter payments test:db`.
import type mysql from "mysql2/promise";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAKE_SIGNATURE } from "./fakeGateway.ts";
import type { GatewayEvent } from "./gateway.ts";
import { clearOpenCheckouts } from "./purchases.ts";
import { expireLapsedSubscriptions } from "./subscriptions.ts";
import { cleanup, createUser, PUBLIC_URL, setup } from "./test/fixtures.ts";

const { pool, gateway, clock, app } = setup();
type Rows = mysql.RowDataPacket[];

const as = (userId: string) => ({
  get: (url: string) => request(app).get(url).set("x-test-user", userId),
  post: (url: string, body: object = {}) => request(app).post(url).set("x-test-user", userId).set("Origin", PUBLIC_URL).send(body),
});
const webhook = (event: GatewayEvent) =>
  request(app).post("/webhooks/stripe").set("stripe-signature", FAKE_SIGNATURE).set("Content-Type", "application/json").send(JSON.stringify(event));

async function buy(userId: string, productCode: string) {
  const consents = productCode === "cloud" ? { acceptedTerms: true, acknowledgedRenewal: true } : { acceptedTerms: true, waivedWithdrawal: true };
  const res = await as(userId).post("/api/checkout", { productCode, consents });
  expect(res.status).toBe(200);
  const session = new URL(res.body.url).searchParams.get("session")!;
  expect((await as(userId).post(`/api/fake/checkout/${session}/pay`)).status).toBe(200);
}
async function balance(userId: string) {
  return (await as(userId).get("/api/billing")).body.credits as { allowance: number; purchased: number; total: number };
}
async function payments(userId: string) {
  const [rows] = await pool.query<Rows>("SELECT * FROM payment_logs WHERE user_id = ? ORDER BY created_at, event", [userId]);
  return rows;
}
/** What the api does when a game's model call is charged: take from the allowance first, then bought credits. */
async function spend(userId: string, credits: number) {
  await pool.query(
    `UPDATE credit_accounts SET purchased_milli = purchased_milli - GREATEST(0, ? - allowance_milli),
       allowance_milli = GREATEST(0, allowance_milli - ?) WHERE user_id = ?`,
    [credits * 1000, credits * 1000, userId]);
}
async function approveRefundOf(userId: string, paymentId: string) {
  const req = await as(userId).post("/api/refunds", { paymentLogId: paymentId, reason: "changed_mind", details: "Didn't end up playing." });
  if (!req.ok) return req;
  const admin = await createUser(pool, ["superadmin"]);
  return as(admin.id).post(`/api/admin/refunds/${req.body.id}/decision`, { decision: "approve" });
}

beforeEach(() => {
  clock.now = new Date();
  gateway.sessions.clear();
  gateway.refunds.length = 0;
  gateway.subscriptions.clear();
  clearOpenCheckouts();
});
afterEach(() => cleanup(pool));
afterAll(() => pool.end());

describe("credit packs", () => {
  it("start at zero, and each pack adds its credits — bought as often as you like, granting no product", async () => {
    const user = await createUser(pool);
    expect(await balance(user.id)).toEqual({ allowance: 0, purchased: 0, total: 0 });
    await buy(user.id, "credits_5");
    await buy(user.id, "credits_10");
    expect(await balance(user.id)).toEqual({ allowance: 0, purchased: 1500, total: 1500 });
    const [owned] = await pool.query<Rows>("SELECT 1 FROM user_product WHERE userId = ?", [user.id]);
    expect(owned).toHaveLength(0);
  });
  it("a webhook delivered twice adds the credits once", async () => {
    const user = await createUser(pool);
    const event: GatewayEvent = { kind: "purchase", eventId: "evt_pack_dup", userId: user.id, productCode: "credits_5", email: user.email, amountCents: 500, taxCents: 0, currency: "usd", paymentRef: "fake_pi_dup", subscriptionId: null, discountId: null };
    await webhook(event);
    await webhook(event);
    expect((await balance(user.id)).purchased).toBe(500);
  });
  it("an unused pack refunds in full and takes the credits back", async () => {
    const user = await createUser(pool);
    await buy(user.id, "credits_10");
    const [payment] = await payments(user.id);
    expect((await approveRefundOf(user.id, payment!.id)).status).toBe(200);
    expect(gateway.refunds).toMatchObject([{ amountCents: 1000 }]);
    expect(await balance(user.id)).toEqual({ allowance: 0, purchased: 0, total: 0 });
  });
  it("a part-used pack refunds only the unused credits", async () => {
    const user = await createUser(pool);
    await buy(user.id, "credits_10");
    await spend(user.id, 300);
    const [payment] = await payments(user.id);
    expect((await approveRefundOf(user.id, payment!.id)).status).toBe(200);
    expect(gateway.refunds).toMatchObject([{ amountCents: 700 }]);
    expect((await balance(user.id)).purchased).toBe(0);
  });
  it("a fully used pack can't be refunded", async () => {
    const user = await createUser(pool);
    await buy(user.id, "credits_5");
    await spend(user.id, 500);
    const [payment] = await payments(user.id);
    const res = await approveRefundOf(user.id, payment!.id);
    expect(res.body.code).toBe("credits_used");
    expect(gateway.refunds).toHaveLength(0);
  });
});

describe("the Cloud allowance", () => {
  const subscriptionId = async (userId: string) =>
    ((await pool.query<Rows>("SELECT stripe_subscription_id FROM subscriptions WHERE user_id = ?", [userId]))[0][0]!).stripe_subscription_id as string;

  it("subscribing gives the month's allowance, spent before bought credits", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    await buy(user.id, "credits_5");
    expect(await balance(user.id)).toEqual({ allowance: 1500, purchased: 500, total: 2000 });
    await spend(user.id, 1600);
    expect(await balance(user.id)).toEqual({ allowance: 0, purchased: 400, total: 400 });
  });
  it("a renewal resets the allowance — what's left doesn't roll over", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    await spend(user.id, 200);
    const sub = await subscriptionId(user.id);
    await webhook({ kind: "renewal", eventId: "evt_allow_1", subscriptionId: sub, amountCents: 1995, taxCents: 0, currency: "usd", paymentRef: "fake_in_a1", paidUntil: new Date().toISOString() });
    expect((await balance(user.id)).allowance).toBe(1500);
  });
  it("goes when access ends: subscription ended, or a paused month runs out — bought credits stay", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    await buy(user.id, "credits_5");
    await webhook({ kind: "subscription_ended", eventId: "evt_allow_end", subscriptionId: await subscriptionId(user.id) });
    expect(await balance(user.id)).toEqual({ allowance: 0, purchased: 500, total: 500 });

    const other = await createUser(pool);
    await buy(other.id, "cloud");
    expect((await as(other.id).post("/api/billing/subscription", { action: "pause" })).status).toBe(200);
    const [[row]] = await pool.query<Rows>("SELECT paid_until FROM subscriptions WHERE user_id = ?", [other.id]);
    clock.now = new Date(row!.paid_until.getTime() + 60_000);
    await expireLapsedSubscriptions({ pool, now: () => clock.now });
    expect((await balance(other.id)).allowance).toBe(0);
  });
  it("every change is in the ledger, and the ledger adds up to the balance", async () => {
    const user = await createUser(pool);
    await buy(user.id, "cloud");
    await buy(user.id, "credits_10");
    const [[sum]] = await pool.query<Rows>(
      "SELECT SUM(delta_allowance_milli) AS a, SUM(delta_purchased_milli) AS p FROM credit_ledger WHERE user_id = ?", [user.id]);
    expect({ a: Number(sum!.a), p: Number(sum!.p) }).toEqual({ a: 1_500_000, p: 1_000_000 });
  });
});
