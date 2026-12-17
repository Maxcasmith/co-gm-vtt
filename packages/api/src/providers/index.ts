import type { AiArea, AppConfig, StoryProvider, ModelTier, TextFeature, TextWorkflow, CustomProvider, ImageFeature } from 'shared';
import { claudeComplete, claudeStream, claudeValidateKey, claudeChat } from './claude.ts';
import { openaiComplete, openaiStream, openaiValidateKey, openaiChat } from './openai.ts';
import { deepseekComplete, deepseekStream, deepseekValidateKey, deepseekChat } from './deepseek.ts';
import { kimiComplete, kimiStream, kimiValidateKey, kimiChat } from './kimi.ts';
import { qwenComplete, qwenStream, qwenValidateKey, qwenChat } from './qwen.ts';
import { customComplete, customStream, customValidateKey, customChat, paramsBody } from './custom.ts';
import { logError } from '../logger.ts';
import { LLM_STUB, stubAdapter } from './stub.ts';
import { metered, OutOfCreditsError, UnpricedModelError, withUsageTags } from '../usage.ts';
import { ProviderHttpError, queued } from './queue.ts';
import { AiOffError, aiAllowedHere, assertAiAllowed } from '../coGm/gate.ts';

export type { ChatMessage } from './claude.ts';
export type { JsonFormat } from './jsonFormat.ts';

export interface StoryProviderAdapter {
  complete: (prompt: string) => Promise<string>;
  stream: (prompt: string, onToken: (t: string, reasoning?: boolean) => void) => Promise<string>;
  /** `json` forces the reply into a schema where the provider supports it (jsonFormat.ts); others ignore it. */
  chat: (system: string, messages: import('./claude.ts').ChatMessage[], json?: import('./jsonFormat.ts').JsonFormat) => Promise<string>;
  validateKey: () => Promise<boolean>;
}

const PROVIDER_KEY_MAP: Record<Exclude<StoryProvider, 'custom' | 'customProvider'>, keyof AppConfig['apiKeys']> = {
  claude: 'anthropic',
  openai: 'openai',
  deepseek: 'deepseek',
  kimi: 'kimi',
  qwen: 'qwen',
};

// "custom" carries its own key on the tier (self-hosted server, not a saved account key).
// "customProvider" tiers go through resolveTier first, which turns them into "custom" ones.
export function getTierApiKey(apiKeys: AppConfig['apiKeys'], tier: ModelTier): string {
  if (tier.provider === 'custom') return tier.apiKey ?? '';
  if (tier.provider === 'customProvider') return '';
  return apiKeys[PROVIDER_KEY_MAP[tier.provider]] ?? '';
}

export interface ResolvedTier { tier: ModelTier; extra: Record<string, unknown> }

/** A Custom Providers tier as the plain "custom" tier it stands for, plus its params as body
 * fields; null if the provider was deleted. Any other tier passes through untouched. */
export function resolveTier(tier: ModelTier, providers: CustomProvider[]): ResolvedTier | null {
  if (tier.provider !== 'customProvider') return { tier, extra: {} };
  const p = providers.find(c => c.id === tier.providerId);
  if (p?.type !== 'text') return null;
  const timeout = tier.timeoutSeconds ? { timeoutSeconds: tier.timeoutSeconds } : {};
  return { tier: { provider: 'custom', model: tier.model, baseUrl: p.baseUrl, apiKey: p.apiKey, ...timeout }, extra: paramsBody(p.params) };
}

