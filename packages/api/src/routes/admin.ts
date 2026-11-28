import { Router } from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { randomUUID } from 'crypto';
import { slugifyTheme, iconSlug } from 'shared';
import { z } from 'zod';
import type { Dungeon, DungeonMaterialSpec, PlotHook, PuzzleTemplate } from 'shared';
import { CAMPAIGNS_DIR, getCharacter, PROPS_DIR, TILESETS_DIR, ICONS_DIR, getConfig, getWorldMeta, listCampaigns, loadDungeons, readPlotHooks, writePlotHooks, readPuzzleTemplates, writePuzzleTemplates, deleteCampaign, campaignDeleteBlocker } from '../storage.ts';
import { getTextStore, getMediaStore } from '../storage/index.ts';
import { saveCampaignAsAdventure, slugifyAdventureName, uniqueAdventureSlug, SAVED_ADVENTURES_DIR } from '../adventures/storage.ts';
import { findCreatureUsage, deleteUnusedResources, type ResourceCleanupRequest } from '../resourceUsage.ts';
import { generateExtendedTileset } from '../dungeon/tilesets.ts';
import { generatePropSpriteBatch, previewGridCells } from '../dungeon/props.ts';
import type { PendingProp } from '../dungeon/props.ts';
import { generateIconsForItems } from '../dungeon/icons.ts';
import type { PendingIcon } from '../dungeon/icons.ts';
import { deleteCreatureResource, parseStorageKey } from '../dungeon/creatureCatalogue.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { imageGenerator } from '../providers/imageChain.ts';
import { buildPlotHookNormalizePrompt } from '../prompts.ts';
import { normalizePuzzle } from '../dungeon/puzzlePool.ts';
import { directStoryboard } from '../storyboard/pipeline.ts';
import { campaignPackFor, characterPackFor } from '../storyboard/load.ts';
import { archiveStoryboard, archivedAsset, forgetArchivedAsset, startDrawingArchived, getArchivedStoryboard, listStoryboardArchive } from '../storyboard/archive.ts';
import type { SourcePack } from '../storyboard/sourcePack.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { parsePageParams } from '../utils/pagination.ts';
import { logError } from '../logger.ts';
import { clearCampaignRuntimeState } from '../state.ts';
import { isAdminRequest, issueAdminToken, verifyAdminLogin } from '@/adminAuth.ts';

export const adminRouter = Router();

// Async so its callers, which all await it, stay unchanged.
export async function requireAdmin(req: Request, res: Response): Promise<boolean> {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }
  return true;
}

// The license owner's account password (see adminAuth.ts) in, a short-lived admin token out.
adminRouter.post('/auth', async (req, res) => {
  const { password } = (req.body ?? {}) as { password?: unknown };
  try {
    if (await verifyAdminLogin(password)) { res.json({ ok: true, token: issueAdminToken() }); return; }
  } catch (err) {
    logError('routes/admin:auth', err);
  }
  res.json({ ok: false });
});

// Admin → Storyboards: runs the storyboard director passes (text only, no images) on a written brief or a saved game,
// and returns every pass's output with the assembled film.
const storyboardRequest = z.union([
  z.object({ campaignId: z.string().regex(/^[\w-]+$/), characterId: z.string().regex(/^[\w-]+$/).optional() }),
  z.object({
    kind: z.enum(['character', 'campaign', 'dungeon']),
    title: z.string().trim().min(1).max(200),
    material: z.string().trim().min(1).max(24000),
    appearance: z.string().trim().max(2000).optional(),
    hidden: z.array(z.string().trim().min(1).max(200)).max(40).optional(),
  }),
]);

