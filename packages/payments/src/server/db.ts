// Every SQL statement the payments service runs is in this file, so the whole data footprint can
// be reviewed in one place. Tables are created by migrations in /db (see db/RULES.md).
//
// Functions take `Db`, which is either the pool or a connection inside a transaction, so the same
// query can run standalone or as part of withTransaction().
import { randomBytes, randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import { MILLI_PER_CREDIT, wholeCredits, type CreditBalance, type ProductCode } from "shared";
import type { Discount, DiscountDraft, ProductForSale, RefundReason, ScheduledPrice, SubscriptionStatus } from "./rules.ts";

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
    credits: r.credits,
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
  productCode: ProductCode;
  productName: string;
  /** The product's credits (a pack's size), or null. */
  productCredits: number | null;
  event: "purchase" | "renewal" | "refund";
  amountCents: number;
  taxCents: number;
  currency: string;
  refundOfId: string | null;
  stripePaymentRef: string | null;
  stripeSubscriptionId: string | null;
  /** Purchases: the promo code used (a snapshot), or null. */
  discountCode: string | null;
  createdAt: Date;
}

const PAYMENT_SELECT = `
  SELECT pl.*, p.code AS product_code, p.name AS product_name, p.credits AS product_credits
  FROM payment_logs pl JOIN products p ON p.id = pl.product_id`;

