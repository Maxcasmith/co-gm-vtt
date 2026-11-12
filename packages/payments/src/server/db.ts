// Every SQL statement the payments service runs is in this file, so the whole data footprint can
// be reviewed in one place. Tables are created by migrations in /db (see db/RULES.md).
//
// Functions take `Db`, which is either the pool or a connection inside a transaction, so the same
// query can run standalone or as part of withTransaction().
import { randomBytes, randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import type { ProductForSale, RefundReason } from "./rules.ts";

export type Db = mysql.Pool | mysql.PoolConnection;

export function createPool(config: mysql.PoolOptions): mysql.Pool {
  // dateStrings off: DATETIME columns come back as JS Dates (in the server's local zone).
  return mysql.createPool({ ...config, waitForConnections: true, connectionLimit: 10 });
}

/**
 * Run `work` in one DB transaction: everything commits together or nothing does. Used wherever a
 * money record and an access change must never get out of step (log a purchase AND grant access).
 */
export async function withTransaction<T>(pool: mysql.Pool, work: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

type Rows = mysql.RowDataPacket[];

// ── Products ─────────────────────────────────────────────────────────────────────────────────

function toProduct(r: mysql.RowDataPacket): ProductForSale {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    priceCents: r.price_cents,
    currency: r.currency,
    billingInterval: r.billing_interval,
    active: Boolean(r.active),
  };
}

export async function getProductByCode(db: Db, code: string): Promise<ProductForSale | null> {
  const [rows] = await db.query<Rows>("SELECT * FROM products WHERE code = ?", [code]);
  return rows[0] ? toProduct(rows[0]) : null;
}

export async function listProductsForSale(db: Db): Promise<ProductForSale[]> {
  const [rows] = await db.query<Rows>(
    "SELECT * FROM products WHERE active = TRUE AND price_cents IS NOT NULL ORDER BY price_cents",
  );
  return rows.map(toProduct);
}

// ── Users & access ───────────────────────────────────────────────────────────────────────────

export async function getUser(db: Db, userId: string): Promise<{ id: string; email: string; name: string } | null> {
  const [rows] = await db.query<Rows>("SELECT id, email, firstName, lastName FROM users WHERE id = ?", [userId]);
  const r = rows[0];
  return r ? { id: r.id, email: r.email, name: `${r.firstName} ${r.lastName}`.trim() } : null;
}

/**
 * Lock one account's row until the transaction ends. Purchases for the same account are then
 * processed one at a time, so two payments arriving together can't both be treated as "first".
 */
export async function lockUser(db: Db, userId: string): Promise<boolean> {
  const [rows] = await db.query<Rows>("SELECT id FROM users WHERE id = ? FOR UPDATE", [userId]);
  return rows.length > 0;
}

export async function ownedProductCodes(db: Db, userId: string): Promise<string[]> {
  const [rows] = await db.query<Rows>(
    "SELECT p.code FROM user_product up JOIN products p ON p.id = up.productId WHERE up.userId = ?",
    [userId],
  );
  return rows.map(r => r.code);
}

export async function grantProduct(db: Db, userId: string, productId: string): Promise<void> {
  await db.query("INSERT IGNORE INTO user_product (userId, productId) VALUES (?, ?)", [userId, productId]);
}

export async function revokeProduct(db: Db, userId: string, productId: string): Promise<void> {
  await db.query("DELETE FROM user_product WHERE userId = ? AND productId = ?", [userId, productId]);
}

// Licenses are keyed by email (the desktop app has no account). One live license per email.
export async function createLicenseIfMissing(db: Db, name: string, email: string): Promise<void> {
  const [rows] = await db.query<Rows>(
    "SELECT id FROM licenses WHERE email_address = ? AND revoked_at IS NULL LIMIT 1",
    [email],
  );
  if (rows.length) return;
  // 16 random hex chars in groups of 4: ABCD-EF01-2345-6789. Same format the api always used.
  const code = randomBytes(8).toString("hex").toUpperCase().match(/.{4}/g)!.join("-");
  await db.query(
    "INSERT INTO licenses (id, name, email_address, license_code) VALUES (?, ?, ?, ?)",
    [randomUUID(), name, email, code],
  );
}

/** A revoked license stops working the next time the desktop app starts (it re-checks the DB). */
export async function revokeLicenses(db: Db, email: string): Promise<void> {
  await db.query("UPDATE licenses SET revoked_at = NOW() WHERE email_address = ? AND revoked_at IS NULL", [email]);
}

// ── Payment logs ─────────────────────────────────────────────────────────────────────────────

export interface PaymentLog {
  id: string;
  userId: string | null;
  email: string;
  productId: string;
  productCode: "cloud" | "desktop";
  productName: string;
  event: "purchase" | "renewal" | "refund";
  amountCents: number;
  taxCents: number;
  currency: string;
  refundOfId: string | null;
  stripePaymentRef: string | null;
  stripeSubscriptionId: string | null;
  createdAt: Date;
}

const PAYMENT_SELECT = `
  SELECT pl.*, p.code AS product_code, p.name AS product_name
  FROM payment_logs pl JOIN products p ON p.id = pl.product_id`;

function toPayment(r: mysql.RowDataPacket): PaymentLog {
  return {
    id: r.id,
    userId: r.user_id,
    email: r.email,
    productId: r.product_id,
    productCode: r.product_code,
    productName: r.product_name,
    event: r.event,
    amountCents: r.amount_cents,
    taxCents: r.tax_cents,
    currency: r.currency,
    refundOfId: r.refund_of_id,
    stripePaymentRef: r.stripe_payment_ref,
    stripeSubscriptionId: r.stripe_subscription_id,
    createdAt: r.created_at,
  };
}

export interface NewPaymentLog {
  userId: string | null;
  email: string;
  productId: string;
  event: "purchase" | "renewal" | "refund";
  amountCents: number;
  taxCents: number;
  currency: string;
  refundOfId: string | null;
  stripeEventId: string;
  stripePaymentRef: string | null;
  stripeSubscriptionId: string | null;
}

/**
 * Write one money movement. Returns 'duplicate' (and writes nothing) if this processor event was
 * already logged — the UNIQUE key on stripe_event_id is what makes webhook retries harmless.
 */
export async function insertPaymentLog(db: Db, log: NewPaymentLog): Promise<{ status: "inserted"; id: string } | { status: "duplicate" }> {
  const id = randomUUID();
  try {
    await db.query(
      `INSERT INTO payment_logs (id, user_id, email, product_id, event, amount_cents, tax_cents, currency,
         refund_of_id, stripe_event_id, stripe_payment_ref, stripe_subscription_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, log.userId, log.email, log.productId, log.event, log.amountCents, log.taxCents, log.currency.toLowerCase(),
        log.refundOfId, log.stripeEventId, log.stripePaymentRef, log.stripeSubscriptionId],
    );
    return { status: "inserted", id };
  } catch (error) {
    if ((error as { code?: string }).code === "ER_DUP_ENTRY") return { status: "duplicate" };
    throw error;
  }
}

export async function getPayment(db: Db, id: string, { lock = false } = {}): Promise<PaymentLog | null> {
  // FOR UPDATE: holds this row until the transaction ends, so two refund requests (or two
  // approvals) for the same payment are handled one after the other, never at the same time.
  const [rows] = await db.query<Rows>(`${PAYMENT_SELECT} WHERE pl.id = ?${lock ? " FOR UPDATE" : ""}`, [id]);
  return rows[0] ? toPayment(rows[0]) : null;
}

/** The first purchase that started this subscription (renewals and cancellations hang off it). */
export async function getSubscriptionPurchase(db: Db, subscriptionId: string): Promise<PaymentLog | null> {
  const [rows] = await db.query<Rows>(
    `${PAYMENT_SELECT} WHERE pl.stripe_subscription_id = ? AND pl.event = 'purchase' LIMIT 1`,
    [subscriptionId],
  );
  return rows[0] ? toPayment(rows[0]) : null;
}

export async function getPaymentByRef(db: Db, paymentRef: string): Promise<PaymentLog | null> {
  const [rows] = await db.query<Rows>(
    `${PAYMENT_SELECT} WHERE pl.stripe_payment_ref = ? AND pl.event IN ('purchase', 'renewal') LIMIT 1`,
    [paymentRef],
  );
  return rows[0] ? toPayment(rows[0]) : null;
}

export async function refundedCentsFor(db: Db, paymentLogId: string): Promise<number> {
  const [rows] = await db.query<Rows>(
    "SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payment_logs WHERE refund_of_id = ?",
    [paymentLogId],
  );
  return Number(rows[0]!.total);
}

/**
 * The customer's current subscription: their latest Cloud purchase whose money hasn't been fully
 * refunded. A subscription that was refunded (e.g. an accidental duplicate) is never "current".
 */
export async function currentSubscriptionId(db: Db, userId: string): Promise<string | null> {
  const [rows] = await db.query<Rows>(
    `SELECT pl.stripe_subscription_id AS sub FROM payment_logs pl
     WHERE pl.user_id = ? AND pl.event = 'purchase' AND pl.stripe_subscription_id IS NOT NULL
       AND pl.amount_cents > (SELECT COALESCE(SUM(r.amount_cents), 0) FROM payment_logs r WHERE r.refund_of_id = pl.id)
     ORDER BY pl.created_at DESC, pl.id DESC LIMIT 1`,
    [userId],
  );
  return rows[0]?.sub ?? null;
}

export async function listPaymentsForUser(db: Db, userId: string): Promise<PaymentLog[]> {
  const [rows] = await db.query<Rows>(`${PAYMENT_SELECT} WHERE pl.user_id = ? ORDER BY pl.created_at DESC`, [userId]);
  return rows.map(toPayment);
}

export async function listAllPayments(db: Db, limit = 500): Promise<PaymentLog[]> {
  const [rows] = await db.query<Rows>(`${PAYMENT_SELECT} ORDER BY pl.created_at DESC LIMIT ?`, [limit]);
  return rows.map(toPayment);
}

// ── Refund requests ──────────────────────────────────────────────────────────────────────────

export interface RefundRequest {
  id: string;
  userId: string | null;
  paymentLogId: string;
  reason: RefundReason;
  details: string;
  status: "pending" | "approved" | "denied";
  decidedBy: string | null;
  decisionNote: string | null;
  decidedAt: Date | null;
  createdAt: Date;
}

function toRefundRequest(r: mysql.RowDataPacket): RefundRequest {
  return {
    id: r.id,
    userId: r.user_id,
    paymentLogId: r.payment_log_id,
    reason: r.reason,
    details: r.details,
    status: r.status,
    decidedBy: r.decided_by,
    decisionNote: r.decision_note,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
  };
}

export async function hasOpenRefundRequest(db: Db, paymentLogId: string): Promise<boolean> {
  const [rows] = await db.query<Rows>(
    "SELECT 1 FROM refund_requests WHERE payment_log_id = ? AND status = 'pending' LIMIT 1",
    [paymentLogId],
  );
  return rows.length > 0;
}

export async function insertRefundRequest(db: Db, req: { userId: string; paymentLogId: string; reason: RefundReason; details: string }): Promise<string> {
  const id = randomUUID();
  await db.query(
    "INSERT INTO refund_requests (id, user_id, payment_log_id, reason, details) VALUES (?, ?, ?, ?, ?)",
    [id, req.userId, req.paymentLogId, req.reason, req.details.trim()],
  );
  return id;
}

export async function getRefundRequest(db: Db, id: string, { lock = false } = {}): Promise<RefundRequest | null> {
  const [rows] = await db.query<Rows>(`SELECT * FROM refund_requests WHERE id = ?${lock ? " FOR UPDATE" : ""}`, [id]);
  return rows[0] ? toRefundRequest(rows[0]) : null;
}

export async function recordRefundDecision(
  db: Db,
  id: string,
  decision: { status: "approved" | "denied"; decidedBy: string; note: string | null },
): Promise<void> {
  await db.query(
    "UPDATE refund_requests SET status = ?, decided_by = ?, decision_note = ?, decided_at = NOW() WHERE id = ? AND status = 'pending'",
    [decision.status, decision.decidedBy, decision.note, id],
  );
}

export async function listRefundRequestsForUser(db: Db, userId: string): Promise<RefundRequest[]> {
  const [rows] = await db.query<Rows>("SELECT * FROM refund_requests WHERE user_id = ? ORDER BY created_at DESC", [userId]);
  return rows.map(toRefundRequest);
}

/** Admin queue: every request with the payment it's about and who asked. Pending first. */
export async function listRefundRequestsForReview(db: Db): Promise<(RefundRequest & { payment: PaymentLog })[]> {
  const [rows] = await db.query<Rows>("SELECT * FROM refund_requests ORDER BY status = 'pending' DESC, created_at DESC LIMIT 500");
  const requests = rows.map(toRefundRequest);
  if (!requests.length) return [];
  const [paymentRows] = await db.query<Rows>(`${PAYMENT_SELECT} WHERE pl.id IN (?)`, [requests.map(r => r.paymentLogId)]);
  const payments = new Map(paymentRows.map(r => [r.id as string, toPayment(r)]));
  return requests.flatMap(r => {
    const payment = payments.get(r.paymentLogId);
    return payment ? [{ ...r, payment }] : [];
  });
}

// ── Roles & accounts (role management page) ──────────────────────────────────────────────────

export interface Role {
  id: string;
  code: string;
  name: string;
  /** Permission codes this role grants. */
  permissions: string[];
}

export async function listRoles(db: Db): Promise<Role[]> {
  const [rows] = await db.query<Rows>(
    `SELECT r.id, r.code, r.name, p.code AS permission
     FROM roles r
     LEFT JOIN role_permissions rp ON rp.role_id = r.id
     LEFT JOIN permissions p ON p.id = rp.permission_id
     ORDER BY r.code, p.code`,
  );
  const roles = new Map<string, Role>();
  for (const r of rows) {
    const role: Role = roles.get(r.id) ?? { id: r.id, code: r.code, name: r.name, permissions: [] };
    if (r.permission) role.permissions.push(r.permission);
    roles.set(r.id, role);
  }
  return [...roles.values()];
}

export interface Account {
  id: string;
  email: string;
  name: string;
  /** Role codes held. */
  roles: string[];
}

/** Accounts whose email contains `text` (case-insensitive), with their roles. At most 20. */
export async function searchAccounts(db: Db, text: string): Promise<Account[]> {
  // Escape LIKE wildcards so "%" or "_" in the search box match literally.
  const pattern = `%${text.replace(/[\\%_]/g, c => `\\${c}`)}%`;
  const [users] = await db.query<Rows>(
    "SELECT id, email, firstName, lastName FROM users WHERE email LIKE ? ORDER BY email LIMIT 20",
    [pattern],
  );
  return attachRoles(db, users);
}

export async function getAccount(db: Db, userId: string): Promise<Account | null> {
  const [users] = await db.query<Rows>("SELECT id, email, firstName, lastName FROM users WHERE id = ?", [userId]);
  return (await attachRoles(db, users))[0] ?? null;
}

async function attachRoles(db: Db, users: Rows): Promise<Account[]> {
  if (!users.length) return [];
  const [links] = await db.query<Rows>(
    "SELECT ur.user_id, r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id IN (?) ORDER BY r.code",
    [users.map(u => u.id)],
  );
  return users.map(u => ({
    id: u.id,
    email: u.email,
    name: `${u.firstName} ${u.lastName}`.trim(),
    roles: links.filter(l => l.user_id === u.id).map(l => l.code),
  }));
}

/**
 * Lock every holder of a role and count them. Inside a transaction this stops two admins
 * removing each other's superadmin at the same moment (both would otherwise see "2 left").
 */
export async function countRoleHoldersLocked(db: Db, roleCode: string): Promise<number> {
  const [rows] = await db.query<Rows>(
    "SELECT ur.user_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE r.code = ? FOR UPDATE",
    [roleCode],
  );
  return rows.length;
}

export async function grantRole(db: Db, userId: string, roleId: string): Promise<void> {
  await db.query("INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)", [userId, roleId]);
}

export async function revokeRole(db: Db, userId: string, roleId: string): Promise<void> {
  await db.query("DELETE FROM user_roles WHERE user_id = ? AND role_id = ?", [userId, roleId]);
}
