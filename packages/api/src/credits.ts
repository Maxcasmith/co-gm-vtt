// Pay-as-you-go AI credits (SaaS only). Every model call made for a game is charged to the game's owner
// (WorldMeta.ownerUserId) at its list price × CREDIT_MARKUP (shared credits.ts), from the account's monthly
// Cloud allowance first, then its bought credits. The payments service sells the credits and sets the allowance;
// both write the same credit_accounts / credit_ledger rows.
//
// The gate is per request (a socket event or an HTTP call — requestScope.ts tags each one with its campaign and a
// fresh CreditGate): the request's first model call checks the balance, and refuses with OutOfCreditsError when it's
// at or below zero. Calls after that in the same request go ahead even if they take the balance below zero, so a
// request is never cut off half way; the next request is refused until the owner tops up.
//
// Registered from index.ts with setBilling only when DEPLOY_TARGET=saas. Desktop never charges.
import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2';
import { usdToMillicredits, wholeCredits, type CreditBalance } from 'shared';
import { logError } from './logger.ts';
import { getDatabase } from './services/Database/Database.ts';
import { getWorldMeta } from './storage.ts';
import { lineCost, priceKey, type Price } from './usageReport.ts';
import { OutOfCreditsError, UnpricedModelError, type BillingHooks, type UsageLine } from './usage.ts';

const CACHE_MS = 5 * 60_000;
/** How long one balance check covers a request. Work a request leaves running (a session loop's timers inherit its
 * gate) is checked again after this, so it can't spend on forever past zero. */
const GATE_MS = 5 * 60_000;

// ── Prices ─────────────────────────────────────────────────────────────────────────────────

let prices: { at: number; byKey: Map<string, Price> } | null = null;

async function priceTable(): Promise<Map<string, Price>> {
  if (prices && Date.now() - prices.at < CACHE_MS) return prices.byKey;
  const [rows] = await getDatabase().query<RowDataPacket[]>('SELECT model_key, input_per_m, cached_per_m, output_per_m, per_image FROM model_prices');
  const byKey = new Map(rows.map((r): [string, Price] => [r.model_key, {
    input: Number(r.input_per_m),
    output: Number(r.output_per_m),
    ...(r.cached_per_m === null ? {} : { cached: Number(r.cached_per_m) }),
    ...(r.per_image === null ? {} : { image: Number(r.per_image) }),
  }]));
  prices = { at: Date.now(), byKey };
  return byKey;
}

/** A model's price. Image calls are logged with their size after a space ("gpt-image-2.5-flare 1024x640"). */
export async function priceOf(provider: string, model: string): Promise<Price | undefined> {
  const table = await priceTable();
  const key = priceKey({ provider, model });
  return table.get(key) ?? table.get(key.split(' ')[0]!);
}

/** Dollars a call cost us. An image model billed by tokens has no per-image price: its tokens are priced instead. */
export function callCost(line: UsageLine, price: Price | undefined): number | null {
  if (line.images && price?.image === undefined) {
    const { images: _images, ...tokens } = line;
    return lineCost(tokens, price);
  }
  return lineCost(line, price);
}

// ── Owners ─────────────────────────────────────────────────────────────────────────────────

const owners = new Map<string, { at: number; owner: string | null }>();

/** The account a game's calls are charged to; null for a game made before games recorded their creator. */
export async function ownerOf(campaign: string): Promise<string | null> {
  const hit = owners.get(campaign);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.owner;
  const owner = (await getWorldMeta(campaign))?.ownerUserId ?? null;
  owners.set(campaign, { at: Date.now(), owner });
  return owner;
}

// ── Balances ───────────────────────────────────────────────────────────────────────────────

async function balanceMilli(userId: string): Promise<{ allowance: number; purchased: number }> {
  const [rows] = await getDatabase().query<RowDataPacket[]>(
    'SELECT allowance_milli, purchased_milli FROM credit_accounts WHERE user_id = ?', [userId]);
  return { allowance: Number(rows[0]?.allowance_milli ?? 0), purchased: Number(rows[0]?.purchased_milli ?? 0) };
}

