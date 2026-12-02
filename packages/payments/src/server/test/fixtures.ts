// Shared setup for integration tests: a real MySQL pool on co_gm_vtt_test, a FakeGateway, a
// movable clock, and a stand-in for "who is logged in" (the x-test-user header) that reads the
// same users/roles tables the api would.
import { randomUUID } from "node:crypto";
import type { Request } from "express";
import type mysql from "mysql2/promise";
import { createApp } from "@/server/app.ts";
import { createPool } from "@/server/db.ts";
import { FakeGateway } from "@/server/fakeGateway.ts";
import type { Identity } from "@/server/identity.ts";

export const PUBLIC_URL = "http://payments.test";
export const WEB_URL = "http://web.test";

export function setup() {
  const pool = createPool({
    host: process.env.MYSQL_HOST || "localhost",
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    database: "co_gm_vtt_test",
  });
  const gateway = new FakeGateway(PUBLIC_URL);
  const clock = { now: new Date() };
  const app = createApp({
    pool,
    gateway,
    config: { publicUrl: PUBLIC_URL, webUrl: WEB_URL },
    now: () => clock.now,
    identify: (req) => identifyFromHeader(pool, req),
    allowedOrigins: [PUBLIC_URL, WEB_URL],
  });
  return { pool, gateway, clock, app };
}

async function identifyFromHeader(pool: mysql.Pool, req: Request): Promise<Identity | null> {
  const id = req.header("x-test-user");
  if (!id) return null;
  const [[user]] = await pool.query<mysql.RowDataPacket[]>("SELECT * FROM users WHERE id = ?", [id]);
  if (!user) return null;
  const [products] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT p.code FROM user_product up JOIN products p ON p.id = up.productId WHERE up.userId = ?", [id]);
  const [permissions] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT DISTINCT p.code FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
     JOIN permissions p ON p.id = rp.permission_id WHERE ur.user_id = ?`, [id]);
  return {
    id, email: user.email, firstName: user.firstName, lastName: user.lastName,
    products: products.map(r => r.code), permissions: permissions.map(r => r.code),
  };
}

/** A fresh account, optionally holding roles ('superadmin', 'support'). */
export async function createUser(pool: mysql.Pool, roles: string[] = []): Promise<{ id: string; email: string }> {
  const id = randomUUID();
  const email = `pay-${id}@test.local`;
  await pool.query("INSERT INTO users (id, email, firstName, lastName) VALUES (?, ?, 'Test', 'Buyer')", [id, email]);
  for (const role of roles) {
    await pool.query("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = ?", [id, role]);
  }
  return { id, email };
}

/** Wipe everything tests created (payments rows first: they reference users). */
export async function cleanup(pool: mysql.Pool): Promise<void> {
  await pool.query("DELETE FROM price_change_notices");
  await pool.query("DELETE FROM price_changes");
  // Price-change tests apply new prices: put the seeded ones back.
  await pool.query("UPDATE products SET price_cents = 1995 WHERE code = 'cloud'");
  await pool.query("UPDATE products SET price_cents = 6995 WHERE code = 'desktop'");
  await pool.query("DELETE FROM subscriptions");
  await pool.query("DELETE FROM refund_requests");
  await pool.query("DELETE FROM credit_ledger");
  await pool.query("DELETE FROM credit_accounts");
  await pool.query("DELETE FROM payment_logs WHERE refund_of_id IS NOT NULL");
  await pool.query("DELETE FROM payment_logs");
  await pool.query("DELETE FROM discounts");
  await pool.query("DELETE FROM licenses WHERE email_address LIKE 'pay-%@test.local'");
  await pool.query("DELETE FROM users WHERE email LIKE 'pay-%@test.local'");
}
