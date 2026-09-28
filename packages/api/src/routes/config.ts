import { Router } from 'express';
import type { AiFeature, AppConfig, ModelTier } from 'shared';
import { AUDIO_FEATURES } from 'shared';
import { getConfig, saveConfig, keysFromEnv } from '../storage.ts';
import { getImageProvider, buildAdapter, getTierApiKey } from '../providers/index.ts';
import { requireAdmin } from './admin.ts';
import { logError } from '../logger.ts';

export const configRouter = Router();

const ENV_KEY_PLACEHOLDER = '(set in server environment)';

// GamePage reads this unauthenticated to pick up narration settings, so the endpoint itself must
// stay open — but the password is write-only from here on, never echoed back to any caller.
// `platform` isn't part of the persisted AppConfig — it's derived from DEPLOY_TARGET (set only by
// the web SaaS deployment; unset/anything else means the Electron app) so the client's
// AppMetaProvider can tell which build it's running in without hardcoding it.
configRouter.get('/', async (_req, res) => {
  const config = await getConfig();
  const platform = process.env.DEPLOY_TARGET === 'saas' ? 'web' : 'desktop';
  // Non-SRD content (Artificer, Aasimar, most backgrounds/feats) is pickable only in development.
  const srdOnly = process.env.NODE_ENV !== 'development';
  // SaaS keys live in env and never leave the server — the client only learns which ones are set.
  const apiKeys = keysFromEnv()
    ? Object.fromEntries(Object.entries(config.apiKeys).map(([k, v]) => [k, v ? ENV_KEY_PLACEHOLDER : '']))
    : config.apiKeys;
  res.json({ ...config, apiKeys, adminPassword: '', platform, srdOnly });
});

const isHttpUrl = (s: string | undefined) => { try { return /^https?:$/.test(new URL(s ?? '').protocol); } catch { return false; } };
const isAudioFeature = (f: AiFeature) => (AUDIO_FEATURES as readonly string[]).includes(f);

// The modal already keeps these apart; this is the backstop against a hand-edited or stale client
// save. Returns why the workflows are invalid, or null if they're fine.
export function workflowsError(workflows: AppConfig['workflows']): string | null {
  const owners = new Map<AiFeature, string>();
  for (const w of workflows) {
    const { name } = w;
    if (w.type !== 'text' && w.type !== 'audio') return `Workflow "${name}" has no valid type`;
    const audio = w.type === 'audio';
    const wrong = (w.features as AiFeature[]).find(f => isAudioFeature(f) !== audio);
    if (wrong) return `${audio ? 'Audio' : 'Text'} workflow "${w.name}" can't handle "${wrong}"`;
    if (audio && (!Array.isArray(w.voices) || w.voices.length > 1)) return `Audio workflow "${w.name}" must have at most one voice`;
    const custom = audio ? w.voices.find(v => v.provider === 'custom') : undefined;
    if (custom && !isHttpUrl(custom.host)) return `Audio workflow "${w.name}" needs a host starting with http:// or https://`;
    if (custom && ![custom.endpoint, custom.textAttribute, custom.voiceAttribute, custom.voiceName].every(f => f?.trim())) return `Audio workflow "${w.name}" needs an endpoint, text attribute, voice attribute and voice name`;
    if (custom && custom.textAttribute === custom.voiceAttribute) return `Audio workflow "${w.name}" can't send text and voice under the same attribute`;
    if (!audio && !Array.isArray(w.models)) return `Text workflow "${w.name}" has no model chain`;
    if (!w.enabled) continue;
    for (const f of w.features) {
      const other = owners.get(f);
      if (other) return `"${f}" is claimed by both "${other}" and "${w.name}"`;
      owners.set(f, w.name);
    }
  }
  return null;
}

// Only the admin Settings UI issues PUTs, so gate the write side on the current admin password —
// otherwise an unauthenticated PUT could hand over admin access by setting a new one.
configRouter.put('/', async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const incoming = req.body as AppConfig;
  const invalid = workflowsError(incoming.workflows ?? []);
  if (invalid) { res.status(400).json({ error: invalid }); return; }
  // Blank adminPassword field means "leave it as-is" (the current one is never sent back to the client to prefill).
  if (!incoming.adminPassword?.trim()) {
    const current = await getConfig();
    incoming.adminPassword = current.adminPassword;
  }
  await saveConfig(incoming);
  res.json({ ok: true });
});

configRouter.post('/test', async (req, res) => {
  const config = await getConfig();
  try {
    const ok = await getImageProvider(config).validateKey();
    res.json({ ok, message: ok ? 'Connection successful' : 'Invalid API key' });
  } catch (err) {
    logError('routes/config:test', err);
    const message = err instanceof Error ? err.message : 'Connection failed';
    res.json({ ok: false, message });
  }
});

configRouter.post('/test-chain', async (req, res) => {
  const { chain } = req.body as { chain: ModelTier[] };
  // Voices aren't LLMs — audio workflows test through the voice preview instead.
  if (!Array.isArray(chain) || chain.some(node => !node.model || node.provider === ('browser' as string))) { res.status(400).end(); return; }
  const config = await getConfig();
  const results = await Promise.all(chain.map(async node => {
    try {
      const apiKey = getTierApiKey(config.apiKeys, node.provider);
      if (!apiKey) return 'fail' as const;
      const ok = await buildAdapter(node, apiKey).validateKey();
      return ok ? 'ok' as const : 'fail' as const;
    } catch (err) {
      logError('routes/config:test-chain', err);
      return 'fail' as const;
    }
  }));
  res.json({ results });
});
