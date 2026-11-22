// Autoplay runs everything on the local model (docs/AUTOPLAY-PLAN.md, Max 2026-11-22: a strong game on 20b carries over
// to paid models). For this process only — config.json is never written — every text workflow points at one local
// custom provider, audio workflows and image generation are off, and the paid API keys are blanked, so a code path
// that skips the workflows fails instead of charging. Same store-read override as experiments/dm-model.ts.
//   LOCAL_MODEL (default openai/gpt-oss-20b) — a model one of the text custom providers lists.
import { getConfig, readCustomProviders } from '@/storage.ts';
import { getTextStore } from '@/storage/index.ts';
import { resolveTier, buildAdapter, type StoryProviderAdapter } from '@/providers/index.ts';
import type { CustomProvider, ModelTier } from 'shared';

export const LOCAL_MODEL = process.env.LOCAL_MODEL ?? 'openai/gpt-oss-20b';

async function localProvider(): Promise<CustomProvider & { type: 'text' }> {
  const found = (await readCustomProviders()).find((p): p is CustomProvider & { type: 'text' } => p.type === 'text' && (p as { models?: string[] }).models?.includes(LOCAL_MODEL) === true);
  if (!found) throw new Error(`No text custom provider lists ${LOCAL_MODEL} (custom-providers.json) — add it in Settings first.`);
  return found;
}

/** The local model's tier, as a workflow would list it. */
export async function localTier(): Promise<ModelTier> {
  return { provider: 'customProvider', providerId: (await localProvider()).id, model: LOCAL_MODEL };
}

/** An adapter straight onto the local model — the bot's and the judge's own calls, outside the game's workflows. */
export async function localAdapter(): Promise<StoryProviderAdapter> {
  const resolved = resolveTier(await localTier(), await readCustomProviders());
  if (!resolved) throw new Error(`${LOCAL_MODEL}: its custom provider isn't a text provider`);
  return buildAdapter(resolved.tier, '', resolved.extra);
}

/** Points every model feature at the local model for this process, then checks the config the game will read. */
export async function forceLocalOnly(): Promise<string> {
  const tier = await localTier();
  const store = getTextStore(), get = store.get.bind(store);
  store.get = async (key: string) => {
    const raw = await get(key);
    if (key !== 'config.json' || !raw) return raw;
    const config = JSON.parse(raw) as Record<string, unknown> & { workflows?: { type: string; enabled: boolean; models?: unknown[] }[]; image?: Record<string, unknown>; apiKeys?: Record<string, string> };
    config.workflows = (config.workflows ?? []).map(w => w.type === 'text' ? { ...w, models: [tier] } : { ...w, enabled: false });
    config.image = { ...(config.image ?? {}), generateMaps: false, generateWorldMap: false, generateTilesets: false, generateStoryboard: false, generateBestiaryPortraits: false, generatePropImages: false };
    config.apiKeys = Object.fromEntries(Object.keys(config.apiKeys ?? {}).map(k => [k, '']));
    delete config.tiers;
    return JSON.stringify(config);
  };
  const config = await getConfig();
  const paid = config.workflows.filter(w => w.type === 'text' && w.models.some(m => m.provider !== 'customProvider' || m.model !== LOCAL_MODEL));
  if (paid.length || config.workflows.some(w => w.type === 'audio' && w.enabled) || Object.values(config.apiKeys).some(Boolean)) {
    throw new Error(`local-only override didn't hold (${paid.map(w => w.name).join(', ') || 'audio/keys'}) — refusing to run`);
  }
  return `${LOCAL_MODEL} via ${(await localProvider()).name}`;
}
