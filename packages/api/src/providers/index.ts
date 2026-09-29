import type { AppConfig, StoryProvider, ModelTier, ApiKeys, TextFeature, TextWorkflow } from 'shared';
import { claudeComplete, claudeStream, claudeValidateKey, claudeChat } from './claude.ts';
import { openaiComplete, openaiStream, openaiValidateKey, openaiValidateImageKey, openaiChat } from './openai.ts';
import { deepseekComplete, deepseekStream, deepseekValidateKey, deepseekChat } from './deepseek.ts';
import { kimiComplete, kimiStream, kimiValidateKey, kimiChat } from './kimi.ts';
import { qwenComplete, qwenStream, qwenValidateKey, qwenChat } from './qwen.ts';
import { customComplete, customStream, customValidateKey, customChat } from './custom.ts';
import { logError } from '../logger.ts';
import { LLM_STUB, stubAdapter } from './stub.ts';

export type { ChatMessage } from './claude.ts';

export interface StoryProviderAdapter {
  complete: (prompt: string) => Promise<string>;
  stream: (prompt: string, onToken: (t: string) => void) => Promise<string>;
  chat: (system: string, messages: import('./claude.ts').ChatMessage[]) => Promise<string>;
  validateKey: () => Promise<boolean>;
}

const PROVIDER_KEY_MAP: Record<Exclude<StoryProvider, 'custom'>, keyof ApiKeys> = {
  claude: 'anthropic',
  openai: 'openai',
  deepseek: 'deepseek',
  kimi: 'kimi',
  qwen: 'qwen',
};

// "custom" carries its own key on the tier (self-hosted server, not a saved account key).
export function getTierApiKey(apiKeys: AppConfig['apiKeys'], tier: ModelTier): string {
  if (tier.provider === 'custom') return tier.apiKey ?? '';
  return apiKeys[PROVIDER_KEY_MAP[tier.provider]] ?? '';
}

export function buildAdapter(tier: ModelTier, apiKey: string): StoryProviderAdapter {
  const { provider, model, effort, timeoutSeconds, baseUrl } = tier;
  const adapters: Record<StoryProvider, StoryProviderAdapter> = {
    claude: {
      complete: p => claudeComplete(p, apiKey, model, timeoutSeconds),
      stream: (p, cb) => claudeStream(p, apiKey, model, cb, timeoutSeconds),
      chat: (sys, msgs) => claudeChat(sys, msgs, apiKey, model, timeoutSeconds),
      validateKey: () => claudeValidateKey(apiKey),
    },
    openai: {
      complete: p => openaiComplete(p, apiKey, model, effort, timeoutSeconds),
      stream: (p, cb) => openaiStream(p, apiKey, model, cb, effort, timeoutSeconds),
      chat: (sys, msgs) => openaiChat(sys, msgs, apiKey, model, effort, timeoutSeconds),
      validateKey: () => openaiValidateKey(apiKey),
    },
    deepseek: {
      complete: p => deepseekComplete(p, apiKey, model, effort, timeoutSeconds),
      stream: (p, cb) => deepseekStream(p, apiKey, model, cb, effort, timeoutSeconds),
      chat: (sys, msgs) => deepseekChat(sys, msgs, apiKey, model, effort, timeoutSeconds),
      validateKey: () => deepseekValidateKey(apiKey),
    },
    kimi: {
      complete: p => kimiComplete(p, apiKey, model, effort, timeoutSeconds),
      stream: (p, cb) => kimiStream(p, apiKey, model, cb, effort, timeoutSeconds),
      chat: (sys, msgs) => kimiChat(sys, msgs, apiKey, model, effort, timeoutSeconds),
      validateKey: () => kimiValidateKey(apiKey),
    },
    qwen: {
      complete: p => qwenComplete(p, apiKey, model, timeoutSeconds),
      stream: (p, cb) => qwenStream(p, apiKey, model, cb, timeoutSeconds),
      chat: (sys, msgs) => qwenChat(sys, msgs, apiKey, model, timeoutSeconds),
      validateKey: () => qwenValidateKey(apiKey),
    },
    custom: {
      complete: p => customComplete(p, baseUrl ?? '', apiKey, model, timeoutSeconds),
      stream: (p, cb) => customStream(p, baseUrl ?? '', apiKey, model, cb, timeoutSeconds),
      chat: (sys, msgs) => customChat(sys, msgs, baseUrl ?? '', apiKey, model, timeoutSeconds),
      validateKey: () => customValidateKey(baseUrl ?? '', apiKey),
    },
  };
  return adapters[provider];
}