function toPayment(r: mysql.RowDataPacket): PaymentLog {
  return {
    id: r.id,
    userId: r.user_id,
    email: r.email,
    productId: r.product_id,
    productCode: r.product_code,
    productName: r.product_name,
    productCredits: r.product_credits,
    event: r.event,
    amountCents: r.amount_cents,
    taxCents: r.tax_cents,
    currency: r.currency,
    refundOfId: r.refund_of_id,
    stripePaymentRef: r.stripe_payment_ref,
    stripeSubscriptionId: r.stripe_subscription_id,
    discountCode: r.discount_code,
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
  /** Purchases only: the promo code used. */
  discount?: { id: string; code: string } | null;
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
         refund_of_id, stripe_event_id, stripe_payment_ref, stripe_subscription_id, discount_id, discount_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, log.userId, log.email, log.productId, log.event, log.amountCents, log.taxCents, log.currency.toLowerCase(),
        log.refundOfId, log.stripeEventId, log.stripePaymentRef, log.stripeSubscriptionId, log.discount?.id ?? null, log.discount?.code ?? null],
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

// ── Subscriptions (state of each Cloud subscription; history stays in payment_logs) ──────────

export interface Subscription {
  id: string;
  userId: string | null;
  productId: string;
  stripeSubscriptionId: string;
  status: SubscriptionStatus;
  /** End of the last month paid for. */
  paidUntil: Date;
  pausedAt: Date | null;
}

function toSubscription(r: mysql.RowDataPacket): Subscription {
  return {
    id: r.id,
    userId: r.user_id,
    productId: r.product_id,
    stripeSubscriptionId: r.stripe_subscription_id,
    status: r.status,
    paidUntil: r.paid_until,
    pausedAt: r.paused_at,
  };
}

export async function insertSubscription(db: Db, sub: { userId: string; productId: string; stripeSubscriptionId: string; paidUntil: Date }): Promise<void> {
  await db.query(
    "INSERT INTO subscriptions (id, user_id, product_id, stripe_subscription_id, paid_until) VALUES (?, ?, ?, ?, ?)",
    [randomUUID(), sub.userId, sub.productId, sub.stripeSubscriptionId, sub.paidUntil],
  );
}

export async function getSubscriptionByStripeId(db: Db, stripeSubscriptionId: string, { lock = false } = {}): Promise<Subscription | null> {
  const [rows] = await db.query<Rows>(`SELECT * FROM subscriptions WHERE stripe_subscription_id = ?${lock ? " FOR UPDATE" : ""}`, [stripeSubscriptionId]);
  return rows[0] ? toSubscription(rows[0]) : null;
}

/**
 * The customer's subscription to show / act on: their newest one. `live` = skip ended ones (what
 * actions and the card-update page apply to).
 */
export async function getLatestSubscription(db: Db, userId: string, { live = false, lock = false } = {}): Promise<Subscription | null> {
  const [rows] = await db.query<Rows>(
    `SELECT * FROM subscriptions WHERE user_id = ?${live ? " AND status <> 'ended'" : ""} ORDER BY created_at DESC, id DESC LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [userId],
  );
  return rows[0] ? toSubscription(rows[0]) : null;
}

export async function updateSubscription(
  db: Db,
  id: string,
  changes: { status?: SubscriptionStatus; paidUntil?: Date; pausedAt?: Date | null },
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (changes.status !== undefined) { sets.push("status = ?"); values.push(changes.status); }
  if (changes.paidUntil !== undefined) { sets.push("paid_until = ?"); values.push(changes.paidUntil); }
  if (changes.pausedAt !== undefined) { sets.push("paused_at = ?"); values.push(changes.pausedAt); }
  if (!sets.length) return;
  await db.query(`UPDATE subscriptions SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
}

/** Paused or cancelling subscriptions whose paid month is over — their access must go. */
export async function listLapsedSubscriptions(db: Db, now: Date): Promise<Subscription[]> {
  const [rows] = await db.query<Rows>(
    "SELECT * FROM subscriptions WHERE status IN ('paused', 'cancelling') AND paid_until < ?",
    [now],
  );
  return rows.map(toSubscription);
}

export async function getProductById(db: Db, id: string): Promise<ProductForSale | null> {
  const [rows] = await db.query<Rows>("SELECT * FROM products WHERE id = ?", [id]);
  return rows[0] ? toProduct(rows[0]) : null;
}

/** Every product, priced or not, for the admin panel. */
export async function listProducts(db: Db): Promise<ProductForSale[]> {
  const [rows] = await db.query<Rows>("SELECT * FROM products ORDER BY name");
  return rows.map(toProduct);
}

/** Lock a product's row: price changes for one product are booked / applied one at a time. */
export async function lockProduct(db: Db, id: string): Promise<ProductForSale | null> {
  const [rows] = await db.query<Rows>("SELECT * FROM products WHERE id = ? FOR UPDATE", [id]);
  return rows[0] ? toProduct(rows[0]) : null;
}

export async function setProductPrice(db: Db, id: string, priceCents: number): Promise<void> {
  await db.query("UPDATE products SET price_cents = ? WHERE id = ?", [priceCents, id]);
}

/** Every subscription that isn't over: these move to a new price and are told about it. */
export async function listLiveSubscriptions(db: Db, productId: string): Promise<(Subscription & { email: string | null })[]> {
  const [rows] = await db.query<Rows>(
    `SELECT s.*, u.email FROM subscriptions s LEFT JOIN users u ON u.id = s.user_id
     WHERE s.product_id = ? AND s.status <> 'ended'`,
    [productId],
  );
  return rows.map(r => ({ ...toSubscription(r), email: r.email }));
}

// ── Price changes (booked for a date; see rules.ts "Price changes") ──────────────────────────

export interface PriceChange extends ScheduledPrice {
  id: string;
  productId: string;
  oldPriceCents: number;
  createdAt: Date;
  cancelledAt: Date | null;
  appliedAt: Date | null;
  /** How many subscribers must be told, and how many have been. */
  noticesTotal: number;
  noticesSent: number;
}

const PRICE_CHANGE_SELECT = `
  SELECT pc.*,
    (SELECT COUNT(*) FROM price_change_notices n WHERE n.price_change_id = pc.id) AS notices_total,
    (SELECT COUNT(*) FROM price_change_notices n WHERE n.price_change_id = pc.id AND n.sent_at IS NOT NULL) AS notices_sent
  FROM price_changes pc`;

function toPriceChange(r: mysql.RowDataPacket): PriceChange {
  return {
    id: r.id,
    productId: r.product_id,
    oldPriceCents: r.old_price_cents,
    priceCents: r.price_cents,
    effectiveAt: r.effective_at,
    createdAt: r.created_at,
    cancelledAt: r.cancelled_at,
    appliedAt: r.applied_at,
    noticesTotal: Number(r.notices_total),
    noticesSent: Number(r.notices_sent),
  };
}

export async function insertPriceChange(
  db: Db,
  change: { productId: string; oldPriceCents: number; priceCents: number; effectiveAt: Date; createdBy: string },
): Promise<string> {
  const id = randomUUID();
  await db.query(
    "INSERT INTO price_changes (id, product_id, old_price_cents, price_cents, effective_at, created_by) VALUES (?, ?, ?, ?, ?, ?)",
    [id, change.productId, change.oldPriceCents, change.priceCents, change.effectiveAt, change.createdBy],
  );
  return id;
}

/** The booked (not applied, not cancelled) change for a product, if any. */
export async function getPendingPriceChange(db: Db, productId: string): Promise<PriceChange | null> {
  const [rows] = await db.query<Rows>(
    `${PRICE_CHANGE_SELECT} WHERE pc.product_id = ? AND pc.applied_at IS NULL AND pc.cancelled_at IS NULL LIMIT 1`,
    [productId],
  );
  return rows[0] ? toPriceChange(rows[0]) : null;
}

export async function getPriceChange(db: Db, id: string, { lock = false } = {}): Promise<PriceChange | null> {
  const [rows] = await db.query<Rows>(`${PRICE_CHANGE_SELECT} WHERE pc.id = ?${lock ? " FOR UPDATE" : ""}`, [id]);
  return rows[0] ? toPriceChange(rows[0]) : null;
}

/** Newest first, for the admin panel's history. */
export async function listPriceChanges(db: Db, limit = 100): Promise<PriceChange[]> {
  const [rows] = await db.query<Rows>(`${PRICE_CHANGE_SELECT} ORDER BY pc.created_at DESC LIMIT ?`, [limit]);
  return rows.map(toPriceChange);
}

/** Booked changes whose date has come. */
export async function listDuePriceChanges(db: Db, now: Date): Promise<PriceChange[]> {
  const [rows] = await db.query<Rows>(
    `${PRICE_CHANGE_SELECT} WHERE pc.applied_at IS NULL AND pc.cancelled_at IS NULL AND pc.effective_at <= ?`,
    [now],
  );
  return rows.map(toPriceChange);
}

export async function markPriceChange(db: Db, id: string, field: "applied_at" | "cancelled_at", at: Date): Promise<void> {
  await db.query(`UPDATE price_changes SET ${field} = ? WHERE id = ?`, [at, id]);
}

/** One "tell this subscriber" row each; sent_at stays NULL until an email sender exists. */
export async function insertPriceChangeNotices(db: Db, priceChangeId: string, people: { userId: string | null; email: string }[]): Promise<void> {
  if (!people.length) return;
  await db.query(
    "INSERT IGNORE INTO price_change_notices (id, price_change_id, user_id, email) VALUES ?",
    [people.map(p => [randomUUID(), priceChangeId, p.userId, p.email])],
  );
}

// ── Discounts (promo codes) ──────────────────────────────────────────────────────────────────

function toDiscount(r: mysql.RowDataPacket): Discount {
  return {
    id: r.id,
    code: r.code,
    kind: r.kind,
    value: r.value,
    currency: r.currency,
    productId: r.product_id,
    duration: r.duration,
    durationMonths: r.duration_months,
    expiresAt: r.expires_at,
    maxUses: r.max_uses,
    active: Boolean(r.active),
    stripeCouponId: r.stripe_coupon_id,
  };
}

/** Matched case-insensitively: codes are stored uppercase, so the typed code is uppercased. */
export async function getDiscountByCode(db: Db, code: string): Promise<Discount | null> {
  const [rows] = await db.query<Rows>("SELECT * FROM discounts WHERE code = ?", [code.trim().toUpperCase()]);
  return rows[0] ? toDiscount(rows[0]) : null;
}

export async function getDiscount(db: Db, id: string): Promise<Discount | null> {
  const [rows] = await db.query<Rows>("SELECT * FROM discounts WHERE id = ?", [id]);
  return rows[0] ? toDiscount(rows[0]) : null;
}

/** How many paid purchases used this code. */
export async function countDiscountUses(db: Db, discountId: string): Promise<number> {
  const [rows] = await db.query<Rows>(
    "SELECT COUNT(*) AS uses FROM payment_logs WHERE discount_id = ? AND event = 'purchase'",
    [discountId],
  );
  return Number(rows[0]!.uses);
}

export async function listDiscounts(db: Db): Promise<(Discount & { uses: number; createdAt: Date })[]> {
  const [rows] = await db.query<Rows>(
    `SELECT d.*, (SELECT COUNT(*) FROM payment_logs pl WHERE pl.discount_id = d.id AND pl.event = 'purchase') AS uses
     FROM discounts d ORDER BY d.created_at DESC`,
  );
  return rows.map(r => ({ ...toDiscount(r), uses: Number(r.uses), createdAt: r.created_at }));
}

/** Returns 'duplicate' if the code is taken (the UNIQUE key decides, not a racy check first). */
export async function insertDiscount(
  db: Db,
  d: DiscountDraft & { stripeCouponId: string; createdBy: string },
): Promise<{ status: "inserted"; id: string } | { status: "duplicate" }> {
  const id = randomUUID();
  try {
    await db.query(
      `INSERT INTO discounts (id, code, kind, value, currency, product_id, duration, duration_months, expires_at, max_uses,
         stripe_coupon_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, d.code, d.kind, d.value, d.currency, d.productId, d.duration, d.durationMonths, d.expiresAt, d.maxUses, d.stripeCouponId, d.createdBy],
    );
    return { status: "inserted", id };
  } catch (error) {
    if ((error as { code?: string }).code === "ER_DUP_ENTRY") return { status: "duplicate" };
    throw error;
  }
}

export async function deactivateDiscount(db: Db, id: string): Promise<void> {
  await db.query("UPDATE discounts SET active = FALSE WHERE id = ?", [id]);
}

export async function codeTaken(db: Db, code: string): Promise<boolean> {
  const [rows] = await db.query<Rows>("SELECT 1 FROM discounts WHERE code = ?", [code]);
  return rows.length > 0;
}

/** A cancelled change: nobody still waiting to hear about it needs to. */
export async function deleteUnsentNotices(db: Db, priceChangeId: string): Promise<void> {
  await db.query("DELETE FROM price_change_notices WHERE price_change_id = ? AND sent_at IS NULL", [priceChangeId]);
}

export async function countUnsentNotices(db: Db): Promise<number> {
  const [rows] = await db.query<Rows>("SELECT COUNT(*) AS n FROM price_change_notices WHERE sent_at IS NULL");
  return Number(rows[0]!.n);
}

// ── Credits ──────────────────────────────────────────────────────────────────────────────────
// Balances in millicredits (shared credits.ts). The api charges model calls against the same rows
// (packages/api/src/credits.ts); here: packs bought and refunded, and the Cloud allowance. Every change
// is a credit_ledger row plus the running total in credit_accounts, in the caller's transaction.

export type CreditKind = "purchase" | "refund" | "allowance_reset";

/** Lock (creating if needed) the account's credit row until the transaction ends. */
export async function lockCredits(db: Db, userId: string): Promise<{ allowanceMilli: number; purchasedMilli: number }> {
  await db.query("INSERT IGNORE INTO credit_accounts (id, user_id) VALUES (?, ?)", [randomUUID(), userId]);
  const [rows] = await db.query<Rows>(
    "SELECT allowance_milli, purchased_milli FROM credit_accounts WHERE user_id = ? FOR UPDATE", [userId]);
  return { allowanceMilli: Number(rows[0]!.allowance_milli), purchasedMilli: Number(rows[0]!.purchased_milli) };
}

/** Change an account's credits and write the ledger row. Call with lockCredits held. */
export async function changeCredits(
  db: Db,
  change: { userId: string; kind: CreditKind; allowanceMilli?: number; purchasedMilli?: number; paymentLogId?: string | null },
): Promise<void> {
  const allowance = change.allowanceMilli ?? 0;
  const purchased = change.purchasedMilli ?? 0;
  if (!allowance && !purchased) return;
  await db.query(
    "UPDATE credit_accounts SET allowance_milli = allowance_milli + ?, purchased_milli = purchased_milli + ? WHERE user_id = ?",
    [allowance, purchased, change.userId]);
  await db.query(
    `INSERT INTO credit_ledger (id, user_id, kind, delta_allowance_milli, delta_purchased_milli, payment_log_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [randomUUID(), change.userId, change.kind, allowance, purchased, change.paymentLogId ?? null]);
}

/** Set the monthly allowance to `credits` (whatever was left of last month's is dropped, never rolled over). */
export async function setAllowance(db: Db, userId: string, credits: number, paymentLogId: string | null = null): Promise<void> {
  const { allowanceMilli } = await lockCredits(db, userId);
  await changeCredits(db, { userId, kind: "allowance_reset", allowanceMilli: credits * MILLI_PER_CREDIT - allowanceMilli, paymentLogId });
}

/** Credits already taken back by refunds of this pack purchase. */
export async function refundedCreditsFor(db: Db, paymentLogId: string): Promise<number> {
  const [rows] = await db.query<Rows>(
    "SELECT COALESCE(SUM(-delta_purchased_milli), 0) AS total FROM credit_ledger WHERE payment_log_id = ? AND kind = 'refund'",
    [paymentLogId]);
  return Number(rows[0]!.total) / MILLI_PER_CREDIT;
}

export async function getCreditBalance(db: Db, userId: string): Promise<CreditBalance> {
  const [rows] = await db.query<Rows>("SELECT allowance_milli, purchased_milli FROM credit_accounts WHERE user_id = ?", [userId]);
  const allowance = Number(rows[0]?.allowance_milli ?? 0);
  const purchased = Number(rows[0]?.purchased_milli ?? 0);
  return { allowance: wholeCredits(allowance), purchased: wholeCredits(purchased), total: wholeCredits(allowance + purchased) };
}
