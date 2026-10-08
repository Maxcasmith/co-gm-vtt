// EXPERIMENTS ONLY. Points the DM reply (feature dmChatResponse) at one model for this process, in place
// of the configured fallback chain (its first entry is the local Qwen). The config file is never
// written — the text store's read of it is rewritten in memory.
//   DM=<provider>/<model> is required (no default — a paid model only runs when named); DM_EFFORT=low|medium|high (default: the configured one)
import { getTextStore } from '@/storage/index.ts';

export function overrideDmModel(): string {
  // No default: a paid model is only ever used when named.
  if (!process.env.DM) throw new Error('Set DM=<provider>/<model> — no default, so nothing paid runs by accident.');
  const [provider, ...rest] = process.env.DM.split('/');
  const model = rest.join('/');
  const store = getTextStore(), get = store.get.bind(store);
  store.get = async (key: string) => {
    const raw = await get(key);
    if (key !== 'config.json' || !raw) return raw;
    const config = JSON.parse(raw) as { workflows: { features: string[]; models: { provider: string; model: string; effort?: string }[] }[] };
    for (const w of config.workflows) if (w.features.includes('dmChatResponse')) {
      const node = w.models.find(m => m.provider === provider && m.model === model) ?? { provider: provider!, model };
      w.models = [process.env.DM_EFFORT ? { ...node, effort: process.env.DM_EFFORT } : node];
    }
    return JSON.stringify(config);
  };
  return `${provider}/${model}${process.env.DM_EFFORT ? ` (effort ${process.env.DM_EFFORT})` : ''}`;
}