const MAX_ATTEMPTS = 3;

export async function retry<T>(fn: () => Promise<T>, context: string): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      logError(`${context}:attempt${attempt}`, err);
      if (attempt < MAX_ATTEMPTS) await new Promise(r => setTimeout(r, 500 * attempt));
    }
  }
  throw lastErr;
}

// Walks a fallback chain of models: each node gets MAX_ATTEMPTS retries before
// moving to the next node. Throws the last error once the whole chain is exhausted.
export function buildChainAdapter(chain: ModelTier[], apiKeys: ApiKeys): StoryProviderAdapter {
  async function withFallback<T>(label: string, call: (adapter: StoryProviderAdapter) => Promise<T>): Promise<T> {
    let lastErr: unknown = new Error('No models configured');
    for (const tier of chain) {
      const apiKey = getTierApiKey(apiKeys, tier);
      if (!apiKey) {
        lastErr = new Error(`No API key configured for ${tier.provider}`);
        logError(`providers/index:chain:${label}:${tier.provider}/${tier.model}`, lastErr);
        continue;
      }
      const adapter = buildAdapter(tier, apiKey);
      try {
        return await retry(() => call(adapter), `providers/index:chain:${label}:${tier.provider}/${tier.model}`);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  }

  return {
    complete: p => withFallback('complete', a => a.complete(p)),
    stream: (p, cb) => withFallback('stream', a => a.stream(p, cb)),
    chat: (sys, msgs) => withFallback('chat', a => a.chat(sys, msgs)),
    validateKey: async () => {
      const first = chain[0];
      if (!first) return false;
      const apiKey = getTierApiKey(apiKeys, first);
      if (!apiKey) return false;
      return buildAdapter(first, apiKey).validateKey();
    },
  };
}

// Text workflows only — the type check means a bad saved config can never hand an audio workflow to an LLM call.
export function getWorkflowForFeature(config: AppConfig, feature: TextFeature): TextWorkflow | undefined {
  return config.workflows.find((w): w is TextWorkflow => w.type === 'text' && w.enabled && w.features.includes(feature));
}

export function hasFeatureProvider(config: AppConfig, feature: TextFeature): boolean {
  if (LLM_STUB) return true;
  const workflow = getWorkflowForFeature(config, feature);
  return !!workflow && workflow.models.length > 0;
}

export function getFeatureProvider(config: AppConfig, feature: TextFeature): StoryProviderAdapter {
  if (LLM_STUB) return stubAdapter;
  const workflow = getWorkflowForFeature(config, feature);
  if (!workflow) throw new Error(`No enabled workflow configured for "${feature}"`);
  return buildChainAdapter(workflow.models, config.apiKeys);
}

/** `feature`'s own model when a workflow has it ticked, otherwise `fallback`. For features split out
 * of a bigger one (furnishing out of dungeon generation) — saved configs never pick up a newly added
 * feature, so an unticked one keeps running on the model it always did. */
export function getFeatureProviderOr(config: AppConfig, feature: TextFeature, fallback: StoryProviderAdapter): StoryProviderAdapter {
  return hasFeatureProvider(config, feature) ? getFeatureProvider(config, feature) : fallback;
}

export function getImageProvider(config: AppConfig) {
  return {
    validateKey: () => openaiValidateImageKey(config.apiKeys.openai),
  };
}
