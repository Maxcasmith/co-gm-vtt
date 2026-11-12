// End-to-end, in a real browser, across all three sites (web, api, payments) with the FAKE
// processor: a new customer signs up, buys Desktop, asks for a refund; a staff member approves it;
// access and the license are taken away. See playwright.config.ts for the servers it starts.
import { randomUUID } from "node:crypto";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import { expect, test, type Page } from "@playwright/test";
import { PORTS } from "./ports.ts";

const WEB = `http://localhost:${PORTS.web}`;
const PAYMENTS = `http://localhost:${PORTS.payments}`;
const API = `http://localhost:${PORTS.api}`;

const env = dotenv.config({ path: "../api/.env", quiet: true }).parsed ?? {};
const db = mysql.createPool({
  host: env.MYSQL_HOST ?? "localhost",
  port: Number(env.MYSQL_PORT ?? 3306),
  user: env.MYSQL_USER ?? "root",
  password: env.MYSQL_PASSWORD ?? "",
  database: "co_gm_vtt_test",
});
type Rows = mysql.RowDataPacket[];

const password = "e2e-password-123";
const customerEmail = `e2e-buyer-${randomUUID()}@test.local`;
const adminEmail = `e2e-admin-${randomUUID()}@test.local`;

test.afterAll(async () => {
  await db.query("DELETE FROM subscriptions WHERE user_id IN (SELECT id FROM users WHERE email = ?)", [customerEmail]);
  await db.query("DELETE rr FROM refund_requests rr JOIN payment_logs pl ON pl.id = rr.payment_log_id WHERE pl.email = ?", [customerEmail]);
  await db.query("DELETE FROM payment_logs WHERE email = ? AND refund_of_id IS NOT NULL", [customerEmail]);
  await db.query("DELETE FROM payment_logs WHERE email = ?", [customerEmail]);
  await db.query("DELETE FROM licenses WHERE email_address = ?", [customerEmail]);
  await db.query("DELETE FROM users WHERE email IN (?, ?)", [customerEmail, adminEmail]);
  await db.end();
});

/** One of the tome's index tabs (web account pages). */
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Account" }).getByRole("link", { name });

async function logIn(page: Page, email: string) {
  await page.goto(`${WEB}/login`);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Log In" }).click();
  await page.waitForURL(`${WEB}/profile`);
}

