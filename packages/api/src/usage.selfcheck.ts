// Runnable check for token logging — `tsx src/usage.selfcheck.ts` from packages/api. Fakes fetch with
// a Kimi-style stream (usage in the last chunk's choice), an Anthropic stream (usage split across
// message_start and message_delta) and a call that dies mid-stream; checks the lines they log.
import assert from 'node:assert';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

const dir = mkdtempSync(path.join(tmpdir(), 'usage-'));
process.env.USAGE_LOG_DIR = dir;
const { buildAdapter } = await import('./providers/index.ts');
const { withUsageTags, usageFile, openaiUsage } = await import('./usage.ts');
type Line = import('./usage.ts').UsageLine;

const sse = (events: unknown[], die = false) => new Response(new ReadableStream({
  start(c) {
    for (const e of events) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));
    // Errored after a beat — an errored stream drops chunks it hasn't handed out yet.
    if (die) setTimeout(() => c.error(new TypeError('fetch failed')), 20); else c.close();
  },
}));
let next: () => Response = () => { throw new Error('no fake response'); };
globalThis.fetch = (async () => next()) as typeof fetch;

try {
  const kimi = buildAdapter({ provider: 'kimi', model: 'kimi-k3' }, 'key');
  next = () => sse([
    { choices: [{ delta: { reasoning_content: 'hmm' } }] },
    { choices: [{ delta: { content: '{"ok":true}' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop', usage: { prompt_tokens: 1200, cached_tokens: 1024, completion_tokens: 3400, completion_tokens_details: { reasoning_tokens: 3000 } } }] },
  ]);
  const text = await withUsageTags({ feature: 'worldLore' }, () =>
    withUsageTags({ campaign: 'kingbreaker', kind: 'settlementLore' }, () => kimi.stream('p', () => {})));
  assert.strictEqual(text, '{"ok":true}');

  const claude = buildAdapter({ provider: 'claude', model: 'claude-x' }, 'key');
  next = () => sse([
    { type: 'message_start', message: { usage: { input_tokens: 50, cache_read_input_tokens: 2000, output_tokens: 1 } } },
    { type: 'content_block_delta', delta: { text: 'Hello' } },
    { type: 'message_delta', usage: { output_tokens: 7 } },
  ]);
  await claude.stream('p', () => {});

  next = () => sse([{ choices: [{ delta: { reasoning_content: 'thinking a long time' } }] }], true);
  await assert.rejects(kimi.stream('p', () => {}));

  const lines = readFileSync(usageFile(new Date().toISOString().slice(0, 10)), 'utf-8').trim().split('\n').map(l => JSON.parse(l) as Line);
  assert.strictEqual(lines.length, 3);
  const [k, c, failed] = lines as [Line, Line, Line];
  assert.deepStrictEqual(
    { provider: k.provider, model: k.model, ok: k.ok, input: k.input, cached: k.cached, output: k.output, reasoning: k.reasoning, chars: k.chars, feature: k.feature, campaign: k.campaign, kind: k.kind },
    { provider: 'kimi', model: 'kimi-k3', ok: true, input: 1200, cached: 1024, output: 3400, reasoning: 3000, chars: 14, feature: 'worldLore', campaign: 'kingbreaker', kind: 'settlementLore' },
    'Kimi: tokens from the last chunk, tagged with feature, campaign and kind',
  );
  assert.deepStrictEqual([c.input, c.cached, c.output], [2050, 2000, 7], 'Anthropic: input (cache reads included) from message_start, output from message_delta');
  assert.strictEqual(c.feature, undefined, 'untagged outside withUsageTags');
  assert.deepStrictEqual([failed.ok, failed.input, failed.chars], [false, undefined, 20], 'a call that dies is logged with what it produced');
  // Each OpenAI-compatible provider names its cache hits its own way.
  assert.strictEqual(openaiUsage({ prompt_tokens: 20000, completion_tokens: 400, prompt_tokens_details: { cached_tokens: 8192 } })?.cached, 8192, 'OpenAI');
  assert.strictEqual(openaiUsage({ prompt_tokens: 20000, completion_tokens: 400, prompt_cache_hit_tokens: 7000, prompt_cache_miss_tokens: 13000 })?.cached, 7000, 'DeepSeek');
  assert.strictEqual(openaiUsage({ prompt_tokens: 20000, completion_tokens: 400 })?.cached, undefined, 'no cache hit, no field');
  console.log('usage selfcheck passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
