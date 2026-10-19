// Runnable check for the usage summary — `tsx src/usageReport.selfcheck.ts` from packages/api.
import assert from 'node:assert';
import { lineCost, summarise } from './usageReport.ts';
import type { UsageLine } from './usage.ts';

const line = (over: Partial<UsageLine>): UsageLine => ({
  at: '2026-10-01T00:00:00Z', provider: 'kimi', model: 'kimi-k3', method: 'stream', ok: true, chars: 100, ms: 1, ...over,
});
const prices = { 'kimi/kimi-k3': { input: 1, output: 4 }, 'openai/gpt-image-2 1024x1024': { image: 0.05 } };

assert.strictEqual(lineCost(line({ input: 1_000_000, output: 500_000 }), prices['kimi/kimi-k3']), 3, '$1 in + $2 out');
assert.strictEqual(lineCost(line({}), prices['kimi/kimi-k3']), null, 'no token counts, no cost');
// Cache hits bill at the cached rate, the rest of the prompt at the input rate — or all at the input rate with no cached price.
assert.strictEqual(lineCost(line({ input: 1_000_000, cached: 800_000, output: 0 }), { input: 3, cached: 0.3 }), 0.6 + 0.24);
assert.strictEqual(lineCost(line({ input: 1_000_000, cached: 800_000, output: 0 }), { input: 3 }), 3);
assert.strictEqual(lineCost(line({ input: 10 }), undefined), null, 'no price, no cost');
assert.strictEqual(lineCost(line({ provider: 'openai', model: 'gpt-image-2 1024x1024', method: 'image', images: 2 }), prices['openai/gpt-image-2 1024x1024']), 0.1);

const lines = [
  line({ campaign: 'a', feature: 'worldLore', input: 1_000_000, output: 1_000_000, reasoning: 600_000 }),
  line({ campaign: 'a', feature: 'worldLore', ok: false, chars: 9000 }), // timed out, no counts
  line({ campaign: 'b', feature: 'worldFrame', input: 500_000, output: 0 }),
  line({ feature: 'dmSession', provider: 'deepseek', model: 'v4', input: 100, output: 100 }), // unpriced play call
];
const byCampaign = Object.fromEntries(summarise(lines, prices, l => l.campaign ?? ''));
assert.deepStrictEqual(
  { ...byCampaign['a'] },
  { calls: 2, failed: 1, input: 1_000_000, cached: 0, output: 1_000_000, reasoning: 600_000, images: 0, unmetered: 1, chars: 9100, cost: 5 },
);
assert.strictEqual(byCampaign['b']!.cost, 0.5);
assert.strictEqual(byCampaign['']!.cost, null, 'an unpriced model shows no cost, not $0');
assert.deepStrictEqual(summarise(lines, prices, l => l.campaign ?? '').map(([k]) => k), ['a', 'b', ''], 'biggest spend first');

console.log('usageReport selfcheck passed');
