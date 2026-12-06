// The plot hook pool's normalizer: an admin's or a co-GM's prose (Admin → Plot Hooks, the GM's catalog) made into the
// skeleton the VDM reads at selection time (session-processor/sessionQuests.ts). See buildPlotHookNormalizePrompt.
import type { PlotHook } from 'shared';
import { getConfig, readCampaignFile, readPlotHooks, writeCampaignFile, writePlotHooks } from './storage.ts';
import { getFeatureProvider } from './providers/index.ts';
import { buildPlotHookNormalizePrompt } from './prompts.ts';
import { parseLlmJson } from './utils/llmJson.ts';

export type NormalizedPlotHook = Pick<PlotHook, 'title' | 'tags' | 'structuralRequirements' | 'beats'>;

export async function normalizePlotHook(rawText: string): Promise<NormalizedPlotHook> {
  const config = await getConfig();
  const raw = await getFeatureProvider(config, 'plotHookNormalize').complete(buildPlotHookNormalizePrompt(rawText));
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return parseLlmJson<NormalizedPlotHook>(cleaned);
}

// A co-GM game's own copy (docs/CO-GM.md, chunk 5a): written the first time its GM saves, in the game's folder, same
// shape. Until then — and always in a full-AI game, which never gets one — the game reads the shared pool.
const GAME_FILE = 'plot-hooks.json';

export async function gamePlotHooks(cid: string): Promise<PlotHook[]> {
  const own = await readCampaignFile(cid, GAME_FILE);
  return own === null ? readPlotHooks() : JSON.parse(own) as PlotHook[];
}

export async function saveGamePlotHooks(cid: string, hooks: PlotHook[]): Promise<void> {
  await writeCampaignFile(cid, GAME_FILE, JSON.stringify(hooks, null, 2));
}

/** Records that a pool hook has been committed to a campaign — checked at selection time so the same hook is never
 * picked for a campaign twice. In the game's own copy when it has one, else the shared pool. */
export async function markPlotHookUsed(hookId: string, campaignId: string): Promise<void> {
  const own = (await readCampaignFile(campaignId, GAME_FILE)) !== null;
  const hooks = own ? await gamePlotHooks(campaignId) : await readPlotHooks();
  const hook = hooks.find(h => h.id === hookId);
  if (!hook) return;
  hook.usedIn.push({ campaignId, usedAt: new Date().toISOString() });
  await (own ? saveGamePlotHooks(campaignId, hooks) : writePlotHooks(hooks));
}
