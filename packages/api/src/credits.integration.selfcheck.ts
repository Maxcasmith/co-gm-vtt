// Credits (credits.ts) against a real MySQL: what a call is charged, allowance spent first, the per-request gate,
// overruns, and what is never charged. No model is called: each "call" is metered() around a stub that reports
// token counts the way a provider does.
//   MYSQL_DATABASE=co_gm_vtt_test npx tsx src/credits.integration.selfcheck.ts   (from packages/api; run
//   `pnpm --filter payments test:db` first for the tables and model prices)
// Writes a throwaway campaign and account and deletes them afterwards, pass or fail.
import 'dotenv/config';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RowDataPacket } from 'mysql2';
import { MILLI_PER_CREDIT, usdToMillicredits } from 'shared';

if (process.env.MYSQL_DATABASE !== 'co_gm_vtt_test') throw new Error('run with MYSQL_DATABASE=co_gm_vtt_test');
// Set before usage.ts loads (it reads this once), so these fake calls stay out of the real usage log.
const logDir = mkdtempSync(path.join(tmpdir(), 'credits-'));
process.env.USAGE_LOG_DIR = logDir;
const { billing, clearCreditCaches, creditBalance } = await import('./credits.ts');
const { closeDatabase, getDatabase } = await import('./services/Database/Database.ts');
const { deleteCampaign, writeWorldMeta } = await import('./storage.ts');
const { metered, OutOfCreditsError, reportUsage, setBilling, UnpricedModelError, withUsageTags } = await import('./usage.ts');
type CreditGate = import('./usage.ts').CreditGate;
const { scopeSocketHandlers, scopeCampaignRequest } = await import('./requestScope.ts');

const SLUG = '__selfcheck-credits__';
const user = randomUUID();
const db = getDatabase();

// The charge runs after the reply (not awaited by the call): collect it so the checks can wait for it.
let charged: Promise<void> = Promise.resolve();
setBilling({ before: billing.before, after: (line, payer) => (charged = billing.after(line, payer)) });

const set = (allowanceCredits: number, purchasedCredits: number) => db.query(
  'UPDATE credit_accounts SET allowance_milli = ?, purchased_milli = ? WHERE user_id = ?',
  [allowanceCredits * MILLI_PER_CREDIT, purchasedCredits * MILLI_PER_CREDIT, user]);
const milli = async () => {
  const [[r]] = await db.query<RowDataPacket[]>('SELECT allowance_milli, purchased_milli FROM credit_accounts WHERE user_id = ?', [user]);
  return { allowance: Number(r!.allowance_milli), purchased: Number(r!.purchased_milli) };
};
/** One fake model call reporting 10k input (4k of it cached) and 2k output, as a provider would. COST below prices it. */
const call = (model = 'gpt-6.1-sol', fail = false) => metered('openai', model, 'chat', async () => {
  if (fail) throw new Error('provider down');
  reportUsage({ input: 10_000, cached: 4_000, output: 2_000 });
  return 'ok';
}, () => 2);
/** A request (one socket event / HTTP call): its own gate, tagged with the game. */
const request = <T>(fn: () => Promise<T>) => withUsageTags({ campaign: SLUG, gate: { blocked: false } satisfies CreditGate }, fn);
const refused = async (p: Promise<unknown>, type: new (...a: never[]) => Error) => {
  await assert.rejects(p, (e: unknown) => e instanceof type);
};

// gpt-6.1-sol: $2/M input, $0.10/M cached, $10/M output → 6k × 2 + 4k × 0.1 + 2k × 10 = 12,000 + 400 + 20,000 = $0.0324
const COST = (6_000 * 2 + 4_000 * 0.1 + 2_000 * 10) / 1e6;
const CHARGE = usdToMillicredits(COST); // × 1.45 markup = 4.698 credits → 4,698 millicredits

