import { useEffect, useState } from 'react';
import type { StoryProvider } from 'shared';

export type ModelCatalog = { id: StoryProvider; label: string; models: { id: string; label: string; supportsEffort?: boolean }[] }[];

// Fallback used for the instant first render — and if /api/models is unreachable. Mirrors db/seed's newest models seed
// (20261019120000_seed_models_2026_10.sql); keep the two in step.
export const LOCAL_STORY_PROVIDERS: ModelCatalog = [
  {
    id: 'claude',
    label: 'Claude (Anthropic)',
    models: [
      { id: 'claude-fable-5-1', label: 'Claude Fable 5.1' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI (GPT)',
    models: [
      { id: 'gpt-6-astra', label: 'GPT-6 Astra', supportsEffort: true },
      { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', supportsEffort: true },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna', supportsEffort: true },
      { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', supportsEffort: true },
      { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', supportsEffort: true },
      { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', supportsEffort: true },
      { id: 'gpt-5.5', label: 'GPT-5.5', supportsEffort: true },
      { id: 'gpt-5.4', label: 'GPT-5.4', supportsEffort: true },
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini', supportsEffort: true },
    ],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek V4.1 Flash', supportsEffort: true },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', supportsEffort: true },
    ],
  },
  {
    id: 'kimi',
    label: 'Kimi (Moonshot AI)',
    models: [
      { id: 'kimi-k3', label: 'Kimi K3', supportsEffort: true },
      { id: 'kimi-k2.6', label: 'Kimi K2.6' },
      { id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code' },
    ],
  },
  {
    id: 'qwen',
    label: 'Qwen (Alibaba)',
    models: [
      { id: 'qwen3.8-max', label: 'Qwen3.8 Max' },
      { id: 'qwen3.8-flash', label: 'Qwen3.8 Flash' },
    ],
  },
];

const API = `http://${window.location.hostname}:3001`;

// Renders from LOCAL_STORY_PROVIDERS immediately, then swaps in the DB-backed list once
// /api/models resolves — avoids an empty/flickering select while the fetch is in flight.
export function useModelCatalog(): ModelCatalog {
  const [catalog, setCatalog] = useState<ModelCatalog>(LOCAL_STORY_PROVIDERS);

  useEffect(() => {
    fetch(`${API}/api/models`)
      .then(r => r.json())
      .then((data: ModelCatalog) => { if (data.length) setCatalog(data); })
      .catch(() => { });
  }, []);

  return catalog;
}
