// Each provider's limits, built into the model: calls past a model's concurrency wait their turn, and a rate-limited
// call (429) waits as long as the provider asks and goes again on the same model, instead of falling down the chain.
// Researched 2026-10-23:
// - DeepSeek (api-docs.deepseek.com/quick_start/rate_limit): concurrency only, per account per model —
//   deepseek-flash 2500, deepseek-v4-pro 500. Past it: 429. No RPM/TPM.
// - OpenAI (developers.openai.com/api/docs/guides/rate-limits): RPM/TPM per organization per model group, by tier —
//   Sol at Build tier 5,000 RPM / 1M TPM. A 429 carries Retry-After (seconds, a minimum: add jitter); none → backoff.
//   A quota/billing 429 (insufficient_quota) never clears by waiting.
import { logError } from '../logger.ts';

/** An HTTP failure from a provider, with what a retry needs to know. */
export class ProviderHttpError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly retryAfterMs?: number) { super(message); }
}

/** The error a failed provider response stands for. */
export async function providerError(res: Response): Promise<ProviderHttpError> {
  const body = await res.json().catch(() => ({})) as { error?: { message?: string; code?: string; type?: string } };
  const secs = Number(res.headers.get('retry-after'));
  return new ProviderHttpError(body.error?.message ?? res.statusText, res.status, body.error?.code ?? body.error?.type, Number.isFinite(secs) && secs > 0 ? secs * 1000 : undefined);
}

/** A 429 that waiting clears — not a spent quota or billing stop. */
export const isRateLimited = (err: unknown): err is ProviderHttpError =>
  err instanceof ProviderHttpError && err.status === 429 && err.code !== 'insufficient_quota';

// ponytail: OpenAI's TPM isn't paced ahead (it counts max_completion_tokens as reserved, so a burst of 16k-cap calls
// can trip it) — the cap below keeps a burst modest and a 429 waits it out. Pace off x-ratelimit-remaining-tokens if
// 429s show up in the logs.
const CONCURRENCY: Record<string, number> = {
  'deepseek/deepseek-flash': 2500,
  'deepseek/deepseek-v4-pro': 500,
  openai: 16,
};
const MAX_WAIT_MS = 5 * 60_000;

const slots = new Map<string, { running: number; waiting: (() => void)[] }>();

async function acquire(key: string, limit: number): Promise<void> {
  const s = slots.get(key) ?? { running: 0, waiting: [] };
  slots.set(key, s);
  if (s.running >= limit) await new Promise<void>(go => s.waiting.push(go));
  else s.running++;
}

function release(key: string): void {
  const s = slots.get(key)!;
  const next = s.waiting.shift();
  if (next) next(); // the slot passes straight to the next in line
  else s.running--;
}

/** `fn` run within `provider`/`model`'s limits. Throws whatever isn't a rate limit, and a rate limit still there after
 * five minutes of waiting — the chain moves on to its next model then. */
export async function queued<T>(provider: string, model: string, fn: () => Promise<T>): Promise<T> {
  const key = `${provider}/${model}`;
  const limit = CONCURRENCY[key] ?? CONCURRENCY[provider] ?? Infinity;
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    await acquire(key, limit);
    let wait: number;
    try {
      return await fn();
    } catch (err) {
      if (!isRateLimited(err)) throw err;
      wait = (err.retryAfterMs ?? Math.min(60_000, 1000 * 2 ** attempt)) + Math.random() * 1000;
      if (Date.now() - started + wait > MAX_WAIT_MS) throw err;
      logError(`providers/queue:${key}:429`, new Error(`${err.message} — waiting ${Math.round(wait / 1000)}s (try ${attempt + 1})`));
    } finally {
      release(key);
    }
    // Waited out of line, so the calls that aren't limited keep going.
    await new Promise(r => setTimeout(r, wait));
  }
}