try {
  await db.query("INSERT INTO users (id, email, firstName, lastName) VALUES (?, ?, 'Credit', 'Check')", [user, `credits-${user}@test.local`]);
  await db.query('INSERT INTO credit_accounts (id, user_id) VALUES (?, ?)', [randomUUID(), user]);
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Credits Check', campaignDir: SLUG, type: 'campaign', ownerUserId: user });
  clearCreditCaches();
  assert.strictEqual(CHARGE, 4_698, 'list price × 1.45, in millicredits');

  // Charged at list price × markup to the owner, from the allowance first.
  await set(10, 10);
  await request(() => call());
  await charged;
  assert.deepStrictEqual(await milli(), { allowance: 10_000 - CHARGE, purchased: 10_000 }, 'allowance spent first');

  // An allowance too small for the call: the rest comes from bought credits; the allowance never goes below zero.
  await set(1, 10);
  await request(() => call());
  await charged;
  assert.deepStrictEqual(await milli(), { allowance: 0, purchased: 10_000 - (CHARGE - 1_000) }, 'remainder from bought credits');

  // Every charge has its ledger row, with what it cost us.
  const [ledger] = await db.query<RowDataPacket[]>("SELECT * FROM credit_ledger WHERE user_id = ? AND kind = 'usage' ORDER BY created_at", [user]);
  assert.strictEqual(ledger.length, 2);
  assert.strictEqual(Number(ledger[1]!.delta_allowance_milli) + Number(ledger[1]!.delta_purchased_milli), -CHARGE);
  assert.strictEqual(Number(ledger[1]!.cost_micro_usd), 32_400);
  assert.strictEqual(ledger[1]!.model_key, 'openai/gpt-6.1-sol');

  // A failed call is never charged.
  await set(0, 10);
  await assert.rejects(request(() => call('gpt-6.1-sol', true)));
  await charged;
  assert.deepStrictEqual(await milli(), { allowance: 0, purchased: 10_000 }, 'failed call not charged');

  // At zero, a new request is refused before anything is called — and stays refused for the whole request.
  await set(0, 0);
  await request(async () => {
    await refused(call(), OutOfCreditsError);
    await refused(call(), OutOfCreditsError);
  });
  assert.deepStrictEqual(await milli(), { allowance: 0, purchased: 0 }, 'nothing charged when refused');

  // A tiny balance lets the request start; its later calls run even below zero (the overrun the markup covers)...
  await set(0, 1);
  await request(async () => {
    await call();
    await charged;
    await call();
    await charged;
  });
  assert.strictEqual((await milli()).purchased, 1_000 - 2 * CHARGE, 'a running request finishes, going negative');
  assert.ok((await creditBalance(user)).total < 0);
  // ...and the next request is refused until it's topped up.
  await refused(request(() => call()), OutOfCreditsError);
  await set(0, 5);
  await request(() => call());
  await charged;

  // An unpriced model is never run for free.
  await set(0, 10);
  await refused(request(() => call('some-new-model')), UnpricedModelError);

  // A call outside any game (admin tools, compendium) isn't charged or gated.
  await set(0, 0);
  await call();
  await charged;
  assert.deepStrictEqual(await milli(), { allowance: 0, purchased: 0 }, 'untagged call not charged');

  // A game with no owner (made before games recorded one) has nobody to charge: refused on SaaS.
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Credits Check', campaignDir: SLUG, type: 'campaign' });
  clearCreditCaches();
  await refused(request(() => call()), OutOfCreditsError);

  // A socket event runs in its own request: at zero, the sender is told, once, and nothing is called.
  await writeWorldMeta(SLUG, { id: SLUG, name: 'Credits Check', campaignDir: SLUG, type: 'campaign', ownerUserId: user });
  clearCreditCaches();
  await set(0, 0);
  const emitted: string[] = [];
  const handlers = new Map<string, (...a: unknown[]) => unknown>();
  const socket = { on: (e: string, h: (...a: unknown[]) => unknown) => handlers.set(e, h), emit: (e: string, p: { event: string }) => emitted.push(`${e}:${p.event}`) };
  scopeSocketHandlers({ socket, campaignId: SLUG, charId: 'c', player: 'P' } as never);
  (socket.on as (e: string, h: () => Promise<unknown>) => void)('chat:message', async () => {
    await call().catch(() => 'refused');
    await call().catch(() => 'refused');
  });
  await handlers.get('chat:message')!();
  assert.deepStrictEqual(emitted, ['credits:exhausted:chat:message'], 'the sender hears once, and which event wasn't sent');
  // ...and with credits, the same event is charged to the game's owner.
  await set(0, 10);
  await handlers.get('chat:message')!();
  await charged;
  assert.strictEqual((await milli()).purchased, 10_000 - 2 * CHARGE, 'a socket event is charged to the owner');

  // An HTTP call about the game answers 402 if refused, whatever error the route meant to send.
  await set(0, 0);
  let status = 200;
  let body: unknown;
  const res = { headersSent: false, status(s: number) { status = s; return res; }, json(b: unknown) { body = b; return res; } };
  await scopeCampaignRequest({ params: { id: SLUG } } as never, res as never, async () => {
    await call().catch(() => res.status(500).json({ error: 'model failed' }));
  });
  assert.strictEqual(status, 402);
  assert.deepStrictEqual(body, { error: 'Out of AI balance', code: 'OUT_OF_CREDITS' });

  console.log('credits selfcheck: all passed');
} finally {
  setBilling(null);
  await deleteCampaign(SLUG);
  await db.query('DELETE FROM credit_ledger WHERE user_id = ?', [user]);
  await db.query('DELETE FROM users WHERE id = ?', [user]);
  await closeDatabase();
  rmSync(logDir, { recursive: true, force: true });
}
