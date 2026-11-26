import { Router } from 'express';
import type { AiFeature, AppConfig, CustomParam, CustomProvider, ImageTier, ModelTier } from 'shared';
import { workflowTypeOf, CONTENT_SOURCES, SUBCLASSES, enabledSourceSet, playable, spellSourceId } from 'shared';
import { ALL_SPELLS } from './spells.ts';
import { getConfig, saveConfig, keysFromEnv, readCustomProviders, writeCustomProviders } from '../storage.ts';
import { buildAdapter, getTierApiKey, resolveTier } from '../providers/index.ts';
import { resolveImageTier } from '../providers/imageChain.ts';
import { openaiValidateImageKey } from '../providers/openai.ts';
import { customValidateKey } from '../providers/custom.ts';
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
  // SaaS keys live in env and never leave the server — the client only learns which ones are set.
  const apiKeys = keysFromEnv()
    ? Object.fromEntries(Object.entries(config.apiKeys).map(([k, v]) => [k, v ? ENV_KEY_PLACEHOLDER : '']))
    : config.apiKeys;
  // Custom provider keys are only read back through the admin-gated /custom-providers route.
  const customProviders = config.customProviders.map(p => p.type === 'audio' ? p : { ...p, apiKey: '' });
  res.json({ ...config, apiKeys, customProviders, adminPassword: '', platform, isDev: process.env.NODE_ENV === 'development', enabledSources: [...enabledSourceSet(config.enabledSources)] });
});

const isHttpUrl = (s: string | undefined) => { try { return /^https?:$/.test(new URL(s ?? '').protocol); } catch { return false; } };

// The modal already keeps these apart; this is the backstop against a hand-edited or stale client
// save. Returns why the workflows are invalid, or null if they're fine. Also run against a new
// custom providers list, so deleting a provider (or a model/voice) a workflow still uses is refused.
export function workflowsError(workflows: AppConfig['workflows'], providers: CustomProvider[] = []): string | null {
  const owners = new Map<AiFeature, string>();
  for (const w of workflows) {
    const { name } = w;
    if (w.type !== 'text' && w.type !== 'audio' && w.type !== 'image') return `Workflow "${name}" has no valid type`;
    const label = `${w.type[0]!.toUpperCase()}${w.type.slice(1)} workflow "${w.name}"`;
    if (!Array.isArray(w.features)) return `${label} has no features list`;
    const wrong = (w.features as AiFeature[]).find(f => workflowTypeOf(f) !== w.type);
    if (wrong) return `${label} can't handle "${wrong}"`;
    const audio = w.type === 'audio';
    if (audio && (!Array.isArray(w.voices) || w.voices.length > 1)) return `Audio workflow "${w.name}" must have at most one voice`;
    const custom = audio ? w.voices.find(v => v.provider === 'custom') : undefined;
    if (custom && !isHttpUrl(custom.host)) return `Audio workflow "${w.name}" needs a host starting with http:// or https://`;
    if (custom && ![custom.endpoint, custom.textAttribute, custom.voiceAttribute, custom.voiceName].every(f => f?.trim())) return `Audio workflow "${w.name}" needs an endpoint, text attribute, voice attribute and voice name`;
    if (custom && custom.textAttribute === custom.voiceAttribute) return `Audio workflow "${w.name}" can't send text and voice under the same attribute`;
    if (w.type !== 'audio' && !Array.isArray(w.models)) return `${label} has no model chain`;
    const refs = w.type === 'audio'
      ? w.voices.flatMap(v => v.provider === 'customProvider'
        ? [v.voice, ...w.npcVoices?.male ?? [], ...w.npcVoices?.female ?? []].map(option => ({ id: v.providerId, option }))
        : [])
      : w.models.flatMap(m => m.provider === 'customProvider' ? [{ id: m.providerId, option: m.model }] : []);
    for (const ref of refs) {
      const p = providers.find(c => c.id === ref.id);
      if (p?.type !== w.type) return `${label} uses a custom ${w.type} provider that doesn't exist`;
      const options: string[] = p.type === 'audio' ? p.voices : p.models;
      if (!options.includes(ref.option)) return `${label} uses "${ref.option}", which "${p.name}" no longer lists`;
    }
    if (!w.enabled) continue;
    for (const f of w.features) {
      const other = owners.get(f);
      if (other) return `"${f}" is claimed by both "${other}" and "${w.name}"`;
      owners.set(f, w.name);
    }
  }
  return null;
}