test("buy Desktop, request a refund, staff approves, access is removed, staff grants a role", async ({ page, browser, request }) => {
  // ── Prices on the web site come from the database ────────────────────────────────────────
  await page.goto(`${WEB}/products`);
  await expect(page.getByText("$69.95")).toBeVisible();
  await expect(page.getByText("$19.95")).toBeVisible();

  // ── Sign up (no card details on the web site any more) ───────────────────────────────────
  await page.getByRole("button", { name: "Buy License" }).click();
  await page.waitForURL(/\/signup/);
  await page.getByRole("button", { name: "Next" }).click();
  await page.locator('input[name="firstName"]').fill("Eve");
  await page.locator('input[name="lastName"]').fill("Tester");
  await page.locator('input[name="email"]').fill(customerEmail);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirmPassword"]').fill(password);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Complete Signup" }).click();

  // ── Payments: disclosure, consent boxes start unticked, button locked until ticked ──────
  await page.waitForURL(`${PAYMENTS}/purchase?product=desktop`);
  await expect(page.getByText("$69.95 one-time").first()).toBeVisible();
  await expect(page.getByText(/You will not be charged again/)).toBeVisible();
  const checkout = page.getByRole("button", { name: "Continue to secure checkout" });
  for (const box of await page.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
  await expect(checkout).toBeDisabled();
  await page.locator('input[name="acceptedTerms"]').check();
  await expect(checkout).toBeDisabled();
  await page.locator('input[name="waivedWithdrawal"]').check();
  await checkout.click();

  // ── Fake processor's checkout page → pay ─────────────────────────────────────────────────
  await page.waitForURL(/\/fake-checkout/);
  await expect(page.getByText("TEST MODE")).toBeVisible();
  await page.getByRole("button", { name: "Pay (fake)" }).click();
  await page.waitForURL(/\/success/);
  await expect(page.getByText("Your purchase is active.")).toBeVisible({ timeout: 20_000 });

  const [[customer]] = await db.query<Rows>("SELECT id FROM users WHERE email = ?", [customerEmail]);
  const [granted] = await db.query<Rows>("SELECT 1 FROM user_product WHERE userId = ?", [customer!.id]);
  expect(granted).toHaveLength(1);
  const [licenses] = await db.query<Rows>("SELECT * FROM licenses WHERE email_address = ? AND revoked_at IS NULL", [customerEmail]);
  expect(licenses).toHaveLength(1);

  // The payments pages are just the journey: no site header or navigation.
  await expect(page.locator("header")).toHaveCount(0);

  // ── Billing (web) → request a refund (payments) → back to Billing (web) ───────────────
  await page.goto(`${WEB}/profile`);
  await expect(tab(page, "Staff")).toHaveCount(0); // a customer sees no staff tools
  await tab(page, "Billing").click();
  await page.waitForURL(`${WEB}/profile/billing`);
  await expect(page.getByRole("cell", { name: "$69.95" })).toBeVisible();
  await page.getByRole("link", { name: "Request refund" }).click();
  await page.waitForURL(/\/refund\?payment=/);
  await page.locator('select[name="reason"]').selectOption("changed_mind");
  await page.locator('textarea[name="details"]').fill("Decided I prefer playing in the browser.");
  await page.getByRole("button", { name: "Send request" }).click();
  await page.waitForURL(`${WEB}/profile/billing`);
  await expect(page.getByText("Request pending")).toBeVisible();

  // ── Staff member (superadmin role) approves ──────────────────────────────────────────────
  const signup = await request.post(`${API}/api/auth/signup`, {
    headers: { Origin: WEB },
    data: { firstName: "Ada", lastName: "Admin", email: adminEmail, password },
  });
  expect(signup.ok()).toBe(true);
  await db.query("INSERT INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u, roles r WHERE u.email = ? AND r.code = 'superadmin'", [adminEmail]);

  const staff = await browser.newContext();
  const staffPage = await staff.newPage();
  await logIn(staffPage, adminEmail);
  await tab(staffPage, "Staff").click(); // Profile → Staff opens the first staff page: refunds
  await staffPage.waitForURL(`${WEB}/profile/staff/refunds`);
  const card = staffPage.getByTestId("refund-request").filter({ hasText: customerEmail });
  await expect(card).toContainText("Decided I prefer playing in the browser.");
  await card.getByRole("button", { name: "Approve & refund" }).click();
  await expect(card).toContainText("Approved");

  // ── Staff gives the customer the Support role on the Roles page ──────────────────────────
  await staffPage.getByRole("navigation", { name: "Staff pages" }).getByRole("link", { name: "Roles" }).click();
  await staffPage.waitForURL(`${WEB}/profile/staff/roles`);
  await staffPage.locator('input[name="email"]').fill(customerEmail);
  await staffPage.getByRole("button", { name: "Search" }).click();
  const account = staffPage.getByTestId("account").filter({ hasText: customerEmail });
  await expect(account).toContainText("No roles");
  await account.locator('select[name="role"]').selectOption("support");
  await account.getByRole("button", { name: "Grant" }).click();
  await expect(account.getByRole("button", { name: "Remove support" })).toBeVisible();
  await staff.close();

  // ── Customer sees the refund; access and license are gone ────────────────────────────────
  await page.goto(`${WEB}/profile/billing`);
  await expect(page.getByText("Request approved")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Refund" })).toBeVisible();
  const [stillGranted] = await db.query<Rows>("SELECT 1 FROM user_product WHERE userId = ?", [customer!.id]);
  expect(stillGranted).toHaveLength(0);
  const [live] = await db.query<Rows>("SELECT * FROM licenses WHERE email_address = ? AND revoked_at IS NULL", [customerEmail]);
  expect(live).toHaveLength(0);

  // The new role shows up straight away: a Staff tab with just the pages support may use.
  await page.goto(`${WEB}/profile`);
  await tab(page, "Staff").click();
  await page.waitForURL(`${WEB}/profile/staff/refunds`);
  const staffLinks = page.getByRole("navigation", { name: "Staff pages" }).getByRole("link");
  await expect(staffLinks).toHaveText(["Refund requests", "Payment logs"]); // support can't manage roles, prices or codes
});

test("the purchase page asks a logged-out visitor to log in", async ({ page }) => {
  await page.goto(`${PAYMENTS}/purchase?product=cloud`);
  await expect(page.getByText("Please log in")).toBeVisible();
});

