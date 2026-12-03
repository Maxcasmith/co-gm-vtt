// What every model call used — one line per call in storage/logs/usage-YYYY-MM-DD.jsonl, so the real
// cost of generating a world and of playing it can be worked out (`pnpm --filter api usage`,
// usageReport.ts). Providers report the token counts their APIs return (reportUsage); buildAdapter
// meters every call (metered) and tags it with the feature (getFeatureProvider) and, for Planning
// calls, the campaign and kind of call (planningStream). Failed calls are logged too — a reasoning
// call that times out after five minutes may still have been billed for what it generated.
import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export interface Usage {
  /** Prompt tokens, cached ones included. */
  input?: number;
  /** The part of `input` read from the provider's prompt cache, billed at its cached rate — the longest prefix the
   * call shared with an earlier one. */
  cached?: number;
  /** Generated tokens, thinking included (what's billed as output). */
  output?: number;
  /** The thinking part of `output`, when the provider says. */
  reasoning?: number;
  images?: number;
}

export interface UsageLine extends Usage {
  at: string;
  provider: string;
  model: string;
  method: 'complete' | 'stream' | 'chat' | 'image';
  ok: boolean;
  /** Characters that came back (streamed thinking included) — the fallback when no tokens were reported. */
  chars: number;
  ms: number;
  feature?: string;
  campaign?: string;
  kind?: string;
}

/** One request's credit check (credits.ts): its first model call checks the balance; once refused, every later call
 * in the request is too, and `onBlocked` tells whoever asked. Mutable and shared by every call the request makes
 * (and by timers it starts, which is why a check goes stale — see credits.ts GATE_MS). */
export interface CreditGate { checkedAt?: number; blocked: boolean; onBlocked?: () => void }

/** payer: the account charged when there's no game yet to charge the owner of (credits.ts) — never logged. */
interface Tags { feature?: string; campaign?: string; kind?: string; gate?: CreditGate; payer?: string }

/** The game's owner has no credits left (credits.ts). Thrown before the model is called, so nothing was spent. */
export class OutOfCreditsError extends Error {
  constructor() { super('Out of credits'); }
}

/** A model with no row in model_prices. On SaaS it isn't run (the chain moves on to its next model): it would be free. */
export class UnpricedModelError extends Error {
  constructor(key: string) { super(`No price for ${key} in model_prices`); }
}

/** Charging for calls (credits.ts, SaaS only): `before` may refuse a call by throwing; `after` charges a finished one. */
export interface BillingHooks {
  before(call: { provider: string; model: string; campaign?: string | undefined; payer?: string | undefined; gate?: CreditGate | undefined }): Promise<void>;
  after(line: UsageLine, payer: string | undefined): Promise<void>;
}

const tags = new AsyncLocalStorage<Tags>();
const call = new AsyncLocalStorage<{ usage?: Usage }>();
let billing: BillingHooks | null = null;

/** Turns charging on (index.ts, SaaS). */
export function setBilling(hooks: BillingHooks | null): void {
  billing = hooks;
}

export const billingOn = (): boolean => billing !== null;

// USAGE_LOG_DIR: self-checks only, so their fake calls stay out of the real log.
const LOGS_DIR = process.env.USAGE_LOG_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../storage/logs');
export const usageFile = (date: string) => path.join(LOGS_DIR, `usage-${date}.jsonl`);

/** Runs `fn` with these tags added to every model call it makes. */
export function withUsageTags<T>(more: Tags, fn: () => T): T {
  return tags.run({ ...tags.getStore(), ...more }, fn);
}

/** The tags of the call in flight — its game, feature, payer. */
export const usageTags = (): Readonly<Tags> | undefined => tags.getStore();

/** A provider's token counts for the call in flight. */
export function reportUsage(usage: Usage | null): void {
  const current = call.getStore();
  if (current && usage) current.usage = usage;
}

/** Usage from an OpenAI-compatible `usage` object (OpenAI, Kimi, DeepSeek, Qwen, custom servers). Each names its cache hits
 * its own way: OpenAI `prompt_tokens_details.cached_tokens`, Kimi `cached_tokens`, DeepSeek `prompt_cache_hit_tokens`. */
export function openaiUsage(raw: unknown): Usage | null {
  const u = raw as {
    prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number };
    prompt_tokens_details?: { cached_tokens?: number }; cached_tokens?: number; prompt_cache_hit_tokens?: number;
  } | null | undefined;
  if (typeof u?.prompt_tokens !== 'number') return null;
  const reasoning = u.completion_tokens_details?.reasoning_tokens;
  const cached = u.prompt_tokens_details?.cached_tokens ?? u.cached_tokens ?? u.prompt_cache_hit_tokens;
  return { input: u.prompt_tokens, output: u.completion_tokens ?? 0, ...(reasoning ? { reasoning } : {}), ...(cached ? { cached } : {}) };
}

/** Runs one model call and logs a line for it, whether it succeeds or throws. `chars` measures what
 * came back. Never lets logging break the call. With billing on, a call can be refused before it runs
 * (nothing logged: nothing was called) and a finished one is charged. */
export async function metered<T>(provider: string, model: string, method: UsageLine['method'], run: () => Promise<T>, chars: (result: T | undefined) => number): Promise<T> {
  const store = tags.getStore();
  if (billing) await billing.before({ provider, model, campaign: store?.campaign, payer: store?.payer, gate: store?.gate });
  const started = Date.now();
  const slot: { usage?: Usage } = {};
  let result: T | undefined;
  let ok = false;
  try {
    result = await call.run(slot, run);
    ok = true;
    return result;
  } finally {
    try {
      const { gate: _gate, payer, ...lineTags } = tags.getStore() ?? {};
      const line: UsageLine = {
        at: new Date().toISOString(), provider, model, method, ok, chars: chars(result), ms: Date.now() - started,
        ...lineTags, ...slot.usage,
      };
      mkdirSync(LOGS_DIR, { recursive: true });
      appendFileSync(usageFile(line.at.slice(0, 10)), `${JSON.stringify(line)}\n`, 'utf-8');
      // Charged after the reply: the request isn't held up, and the next one sees the new balance.
      if (billing) billing.after(line, payer).catch(err => console.error('usage: charging a call failed:', err));
    } catch { /* usage logging is best-effort */ }
  }
}