export async function creditBalance(userId: string): Promise<CreditBalance> {
  const { allowance, purchased } = await balanceMilli(userId);
  return { allowance: wholeCredits(allowance), purchased: wholeCredits(purchased), total: wholeCredits(allowance + purchased) };
}

/** Has this account any credits to start a request with? */
export async function canSpend(userId: string): Promise<boolean> {
  const { allowance, purchased } = await balanceMilli(userId);
  return allowance + purchased > 0;
}

/** Who pays for a call: the account named for it (a game being created), else the game's owner. Null = nobody: a game
 * made before games recorded their owner, which on SaaS can't be charged and so is refused. */
const payerFor = async (campaign: string | undefined, payer: string | undefined) => payer ?? (campaign ? await ownerOf(campaign) : null);

/**
 * Take `milli` from the owner's allowance first, then bought credits (which may go below zero), and write the
 * ledger row — one transaction, the account row locked so two calls finishing together both count.
 */
export async function charge(userId: string, milli: number, note: { campaign: string | null; modelKey: string; costMicroUsd: number }): Promise<void> {
  const conn = await getDatabase().getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('INSERT IGNORE INTO credit_accounts (id, user_id) VALUES (?, ?)', [randomUUID(), userId]);
    const [rows] = await conn.query<RowDataPacket[]>('SELECT allowance_milli FROM credit_accounts WHERE user_id = ? FOR UPDATE', [userId]);
    const fromAllowance = Math.min(milli, Math.max(0, Number(rows[0]!.allowance_milli)));
    const fromPurchased = milli - fromAllowance;
    await conn.query('UPDATE credit_accounts SET allowance_milli = allowance_milli - ?, purchased_milli = purchased_milli - ? WHERE user_id = ?',
      [fromAllowance, fromPurchased, userId]);
    await conn.query(
      `INSERT INTO credit_ledger (id, user_id, kind, delta_allowance_milli, delta_purchased_milli, campaign, model_key, cost_micro_usd)
       VALUES (?, ?, 'usage', ?, ?, ?, ?, ?)`,
      [randomUUID(), userId, -fromAllowance, -fromPurchased, note.campaign, note.modelKey, note.costMicroUsd]);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// ── The hooks usage.ts runs around every model call ────────────────────────────────────────

export const billing: BillingHooks = {
  async before({ provider, model, campaign, payer, gate }) {
    // A call outside any game (admin tools, compendium) is ours: not charged, not gated.
    if (!campaign && !payer) return;
    if (gate?.blocked) throw new OutOfCreditsError();
    if (!(await priceOf(provider, model))) throw new UnpricedModelError(priceKey({ provider, model }));
    // Checked once per request; a call outside one (a background job) is checked every time.
    if (gate?.checkedAt !== undefined && Date.now() - gate.checkedAt < GATE_MS) return;
    if (gate) gate.checkedAt = Date.now();
    const who = await payerFor(campaign, payer);
    if (!who || !(await canSpend(who))) {
      if (gate) {
        gate.blocked = true;
        gate.onBlocked?.();
      }
      throw new OutOfCreditsError();
    }
  },
  async after(line, payer) {
    // A failed call is our problem, never the customer's.
    if (!line.ok) return;
    const owner = await payerFor(line.campaign, payer);
    if (!owner) return;
    const cost = callCost(line, await priceOf(line.provider, line.model));
    if (cost === null) {
      // shortcut: a provider that reported no token counts is charged nothing; estimate from `chars` if logs show it happening.
      logError('credits:after', new Error(`No token counts for ${priceKey(line)}: not charged`));
      return;
    }
    await charge(owner, usdToMillicredits(cost), { campaign: line.campaign ?? null, modelKey: priceKey(line), costMicroUsd: Math.round(cost * 1e6) });
  },
};

/** Test helper: forget cached prices and owners. */
export function clearCreditCaches(): void {
  prices = null;
  owners.clear();
}