export function buildAdapter(tier: ModelTier, apiKey: string, extra: Record<string, unknown> = {}): StoryProviderAdapter {
  const { provider, model, effort, timeoutSeconds, baseUrl } = tier;
  if (provider === 'customProvider') throw new Error('customProvider tiers must go through resolveTier first');
  const adapters: Record<Exclude<StoryProvider, 'customProvider'>, StoryProviderAdapter> = {
    claude: {
      complete: p => claudeComplete(p, apiKey, model, timeoutSeconds),
      stream: (p, cb) => claudeStream(p, apiKey, model, cb, timeoutSeconds),
      chat: (sys, msgs) => claudeChat(sys, msgs, apiKey, model, timeoutSeconds),
      validateKey: () => claudeValidateKey(apiKey),
    },
    openai: {
      complete: p => queued(provider, model, () => openaiComplete(p, apiKey, model, effort, timeoutSeconds)),
      stream: (p, cb) => queued(provider, model, () => openaiStream(p, apiKey, model, cb, effort, timeoutSeconds)),
      chat: (sys, msgs, json) => queued(provider, model, () => openaiChat(sys, msgs, apiKey, model, effort, timeoutSeconds, json)),
      validateKey: () => openaiValidateKey(apiKey),
    },
    deepseek: {
      complete: p => queued(provider, model, () => deepseekComplete(p, apiKey, model, effort, timeoutSeconds)),
      stream: (p, cb) => queued(provider, model, () => deepseekStream(p, apiKey, model, cb, effort, timeoutSeconds)),
      chat: (sys, msgs, json) => queued(provider, model, () => deepseekChat(sys, msgs, apiKey, model, effort, timeoutSeconds, json)),
      validateKey: () => deepseekValidateKey(apiKey),
    },
    kimi: {
      complete: p => kimiComplete(p, apiKey, model, effort, timeoutSeconds),
      stream: (p, cb) => kimiStream(p, apiKey, model, cb, effort, timeoutSeconds),
      chat: (sys, msgs, json) => kimiChat(sys, msgs, apiKey, model, effort, timeoutSeconds, json),
      validateKey: () => kimiValidateKey(apiKey),
    },
    qwen: {
      complete: p => qwenComplete(p, apiKey, model, timeoutSeconds),
      stream: (p, cb) => qwenStream(p, apiKey, model, cb, timeoutSeconds),
      chat: (sys, msgs) => qwenChat(sys, msgs, apiKey, model, timeoutSeconds),
      validateKey: () => qwenValidateKey(apiKey),
    },
    custom: {
      complete: p => customComplete(p, baseUrl ?? '', apiKey, model, timeoutSeconds, extra),
      stream: (p, cb) => customStream(p, baseUrl ?? '', apiKey, model, cb, timeoutSeconds, extra),
      chat: (sys, msgs, json) => customChat(sys, msgs, baseUrl ?? '', apiKey, model, timeoutSeconds, extra, json),
      validateKey: () => customValidateKey(baseUrl ?? '', apiKey),
    },
  };
  return meter(adapters[provider], provider, model);
}

/** Every call through `adapter` logged with what it used (usage.ts). */
function meter(adapter: StoryProviderAdapter, provider: string, model: string): StoryProviderAdapter {
  const length = (text: string | undefined) => text?.length ?? 0;
  return {
    complete: p => metered(provider, model, 'complete', () => adapter.complete(p), length),
    stream: (p, onToken) => {
      // Counted as it arrives, so a call that dies part-way still says how much it produced.
      let chars = 0;
      return metered(provider, model, 'stream', () => adapter.stream(p, (t, reasoning) => { chars += t.length; onToken(t, reasoning); }), () => chars);
    },
    chat: (sys, msgs, json) => metered(provider, model, 'chat', () => adapter.chat(sys, msgs, json), length),
    validateKey: adapter.validateKey,
  };
}

const MAX_ATTEMPTS = 3;

/** A chat call that came back with no text — a reasoning model can spend its whole output thinking. The chain moves
 * on to its next model rather than retrying this one (veyr-c2 2026-11-19: two empty narrator replies, never the fallback). */
class EmptyReplyError extends Error { constructor() { super('empty reply'); } }

export async function retry<T>(fn: () => Promise<T>, context: string): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (err) {
      // Refused before it ran (credits.ts): asking again can't change the answer.
      if (err instanceof OutOfCreditsError || err instanceof UnpricedModelError) throw err;
      lastErr = err;
      logError(`${context}:attempt${attempt}`, err);
      // A 429 the model's queue already waited out, or a spent quota: no quick retry clears it — next model.
      if (err instanceof ProviderHttpError && err.status === 429) break;
      if (err instanceof EmptyReplyError) break;
      if (attempt < MAX_ATTEMPTS) await new Promise(r => setTimeout(r, 500 * attempt));
    }
  }
  throw lastErr;
}

// Walks a fallback chain of models: each node gets MAX_ATTEMPTS retries before
// moving to the next node. Throws the last error once the whole chain is exhausted.
export function buildChainAdapter(chain: ModelTier[], config: Pick<AppConfig, 'apiKeys' | 'customProviders'>): StoryProviderAdapter {
  async function withFallback<T>(label: string, call: (adapter: StoryProviderAdapter) => Promise<T>): Promise<T> {
    let lastErr: unknown = new Error('No models configured');
    for (const node of chain) {
      const resolved = resolveTier(node, config.customProviders);
      if (!resolved) {
        lastErr = new Error(`Custom provider ${node.providerId ?? ''} no longer exists`);
        logError(`providers/index:chain:${label}:${node.provider}/${node.model}`, lastErr);
        continue;
      }
      const { tier, extra } = resolved;
      const apiKey = getTierApiKey(config.apiKeys, tier);
      // A custom provider's key is optional — local servers usually ignore Authorization.
      if (!apiKey && node.provider !== 'customProvider') {
        lastErr = new Error(`No API key configured for ${tier.provider}`);
        logError(`providers/index:chain:${label}:${tier.provider}/${tier.model}`, lastErr);
        continue;
      }
      const adapter = buildAdapter(tier, apiKey, extra);
      try {
        return await retry(() => call(adapter), `providers/index:chain:${label}:${tier.provider}/${tier.model}`);
      } catch (err) {
        // Out of credits stops the whole chain (every model would be refused); an unpriced one just skips to the next.
        if (err instanceof OutOfCreditsError) throw err;
        if (err instanceof UnpricedModelError) logError(`providers/index:chain:${label}`, err);
        lastErr = err;
      }
    }
    throw lastErr;
  }

  return {
    complete: p => withFallback('complete', a => a.complete(p)),
    stream: (p, cb) => withFallback('stream', a => a.stream(p, cb)),
    // Every model empty: '' — callers already handle an empty reply (narrate asks again, then says so).
    chat: (sys, msgs, json) => withFallback('chat', async a => { const r = await a.chat(sys, msgs, json); if (!r.trim()) throw new EmptyReplyError(); return r; })
      .catch(err => { if (err instanceof EmptyReplyError) return ''; throw err; }),
    validateKey: async () => {
      const node = chain[0];
      const first = node && resolveTier(node, config.customProviders);
      if (!node || !first) return false;
      const apiKey = getTierApiKey(config.apiKeys, first.tier);
      if (!apiKey && node.provider !== 'customProvider') return false;
      return buildAdapter(first.tier, apiKey, first.extra).validateKey();
    },
  };
}