// Keys a param can't take: the request fields the server sets itself.
const RESERVED_TEXT_PARAMS = ['model', 'messages', 'stream'];
const RESERVED_IMAGE_PARAMS = ['model', 'prompt', 'size', 'n', 'image', 'background', 'output_format'];

function paramsError(name: string, params: CustomParam[], reserved: string[]): string | null {
  if (!Array.isArray(params)) return `"${name}" has no params list`;
  const keys = params.map(p => p.key?.trim());
  if (keys.some(k => !k)) return `"${name}" has a param with no key`;
  const dup = keys.find((k, i) => keys.indexOf(k) !== i);
  if (dup) return `"${name}" sets "${dup}" twice`;
  const clash = keys.find(k => reserved.includes(k!));
  return clash ? `"${name}" can't set "${clash}" as a param — the request already sends it` : null;
}

const listError = (name: string, what: string, list: unknown) =>
  !Array.isArray(list) || !list.length || list.some(v => typeof v !== 'string' || !v.trim()) ? `"${name}" needs at least one ${what}, none blank` : null;

/** Why a custom providers list is invalid on its own terms, or null. */
export function customProvidersError(providers: CustomProvider[]): string | null {
  if (!Array.isArray(providers)) return 'Custom providers must be a list';
  const ids = new Set<string>();
  for (const p of providers) {
    const name = p.name?.trim();
    if (!p.id || ids.has(p.id)) return 'Every custom provider needs a unique id';
    ids.add(p.id);
    if (!name) return 'Every custom provider needs a name';
    if (p.type === 'text') {
      if (!isHttpUrl(p.baseUrl)) return `"${name}" needs a base URL starting with http:// or https://`;
      const err = listError(name, 'model', p.models) ?? paramsError(name, p.params, RESERVED_TEXT_PARAMS);
      if (err) return err;
    } else if (p.type === 'image') {
      if (!isHttpUrl(p.baseUrl)) return `"${name}" needs a base URL starting with http:// or https://`;
      if (typeof p.transparent !== 'boolean' || typeof p.reference !== 'boolean') return `"${name}" must say whether it does transparent backgrounds and reference images`;
      const err = listError(name, 'model', p.models) ?? paramsError(name, p.params, RESERVED_IMAGE_PARAMS);
      if (err) return err;
    } else if (p.type === 'audio') {
      if (!isHttpUrl(p.host)) return `"${name}" needs a host starting with http:// or https://`;
      if (![p.endpoint, p.textAttribute, p.voiceAttribute].every(f => f?.trim())) return `"${name}" needs an endpoint, text attribute and voice attribute`;
      if (p.textAttribute === p.voiceAttribute) return `"${name}" can't send text and voice under the same attribute`;
      const err = listError(name, 'voice', p.voices) ?? paramsError(name, p.params, [p.textAttribute, p.voiceAttribute]);
      if (err) return err;
    } else {
      return `"${name}" has no valid type`;
    }
  }
  return null;
}

// Desktop only: providers point at the machine's own LAN servers, and the file lives on its disk.
configRouter.get('/custom-providers', async (req, res) => {
  if (keysFromEnv()) { res.status(404).end(); return; }
  if (!await requireAdmin(req, res)) return;
  res.json(await readCustomProviders());
});

configRouter.put('/custom-providers', async (req, res) => {
  if (keysFromEnv()) { res.status(404).end(); return; }
  if (!await requireAdmin(req, res)) return;
  const incoming = req.body as CustomProvider[];
  const invalid = customProvidersError(incoming) ?? workflowsError((await getConfig()).workflows, incoming);
  if (invalid) { res.status(400).json({ error: invalid }); return; }
  await writeCustomProviders(incoming);
  res.json({ ok: true });
});

