// Check for the per-model queue — `tsx src/providers/queue.selfcheck.ts` from packages/api: calls past a model's
// concurrency wait their turn, a rate-limited call waits as told and goes again, a spent quota doesn't.
import assert from 'node:assert';
import { ProviderHttpError, queued } from './queue.ts';

// openai is capped at 16 at once: 40 calls never run more than 16 together, and all finish.
let running = 0, peak = 0;
const slow = () => queued('openai', 'probe', async () => { peak = Math.max(peak, ++running); await new Promise(r => setTimeout(r, 5)); running--; return 1; });
assert.strictEqual((await Promise.all(Array.from({ length: 40 }, slow))).length, 40);
assert.strictEqual(peak, 16);

// A 429 with Retry-After waits about that long, then succeeds on the same model.
let tries = 0;
const t0 = Date.now();
assert.strictEqual(await queued('deepseek', 'probe', async () => { if (tries++ === 0) throw new ProviderHttpError('slow down', 429, undefined, 50); return 'ok'; }), 'ok');
assert.ok(Date.now() - t0 >= 50 && tries === 2);

// A spent quota is thrown at once — waiting never clears it.
tries = 0;
await assert.rejects(queued('openai', 'probe', async () => { tries++; throw new ProviderHttpError('quota', 429, 'insufficient_quota'); }));
assert.strictEqual(tries, 1);
console.log('queue selfcheck: OK — concurrency capped, 429 waited out, quota not retried.');