adminRouter.post('/storyboards/direct', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const parsed = storyboardRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pick a saved game, or choose a type and enter a title and material within the field limits.' });
    return;
  }
  const body = parsed.data;
  const pack: SourcePack | null = 'campaignId' in body
    ? body.characterId ? await characterPackFor(body.campaignId, body.characterId) : await campaignPackFor(body.campaignId)
    : {
      kind: body.kind, title: body.title, sections: [{ label: body.kind === 'character' ? 'Backstory' : 'Material', text: body.material }], hidden: body.hidden ?? [],
      ...(body.kind === 'character' ? { hero: { name: body.title, hasPortrait: false, ...(body.appearance ? { appearance: body.appearance } : {}) } } : {}),
    };
  if (!pack) { res.status(404).json({ error: 'That game has no storyboard material (no character backstory, world or crawl).' }); return; }
  try {
    const direction = await directStoryboard(getFeatureProvider(await getConfig(), 'storyboardCaptions'), pack);
    const archiveId = await archiveStoryboard(direction, {
      source: 'admin', ...('campaignId' in body ? { campaignId: body.campaignId, ...(body.characterId ? { characterId: body.characterId } : {}) } : {}),
    });
    res.json({ ...direction, archiveId });
  } catch (err) {
    logError('routes/admin:storyboards', err);
    res.status(502).json({ error: 'The Storyboard Captions workflow did not return a usable draft. Check the workflow and API log.' });
  }
});

// The storyboard archive: every directed run, newest first, and one run in full to replay.
adminRouter.get('/storyboards/archive', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json(await listStoryboardArchive());
});

adminRouter.get('/storyboards/archive/:id', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const entry = await getArchivedStoryboard(req.params.id ?? '');
  if (!entry) { res.status(404).json({ error: 'No archived storyboard with that id.' }); return; }
  res.json(entry);
});

// Starts drawing one archived storyboard's images in the background — a paid call per image, only ever on the admin's
// click. The page follows progress by re-reading the run (GET /storyboards/archive/:id).
adminRouter.post('/storyboards/archive/:id/images', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const id = req.params.id ?? '';
  const entry = await getArchivedStoryboard(id);
  if (!entry) { res.status(404).json({ error: 'No archived storyboard with that id.' }); return; }
  const generate = imageGenerator(await getConfig(), 'storyboardImages');
  if (!generate) { res.status(400).json({ error: 'No image model is set up (AI Workflows → Images, or an OpenAI key).' }); return; }
  const character = entry.campaignId && entry.characterId ? await getCharacter(entry.campaignId, entry.characterId) : null;
  const portrait = character && entry.campaignId ? await getMediaStore().get(path.join(CAMPAIGNS_DIR, entry.campaignId, character.portraitPath)) : null;
  if (!(await startDrawingArchived(id, generate, portrait))) { res.status(409).json({ error: 'That storyboard is already being drawn.' }); return; }
  res.status(202).json({ started: true });
});

// Draws (or redraws) one image of an archived storyboard: forgets any old copy, then draws just that one.
adminRouter.post('/storyboards/archive/:id/images/:assetId', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const id = req.params.id ?? '';
  const assetId = req.params.assetId ?? '';
  if (!(await forgetArchivedAsset(id, assetId))) { res.status(404).json({ error: 'No such image, or that storyboard is being drawn.' }); return; }
  const generate = imageGenerator(await getConfig(), 'storyboardImages');
  if (!generate) { res.status(400).json({ error: 'No image model is set up (AI Workflows → Images, or an OpenAI key).' }); return; }
  const entry = await getArchivedStoryboard(id);
  const character = entry?.campaignId && entry.characterId ? await getCharacter(entry.campaignId, entry.characterId) : null;
  const portrait = character && entry?.campaignId ? await getMediaStore().get(path.join(CAMPAIGNS_DIR, entry.campaignId, character.portraitPath)) : null;
  if (!(await startDrawingArchived(id, generate, portrait, new Set([assetId])))) { res.status(409).json({ error: 'That storyboard is already being drawn.' }); return; }
  res.status(202).json({ started: true });
});

// An archived storyboard's drawn image. Not gated: an <img> can't send the admin header, and the file names are opaque.
adminRouter.get('/storyboards/archive/:id/asset/:file', async (req, res) => {
  const data = await archivedAsset(req.params.id ?? '', req.params.file ?? '');
  if (!data) { res.status(404).json({ error: 'Storyboard image not found' }); return; }
  res.type(path.extname(req.params.file ?? '')).send(data);
});

adminRouter.get('/campaigns', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json(await listCampaigns());
});