// Text workflows only — the type check means a bad saved config can never hand an audio workflow to an LLM call.
export function getWorkflowForFeature(config: AppConfig, feature: TextFeature): TextWorkflow | undefined {
  return config.workflows.find((w): w is TextWorkflow => w.type === 'text' && w.enabled && w.features.includes(feature));
}

export function hasFeatureProvider(config: AppConfig, feature: TextFeature, area?: AiArea): boolean {
  if (!aiAllowedHere(feature, area)) return false;
  if (LLM_STUB) return true;
  const workflow = getWorkflowForFeature(config, feature);
  return !!workflow && workflow.models.length > 0;
}

/** `area`: the GM's switch the call runs under, when it isn't the feature's own (shared AI_AREA_OF). */
export function getFeatureProvider(config: AppConfig, feature: TextFeature, area?: AiArea): StoryProviderAdapter {
  // A co-GM game with this feature's area off (coGm/gate.ts): a provider that refuses every call rather than a throw
  // here, so a caller that builds an eager fallback (getFeatureProviderOr(…, getFeatureProvider(…))) takes its own
  // failed-call path, as for any model that failed. hasFeatureProvider says false, for callers that skip up front.
  const base = !aiAllowedHere(feature, area) ? refusing(feature, area) : LLM_STUB ? stubAdapter : taggedChain(config, feature);
  // Checked again as each call runs: the GM may have switched the area off since this provider was taken.
  return {
    complete: async p => { await assertAiAllowed(feature, area); return base.complete(p); },
    stream: async (p, cb) => { await assertAiAllowed(feature, area); return base.stream(p, cb); },
    chat: async (sys, msgs, json) => { await assertAiAllowed(feature, area); return base.chat(sys, msgs, json); },
    validateKey: base.validateKey,
  };
}

function refusing(feature: TextFeature, area?: AiArea): StoryProviderAdapter {
  const refuse = () => Promise.reject(new AiOffError(feature, area));
  return { complete: refuse, stream: refuse, chat: refuse, validateKey: async () => false };
}

function taggedChain(config: AppConfig, feature: TextFeature): StoryProviderAdapter {
  const workflow = getWorkflowForFeature(config, feature);
  if (!workflow) throw new Error(`No enabled workflow configured for "${feature}"`);
  const chain = buildChainAdapter(workflow.models, config);
  // Every call tagged with the feature it's for, in the usage log.
  return {
    complete: p => withUsageTags({ feature }, () => chain.complete(p)),
    stream: (p, cb) => withUsageTags({ feature }, () => chain.stream(p, cb)),
    chat: (sys, msgs, json) => withUsageTags({ feature }, () => chain.chat(sys, msgs, json)),
    validateKey: chain.validateKey,
  };
}

/** `feature`'s own model when a workflow has it ticked, otherwise `fallback`. For features split out
 * of a bigger one (furnishing out of dungeon generation) — saved configs never pick up a newly added
 * feature, so an unticked one keeps running on the model it always did. Switched off by a co-GM game's GM, it refuses
 * instead: off never runs on the fallback. A fallback feature of another area is built with this one's area. */
export function getFeatureProviderOr(config: AppConfig, feature: TextFeature, fallback: StoryProviderAdapter, area?: AiArea): StoryProviderAdapter {
  return !aiAllowedHere(feature, area) || hasFeatureProvider(config, feature, area) ? getFeatureProvider(config, feature, area) : fallback;
}

/** Whether an enabled image workflow ticks `feature` — the gate every image pipeline checks before generating.
 * Settings › Development › Skip art generation (devSkipArt) closes it for all of them in development. */
export const imageFeatureOn = (config: AppConfig, feature: ImageFeature) =>
  aiAllowedHere(feature)
  && !(config.devSkipArt && process.env.NODE_ENV === 'development')
  && config.workflows.some(w => w.type === 'image' && w.enabled && w.features.includes(feature));
