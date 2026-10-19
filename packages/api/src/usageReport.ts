// What model calls used and cost — `pnpm --filter api usage [campaign] [--since YYYY-MM-DD]`.
// Reads the usage log (usage.ts) and prices from storage/model-prices.json, which is filled in by hand:
//   { "kimi/kimi-k3": { "input": 3, "cached": 0.3, "output": 15 }, "openai/gpt-image-2 1024x1024": { "image": 0.04 } }
// ($ per million tokens; $ per image; `cached` is the cache-hit input rate, `input` when omitted). Models without a price are listed so they can be added.
import { existsSync, readdirSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { usageFile, type UsageLine } from './usage.ts';

export interface Price { input?: number; cached?: number; output?: number; image?: number }

export interface Totals {
  calls: number; failed: number; input: number; cached: number; output: number; reasoning: number; images: number;
  /** Calls with no token counts (the provider didn't report them) — their cost is unknown. */
  unmetered: number;
  /** Characters that came back, thinking included — sizes the unmetered calls. */
  chars: number;
  /** Dollars for the calls that have a price; null when none do. */
  cost: number | null;
}

const empty = (): Totals => ({ calls: 0, failed: 0, input: 0, cached: 0, output: 0, reasoning: 0, images: 0, unmetered: 0, chars: 0, cost: null });
export const priceKey = (l: Pick<UsageLine, 'provider' | 'model'>) => `${l.provider}/${l.model}`;

/** Dollars for one call, or null without a price or token counts. */
export function lineCost(l: UsageLine, price: Price | undefined): number | null {
  if (!price) return null;
  if (l.images) return price.image !== undefined ? l.images * price.image : null;
  if (l.input === undefined) return null;
  const cached = l.cached ?? 0;
  return (((l.input - cached) * (price.input ?? 0)) + (cached * (price.cached ?? price.input ?? 0)) + ((l.output ?? 0) * (price.output ?? 0))) / 1e6;
}

/** Totals per group (`by` names it — campaign, feature, model...), biggest spend first. */
export function summarise(lines: UsageLine[], prices: Record<string, Price>, by: (l: UsageLine) => string): Array<[string, Totals]> {
  const groups = new Map<string, Totals>();
  for (const l of lines) {
    const t = groups.get(by(l)) ?? empty();
    t.calls++;
    if (!l.ok) t.failed++;
    t.input += l.input ?? 0;
    t.cached += l.cached ?? 0;
    t.output += l.output ?? 0;
    t.reasoning += l.reasoning ?? 0;
    t.images += l.images ?? 0;
    t.chars += l.chars;
    if (l.input === undefined && !l.images) t.unmetered++;
    const cost = lineCost(l, prices[priceKey(l)]);
    if (cost !== null) t.cost = (t.cost ?? 0) + cost;
    groups.set(by(l), t);
  }
  return [...groups].sort(([, a], [, b]) => (b.cost ?? 0) - (a.cost ?? 0) || b.output - a.output);
}

function readLines(since?: string): UsageLine[] {
  const dir = path.dirname(usageFile('x'));
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(f => /^usage-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && (!since || f.slice(6, 16) >= since))
    .flatMap(f => readFileSync(path.join(dir, f), 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l) as UsageLine));
}

function table(title: string, rows: Array<[string, Totals]>): void {
  console.log(`\n${title}`);
  console.table(Object.fromEntries(rows.map(([k, t]) => [k || '(none)', {
    calls: t.calls, failed: t.failed, 'input tok': t.input, 'cached tok': t.cached, 'output tok': t.output, 'thinking tok': t.reasoning,
    images: t.images, unmetered: t.unmetered, cost: t.cost === null ? '—' : `$${t.cost.toFixed(2)}`,
  }])));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const sinceAt = args.indexOf('--since');
  const since = sinceAt >= 0 ? args[sinceAt + 1] : undefined;
  const campaign = args.find((a, i) => !a.startsWith('--') && i !== sinceAt + 1);
  const pricesPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../storage/model-prices.json');
  const prices = existsSync(pricesPath) ? JSON.parse(readFileSync(pricesPath, 'utf-8')) as Record<string, Price> : {};
  const lines = readLines(since).filter(l => !campaign || l.campaign === campaign);
  if (!lines.length) { console.log('No model calls logged yet.'); process.exit(0); }

  if (!campaign) table('By campaign (Planning calls; play calls have no campaign)', summarise(lines, prices, l => l.campaign ?? ''));
  table('By feature', summarise(lines, prices, l => l.feature ?? l.method));
  if (campaign) table('By kind of Planning call', summarise(lines, prices, l => l.kind ?? ''));
  table('By model', summarise(lines, prices, priceKey));
  const all = summarise(lines, prices, () => 'all')[0]![1];
  console.log(`\nTotal: ${all.calls} calls, ${all.failed} failed, ${all.cost === null ? 'no prices set' : `$${all.cost.toFixed(2)}`}`);
  const unpriced = [...new Set(lines.map(priceKey))].filter(k => !prices[k]);
  if (unpriced.length) console.log(`No price in storage/model-prices.json for: ${unpriced.join(', ')}`);
}