// Only the admin Settings UI issues PUTs, so gate the write side on the current admin password —
// otherwise an unauthenticated PUT could hand over admin access by setting a new one.
// Admin → Content Sources: every source, whether it's on, and what it holds — and the toggle, which writes only
// enabledSources (the full-config PUT below would carry stale copies of everything else).
configRouter.get('/sources', async (_req, res) => {
  const enabled = enabledSourceSet((await getConfig()).enabledSources);
  res.json(CONTENT_SOURCES.map(s => {
    const only = new Set([s.id]);
    const p = playable(only);
    const counts = {
      spells: ALL_SPELLS.filter(sp => spellSourceId(sp) === s.id).length,
      classes: p.classes.length,
      subclasses: Object.values(SUBCLASSES).flat().filter(sc => sc.source === s.id).length,
      species: p.species.length,
      backgrounds: p.backgrounds.length + p.homebrewBackgrounds.length,
      feats: p.feats.length + p.originFeats.length + p.homebrewOriginFeats.length + p.fightingStyles.length,
    };
    return { id: s.id, label: s.label, alwaysOn: 'alwaysOn' in s, enabled: enabled.has(s.id), counts };
  }));
});

configRouter.put('/sources', async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const ids = (req.body as { enabledSources?: unknown }).enabledSources;
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) { res.status(400).json({ error: 'enabledSources must be a list of source ids' }); return; }
  const enabledSources = [...enabledSourceSet(ids)].filter(id => id !== 'srd'); // the SRD is always on; nothing to store
  await saveConfig({ ...await getConfig(), enabledSources });
  res.json({ ok: true, enabledSources: [...enabledSourceSet(enabledSources)] });
});

configRouter.put('/', async (req, res) => {
  if (!await requireAdmin(req, res)) return;
  const incoming = req.body as AppConfig;
  // Providers come from the local file, never the client (its copy has the keys blanked).
  const invalid = workflowsError(incoming.workflows ?? [], await readCustomProviders());
  if (invalid) { res.status(400).json({ error: invalid }); return; }
  // Blank adminPassword field means "leave it as-is" (the current one is never sent back to the client to prefill).
  if (!incoming.adminPassword?.trim()) {
    const current = await getConfig();
    incoming.adminPassword = current.adminPassword;
  }
  await saveConfig(incoming);
  res.json({ ok: true });
});

// Image chains test each card on its own: OpenAI by its key, a custom server by its /models list. Custom servers
// resolve from the saved providers file, so the host is never the caller's.
configRouter.post('/test-image-chain', async (req, res) => {
  const { chain } = req.body as { chain: ImageTier[] };
  if (!Array.isArray(chain) || chain.some(node => !node?.model)) { res.status(400).end(); return; }
  const config = await getConfig();
  const results = await Promise.all(chain.map(async node => {
    try {
      const resolved = resolveImageTier(node, config);
      if (!resolved) return 'fail' as const;
      const ok = node.provider === 'openai' ? await openaiValidateImageKey(resolved.call.apiKey) : await customValidateKey(resolved.call.baseUrl.replace(/\/+$/, ''), resolved.call.apiKey);
      return ok ? 'ok' as const : 'fail' as const;
    } catch (err) {
      logError('routes/config:test-image-chain', err);
      return 'fail' as const;
    }
  }));
  res.json({ results });
});

configRouter.post('/test-chain', async (req, res) => {
  const { chain } = req.body as { chain: ModelTier[] };
  // Voices aren't LLMs — audio workflows test through the voice preview instead.
  if (!Array.isArray(chain) || chain.some(node => !node.model || node.provider === ('browser' as string))) { res.status(400).end(); return; }
  const config = await getConfig();
  const results = await Promise.all(chain.map(async node => {
    try {
      // Custom providers resolve from the saved file, so the host is never the caller's.
      const resolved = resolveTier(node, config.customProviders);
      if (!resolved) return 'fail' as const;
      const apiKey = getTierApiKey(config.apiKeys, resolved.tier);
      if (!apiKey && node.provider !== 'customProvider') return 'fail' as const;
      const ok = await buildAdapter(resolved.tier, apiKey, resolved.extra).validateKey();
      return ok ? 'ok' as const : 'fail' as const;
    } catch (err) {
      logError('routes/config:test-chain', err);
      return 'fail' as const;
    }
  }));
  res.json({ results });
});