adminRouter.delete('/campaigns/:id', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const campaignId = req.params['id']!;
  const blocker = await campaignDeleteBlocker(campaignId);
  if (blocker) { res.status(409).json({ error: blocker }); return; }
  try {
    const { resources } = req.body as { resources?: ResourceCleanupRequest };
    let messages: string[] = [];
    if (resources && (resources.tiles || resources.creatures || resources.props)) {
      // Every dungeon the campaign kept — see the same loop in routes/campaigns.ts.
      for (const dungeon of await loadDungeons(campaignId)) {
        messages = messages.concat(await deleteUnusedResources(dungeon, resources, { excludeId: campaignId, excludeKind: 'campaign' }));
      }
    }
    await deleteCampaign(campaignId);
    clearCampaignRuntimeState(campaignId);
    res.json({ ok: true, messages });
  } catch (err) {
    logError('routes/admin:deleteCampaign', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// Catalogue templates are reused across every dungeon (see dungeon/creatureCatalogue.ts) — refuse to
// delete one while any campaign or saved adventure still references it, same guard shape
// deleteUnusedResources uses for the bulk campaign-delete cleanup path. Takes the storage key
// ("<setting>/<tone>/<type>/<size>/<slug>") the bestiary manifest lists as `slug`.
adminRouter.delete('/creatures/*splat', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const raw = (req.params as { splat?: string[] | string }).splat;
  const segments = (Array.isArray(raw) ? raw : String(raw ?? '').split('/')).filter(Boolean);
  const key = segments.join('/');
  if (!parseStorageKey(key) || !segments.every(s => slugifyTheme(s) === s)) {
    res.status(404).json({ ok: false, error: 'Creature not found' });
    return;
  }
  try {
    const usage = await findCreatureUsage(key);
    if (usage.length) {
      res.status(409).json({ ok: false, error: 'Still in use', usage });
      return;
    }
    await deleteCreatureResource(key);
    res.json({ ok: true });
  } catch (err) {
    logError('routes/admin:deleteCreature', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

adminRouter.delete('/campaigns/:id/chat', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const chatKey = path.join(CAMPAIGNS_DIR, req.params['id']!, 'chat.json');
  try {
    await getTextStore().delete(chatKey);
    res.json({ ok: true });
  } catch (err) {
    logError('routes/admin:deleteChat', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

adminRouter.post('/campaigns/:id/save-adventure', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const campaignSlug = req.params['id']!;
  const { name } = req.body as { name?: string };
  try {
    const meta = await getWorldMeta(campaignSlug);
    const adventureName = name || meta?.name || campaignSlug;
    const adventureSlug = await uniqueAdventureSlug(slugifyAdventureName(adventureName));
    await saveCampaignAsAdventure(campaignSlug, adventureSlug, adventureName);
    res.json({ ok: true, slug: adventureSlug });
  } catch (err) {
    logError('routes/admin:saveAdventure', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

adminRouter.delete('/campaigns/:id/sessions', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const sessionsDir = path.join(CAMPAIGNS_DIR, req.params['id']!, 'sessions');
  try {
    await getTextStore().deletePrefix(sessionsDir);
    res.json({ ok: true });
  } catch (err) {
    logError('routes/admin:deleteSessions', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// SSE, mirrors campaigns.ts's generate stream — `data: {type: 'progress'|'complete'|'error', ...}`
// lines, one per generateExtendedTileset step. Title becomes the folder/matching slug, theme is
// the prompt text — see dungeon/tilesets.ts for why those are separate fields here. Always the
// 16-tile 4x4 pipeline — the old 8-tile/2:1 mode-selection is retired, see tilesets.ts.
adminRouter.post('/tilesets/generate', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { title, theme, materials: rawMaterials } = req.body as { title?: string; theme?: string; materials?: Omit<DungeonMaterialSpec, 'category'>[] };
  const materials = (Array.isArray(rawMaterials) ? rawMaterials : [])
    .filter((m): m is Omit<DungeonMaterialSpec, 'category'> => !!m?.key?.trim() && !!m?.description?.trim())
    .slice(0, 16)
    // This manual admin tool bypasses the genre system entirely (no genre passed to
    // generateExtendedTileset below, category never read on this path) — filled in only to
    // satisfy the shared type.
    .map((m): DungeonMaterialSpec => ({ ...m, category: 'stone' }));
  if (!title?.trim() || !theme?.trim() || !materials.length) {
    res.status(400).json({ error: 'title, theme, and at least one material (key + description) are required' });
    return;
  }

  const config = await getConfig();
  const generate = imageGenerator(config, 'tilesets');
  if (!generate) {
    res.status(400).json({ error: 'No image model available — add an OpenAI key or a custom image provider' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  function send(data: object) { res.write(`data: ${JSON.stringify(data)}\n\n`); }

  try {
    await generateExtendedTileset(title, theme, materials, generate, message => send({ type: 'progress', message }));
    send({ type: 'complete' });
  } catch (err) {
    logError('routes/admin:generateExtendedTileset', err);
    send({ type: 'error', message: err instanceof Error ? err.message : 'Generation failed' });
  } finally {
    res.end();
  }
});

adminRouter.delete('/tilesets/:theme', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const theme = req.params['theme']!;
  if (slugifyTheme(theme) !== theme) {
    res.status(400).json({ error: 'Invalid theme' });
    return;
  }
  const dir = path.join(TILESETS_DIR, theme);
  try {
    await getMediaStore().deletePrefix(dir);
    res.json({ ok: true });
  } catch (err) {
    logError('routes/admin:deleteTileset', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// Prefill source for the Props tab's "test the prompt" flow — real, already-shipped prop names
// pulled from a saved adventure's dungeon, so testing the sprite prompt doesn't require spending
// money generating a whole new dungeon just to get a batch of names. The saved dungeon.json never
// kept the manifest LLM's vivid descriptions (only assignPropSpriteSrcs' bare names survive on the
// entity), so description gets a generic templated placeholder — admin can hand-edit it in the
// sidebar before firing.
const PROP_TEST_ADVENTURE_SLUG = 'the-drowned-choir-of-vessalune';

// Distinct wording from `name` (not just a copy of it) so the two fields don't read as duplicates,
// while still being non-empty so Generate doesn't require editing every row before it's usable.
function placeholderDescription(name: string): string {
  return `A weathered, dungeon-appropriate ${name.toLowerCase()}, rendered in a cohesive dark-fantasy art style.`;
}

adminRouter.get('/props/test-manifest', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  try {
    const raw = await getTextStore().get(path.join(SAVED_ADVENTURES_DIR, PROP_TEST_ADVENTURE_SLUG, 'dungeon.json'));
    if (raw === null) throw new Error('Prop test adventure dungeon.json not found');
    const dungeon = JSON.parse(raw) as Dungeon;
    const seen = new Set<string>();
    const props: PendingProp[] = [];
    for (const entity of dungeon.entities) {
      if (entity.type !== 'object' || entity.followsId) continue;
      const slug = slugifyTheme(entity.name);
      if (seen.has(slug)) continue;
      seen.add(slug);
      props.push({ slug, name: entity.name, description: placeholderDescription(entity.name) });
    }
    res.json({ props });
  } catch (err) {
    logError('routes/admin:propTestManifest', err);
    res.status(500).json({ error: 'Could not load test manifest' });
  }
});

// SSE, mirrors /tilesets/generate — fires generatePropSpriteBatch directly against a hand-picked
// list (bypassing generatePropSprites' skip-if-exists/chunking, which exist for the real dungeon
// flow, not for repeatedly re-testing the same prompt tweak). Always overwrites existing sprites.
adminRouter.post('/props/generate', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { props: rawProps } = req.body as { props?: PendingProp[] };
  const props = (Array.isArray(rawProps) ? rawProps : [])
    .filter((p): p is PendingProp => !!p?.slug?.trim() && !!p?.name?.trim() && !!p?.description?.trim())
    .slice(0, 32);
  if (!props.length) {
    res.status(400).json({ error: 'At least one prop (slug + name + description) is required' });
    return;
  }

  const config = await getConfig();
  const generate = imageGenerator(config, 'propImages');
  if (!generate) {
    res.status(400).json({ error: 'No image model available — add an OpenAI key or a custom image provider' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  function send(data: object) { res.write(`data: ${JSON.stringify(data)}\n\n`); }

  try {
    await generatePropSpriteBatch(props, generate, message => send({ type: 'progress', message }));
    send({ type: 'complete' });
  } catch (err) {
    logError('routes/admin:generatePropSpriteBatch', err);
    send({ type: 'error', message: err instanceof Error ? err.message : 'Generation failed' });
  } finally {
    res.end();
  }
});

// SSE, mirrors /props/generate. No slug in the request — the icon's storage folder/URL is always
// iconSlug(name) (see dungeon/icons.ts), so the client can predict where a finished icon will land
// straight from the name, without the server handing back a URL map.
adminRouter.post('/icons/generate', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { items: rawItems } = req.body as { items?: PendingIcon[] };
  const items = (Array.isArray(rawItems) ? rawItems : [])
    .filter((i): i is PendingIcon => !!i?.name?.trim() && !!i?.description?.trim())
    .slice(0, 64);
  if (!items.length) {
    res.status(400).json({ error: 'At least one item (name + description) is required' });
    return;
  }

  const config = await getConfig();
  const generate = imageGenerator(config, 'itemIcons');
  if (!generate) {
    res.status(400).json({ error: 'No image model available — add an OpenAI key or a custom image provider' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  function send(data: object) { res.write(`data: ${JSON.stringify(data)}\n\n`); }

  try {
    await generateIconsForItems(items, generate, config.apiKeys.openai, message => send({ type: 'progress', message }));
    send({ type: 'complete' });
  } catch (err) {
    logError('routes/admin:generateIconsForItems', err);
    send({ type: 'error', message: err instanceof Error ? err.message : 'Generation failed' });
  } finally {
    res.end();
  }
});

// Discards one generated icon (the "uncheck to discard" step of the Create Icons confirmation
// screen, or the detail sidebar's "Remove Icon"). Mirrors /tilesets/:theme's delete route.
adminRouter.delete('/icons/:slug', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const slug = req.params['slug']!;
  if (iconSlug(slug) !== slug) {
    res.status(400).json({ error: 'Invalid slug' });
    return;
  }
  const dir = path.join(ICONS_DIR, slug);
  try {
    await getMediaStore().deletePrefix(dir);
    res.json({ ok: true });
  } catch (err) {
    logError('routes/admin:deleteIcon', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// Runs the real crop/grid-detection pipeline against an already-saved source atlas — no AI call, so
// prompt/crop tweaks can be checked for free against every atlas already paid for. `file` is a
// _source filename only (never a path), same traversal guard as routes/props.ts.
adminRouter.get('/props/preview-cells/:file', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const file = req.params['file']!;
  if (path.basename(file) !== file) {
    res.status(400).json({ error: 'Invalid file' });
    return;
  }
  try {
    const sourceBuffer = await getMediaStore().get(path.join(PROPS_DIR, '_source', file));
    if (!sourceBuffer) throw new Error('Source atlas not found');
    const cells = await previewGridCells(sourceBuffer);
    res.json({ cells: cells.map(c => `data:image/png;base64,${c.toString('base64')}`) });
  } catch (err) {
    logError('routes/admin:previewGridCells', err);
    res.status(500).json({ error: 'Could not preview this atlas' });
  }
});

// ── Plot hook pool ────────────────────────────────────────────────────────────
// Global, not per-campaign — admin-authored arcs, normalized into a reusable skeleton at write
// time (see buildPlotHookNormalizePrompt) so selection/reflavor later can read a uniform shape.

type NormalizedPlotHook = Pick<PlotHook, 'title' | 'tags' | 'structuralRequirements' | 'beats'>;

async function normalizePlotHook(rawText: string): Promise<NormalizedPlotHook> {
  const config = await getConfig();
  const raw = await getFeatureProvider(config, 'plotHookNormalize').complete(buildPlotHookNormalizePrompt(rawText));
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return parseLlmJson<NormalizedPlotHook>(cleaned);
}

adminRouter.get('/plot-hooks', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { page, pageSize } = parsePageParams(req, 10);
  // Newest first, so a freshly created hook always lands on page 1 instead of wherever the
  // append-order tail happens to fall.
  const hooks = (await readPlotHooks()).slice().reverse();
  const start = (page - 1) * pageSize;
  res.json({ items: hooks.slice(start, start + pageSize), total: hooks.length });
});

adminRouter.post('/plot-hooks', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { rawText } = req.body as { rawText?: string };
  if (!rawText?.trim()) { res.status(400).json({ error: 'rawText is required' }); return; }
  try {
    const normalized = await normalizePlotHook(rawText);
    const hook: PlotHook = {
      id: randomUUID(),
      rawText,
      ...normalized,
      createdAt: new Date().toISOString(),
      usedIn: [],
    };
    const hooks = await readPlotHooks();
    await writePlotHooks([...hooks, hook]);
    res.json(hook);
  } catch (err) {
    logError('routes/admin:createPlotHook', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Normalization failed' });
  }
});

// Re-normalizes against a (possibly edited) rawText — id/createdAt/usedIn survive untouched.
adminRouter.put('/plot-hooks/:id', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { rawText } = req.body as { rawText?: string };
  if (!rawText?.trim()) { res.status(400).json({ error: 'rawText is required' }); return; }
  try {
    const hooks = await readPlotHooks();
    const existing = hooks.find(h => h.id === req.params['id']);
    if (!existing) { res.status(404).json({ error: 'Plot hook not found' }); return; }
    const normalized = await normalizePlotHook(rawText);
    const updated: PlotHook = { ...existing, rawText, ...normalized };
    await writePlotHooks(hooks.map(h => h.id === updated.id ? updated : h));
    res.json(updated);
  } catch (err) {
    logError('routes/admin:updatePlotHook', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Normalization failed' });
  }
});

adminRouter.delete('/plot-hooks/:id', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const hooks = await readPlotHooks();
  await writePlotHooks(hooks.filter(h => h.id !== req.params['id']));
  res.json({ ok: true });
});

// ── Puzzle pool ───────────────────────────────────────────────────────────────
// Same shape as the plot hook pool above: global, admin-authored, normalized at write time (dungeon/puzzlePool.ts).

adminRouter.get('/puzzle-templates', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { page, pageSize } = parsePageParams(req, 10);
  const all = (await readPuzzleTemplates()).slice().reverse();
  const start = (page - 1) * pageSize;
  res.json({ items: all.slice(start, start + pageSize), total: all.length });
});

adminRouter.post('/puzzle-templates', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { rawText } = req.body as { rawText?: string };
  if (!rawText?.trim()) { res.status(400).json({ error: 'rawText is required' }); return; }
  try {
    const template: PuzzleTemplate = { id: randomUUID(), rawText, ...await normalizePuzzle(rawText), createdAt: new Date().toISOString(), usedIn: [] };
    await writePuzzleTemplates([...await readPuzzleTemplates(), template]);
    res.json(template);
  } catch (err) {
    logError('routes/admin:createPuzzleTemplate', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Normalization failed' });
  }
});

// Re-normalizes against a (possibly edited) rawText — id/createdAt/usedIn survive untouched.
adminRouter.put('/puzzle-templates/:id', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { rawText } = req.body as { rawText?: string };
  if (!rawText?.trim()) { res.status(400).json({ error: 'rawText is required' }); return; }
  try {
    const all = await readPuzzleTemplates();
    const existing = all.find(t => t.id === req.params['id']);
    if (!existing) { res.status(404).json({ error: 'Puzzle not found' }); return; }
    const updated: PuzzleTemplate = { ...existing, rawText, ...await normalizePuzzle(rawText) };
    await writePuzzleTemplates(all.map(t => t.id === updated.id ? updated : t));
    res.json(updated);
  } catch (err) {
    logError('routes/admin:updatePuzzleTemplate', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Normalization failed' });
  }
});

adminRouter.delete('/puzzle-templates/:id', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  await writePuzzleTemplates((await readPuzzleTemplates()).filter(t => t.id !== req.params['id']));
  res.json({ ok: true });
});