test("an expired login is refreshed quietly — no 'please log in', no blank page", async ({ page, request, context }) => {
  const email = `e2e-expiry-${randomUUID()}@test.local`;
  await request.post(`${API}/api/auth/signup`, { headers: { Origin: WEB }, data: { firstName: "Exp", lastName: "Iry", email, password } });
  await page.goto(`${WEB}/login`);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Log In" }).click();
  await page.waitForURL(`${WEB}/profile`);
  await page.waitForLoadState("networkidle"); // let Profile finish its own requests first

  // Swap the access token for one that has expired, as happens after 15 minutes.
  const access = (await context.cookies()).find(c => c.name === "access_token")!;
  await context.addCookies([{ ...access, value: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4IiwiZXhwIjoxfQ.expired" }]);

  const refreshes: string[] = [];
  page.on("request", r => { if (r.url().endsWith("/api/auth/refresh")) refreshes.push(r.url()); });
  await page.goto(`${WEB}/profile/billing`);
  await expect(page.getByRole("heading", { name: "Billing" })).toBeVisible();
  expect(refreshes).toHaveLength(1); // several requests expired together, one shared refresh

  await db.query("DELETE FROM users WHERE email = ?", [email]);
});

test("Cloud subscription: pause, resume, cancel and undo from web Billing", async ({ page, request }) => {
  const email = `e2e-sub-${randomUUID()}@test.local`;
  await request.post(`${API}/api/auth/signup`, { headers: { Origin: WEB }, data: { firstName: "Sub", lastName: "Scriber", email, password } });
  await logIn(page, email);

  // Buy Cloud: the renewal consent box is required for a subscription.
  await page.goto(`${PAYMENTS}/purchase?product=cloud`);
  await page.locator('input[name="acceptedTerms"]').check();
  await page.locator('input[name="acknowledgedRenewal"]').check();
  await page.getByRole("button", { name: "Continue to secure checkout" }).click();
  await page.waitForURL(/fake-checkout/);
  await page.getByRole("button", { name: "Pay (fake)" }).click();
  await page.waitForURL(/success/);

  await page.goto(`${WEB}/profile/billing`);
  const card = page.getByTestId("subscription");
  await expect(card).toContainText(/Active — renews on/);

  // Pause: confirm step first, then paused with access until the paid month ends.
  await card.getByRole("button", { name: "Pause subscription" }).click();
  await expect(card).toContainText("Pausing stops all future charges.");
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card).toContainText(/Paused — no further charges\. You keep access until/);

  // Resume inside the paid month: nothing charged today.
  await card.getByRole("button", { name: "Resume subscription" }).click();
  await expect(card).toContainText("Nothing is charged today.");
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card).toContainText(/Active — renews on/);

  // Cancel, then change your mind.
  await card.getByRole("button", { name: "Cancel subscription" }).click();
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card).toContainText(/Cancelled — no further charges/);
  await card.getByRole("button", { name: "Keep my subscription" }).click();
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card).toContainText(/Active — renews on/);

  // Still only the one purchase: none of that charged anything.
  const [rows] = await db.query<Rows>("SELECT event FROM payment_logs WHERE email = ?", [email]);
  expect(rows.map(r => r.event)).toEqual(["purchase"]);

  await db.query("DELETE FROM subscriptions WHERE user_id = (SELECT id FROM users WHERE email = ?)", [email]);
  await db.query("DELETE FROM payment_logs WHERE email = ?", [email]);
  await db.query("DELETE FROM users WHERE email = ?", [email]);
});

test("promo code: a superadmin creates one on web, a buyer applies it and pays the discounted price", async ({ page, browser, request }) => {
  const adminMail = `e2e-codes-${randomUUID()}@test.local`;
  const buyerMail = `e2e-coded-${randomUUID()}@test.local`;
  const code = `E2E${randomUUID().slice(0, 8).toUpperCase()}`;
  for (const email of [adminMail, buyerMail]) {
    await request.post(`${API}/api/auth/signup`, { headers: { Origin: WEB }, data: { firstName: "Code", lastName: "Tester", email, password } });
  }
  await db.query("INSERT INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u, roles r WHERE u.email = ? AND r.code = 'superadmin'", [adminMail]);

  // Superadmin: Staff → Promo codes → 20% off Cloud, first 2 months.
  const admin = await browser.newContext();
  const adminPage = await admin.newPage();
  await logIn(adminPage, adminMail);
  await adminPage.goto(`${WEB}/profile/staff/discounts`);
  await adminPage.getByLabel("Code", { exact: true }).fill(code);
  await adminPage.getByLabel("Percent", { exact: true }).fill("20");
  await adminPage.getByLabel("Works on").selectOption("cloud");
  await adminPage.getByLabel("On subscriptions, lasts").selectOption("repeating");
  await adminPage.getByLabel("Months", { exact: true }).fill("2");
  await adminPage.getByRole("button", { name: "Create code" }).click();
  await expect(adminPage.getByTestId(`discount-${code}`)).toContainText("First 2 months");
  await admin.close();

  // Buyer: a wrong code says why; the real one rewords the price and the consent, which must be ticked again.
  await logIn(page, buyerMail);
  await page.goto(`${PAYMENTS}/purchase?product=cloud`);
  await page.locator('input[name="acceptedTerms"]').check();
  await page.locator('input[name="promo"]').fill("NOTACODE");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("alert")).toHaveText("That code isn't valid.");
  await page.locator('input[name="promo"]').fill(code.toLowerCase());
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("$15.96/month for the first 2 months, then $19.95/month").first()).toBeVisible();
  await expect(page.locator('input[name="acceptedTerms"]')).not.toBeChecked();
  await page.locator('input[name="acceptedTerms"]').check();
  await page.locator('input[name="acknowledgedRenewal"]').check();
  await page.getByRole("button", { name: "Continue to secure checkout" }).click();
  await page.waitForURL(/fake-checkout/);
  await page.getByRole("button", { name: "Pay (fake)" }).click();
  await page.waitForURL(/success/);

  const [rows] = await db.query<Rows>("SELECT amount_cents, discount_code FROM payment_logs WHERE email = ?", [buyerMail]);
  expect(rows).toEqual([{ amount_cents: 1596, discount_code: code }]);

  await db.query("DELETE FROM subscriptions WHERE user_id = (SELECT id FROM users WHERE email = ?)", [buyerMail]);
  await db.query("DELETE FROM payment_logs WHERE email = ?", [buyerMail]);
  await db.query("DELETE FROM discounts WHERE code = ?", [code]);
  await db.query("DELETE FROM users WHERE email IN (?, ?)", [adminMail, buyerMail]);
});
