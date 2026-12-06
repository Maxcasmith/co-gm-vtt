import { Router, type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'crypto';
import type { WorldConcept, Character, Quest, HouseRules, WorldGenFailure, CrawlCombat, PuzzleDifficulty } from 'shared';
import { CALENDARS, CRAWL_COMBAT_SHARE, PUZZLE_DIFFICULTY, DEFAULT_HOUSE_RULES, WORLD_GEN_STEPS, convertCalendar, grantComponentPouch, type CalendarSystem, creationLanguages, characterVoiceOptions } from 'shared';
import {
  CAMPAIGNS_DIR,
  getConfig, writeCampaignFile, listCampaigns,
  getWorldMeta, writeWorldMeta, readWorldStatus,
  writeCharacter, updateCharacter, getCharacter, listCharacters, listFallen, listSurvivors, readEnding, loadPartyAllies, isListed, writeCharacterImage, getCharacterStoryboard, writeCreationSnapshot, getCreationSnapshot,
  getScenarioStoryboard,
  readCampaignFile, writeEntityPart, listEntitySlugs, writeManifest, readManifest, emptyManifest, upsertQuests,
  loadDungeons, deleteCampaign, campaignDeleteBlocker, updateWorldMeta, calendarOf,
} from '../storage.ts';
import { io, campaignRoom } from '../state.ts';
import { syncCharacterToWorldLore } from '../backstorySync.ts';
import { retryWorldGenStep, runBackgroundPasses, worldBuildProgress, worldGenFailures } from '../worldGen.ts';
import { subscribePlanning, withoutText } from '../planningProgress.ts';
import { getTextStore, getMediaStore } from '../storage/index.ts';
import { deleteUnusedResources, type ResourceCleanupRequest } from '../resourceUsage.ts';
import { classifyCampaignGenre } from '../dungeon/genreTiles.ts';
import { nemesisPortraitDir } from '../dungeon/creaturePortraits.ts';
import { generateCharacterStoryboard, SLIDE_COUNT, SCENARIO_SLIDE_COUNT } from '../dungeon/storyboard.ts';
import { COVER_FILE, coverArtBlocker, generateCoverArt } from '@/coverArt.ts';
import { calcMaxHp } from '../combat/dice.ts';
import { buildChainAdapter, getFeatureProvider, getFeatureProviderOr, imageFeatureOn } from '../providers/index.ts';
import { copyCompendiumToCampaign, loadCompendiumMeta } from '../compendium/storage.ts';
import {
  copyAdventureToCampaign, deleteSavedAdventure, isSavedAdventureBuilding, saveCampaignAsAdventure, slugifyAdventureName,
  startSavedAdventure, uniqueAdventureSlug,
} from '../adventures/storage.ts';
import { mirrorGeneration } from '../storage/mirror.ts';
import { runCrawlGen } from '../dungeon/crawlGen.ts';
import { buildConceptsPrompt, buildWorldGenPrompt, buildBackstoryCheckPrompt, buildBackstoryGeneratePrompt, buildBackstoryRewritePrompt, buildCharacterConceptPrompt, BACKSTORY_HOOKS } from '../prompts.ts';
import { generateDmBrief } from '../session-processor/index.ts';
import { processPortrait } from '../utils/image.ts';
import { gamePasswordMatches, hashPassword, issueToken, passwordMatches, publicCharacter, tokenMatches } from '../characterAuth.ts';
import { isAdminRequest } from '@/adminAuth.ts';
import { claimGame } from '@/gameOwner.ts';
import { characterMusicBase } from '@/routes/jukebox.ts';
import { requireGamePassword } from './requireGamePassword.ts';
import path from 'path';
import { parseLlmJson } from '../utils/llmJson.ts';
import { pickBuildOptions, type PickDecision } from '../characterBuildPick.ts';
import { logError } from '../logger.ts';
import { licenseOrJwtMiddleware } from '../presentation/middleware/AuthMiddleware/AuthMiddleware.ts';
import { createCoGmGame } from '../coGm/createRoute.ts';
import { clearCampaignRuntimeState } from '../state.ts';
import { NON_PLAYER_SENDERS } from '../partyGroups.ts';
import { getStoryboardProgress } from '@/storyboard/progress.ts';
import { renderFactionProfile } from '@/worldProfiles.ts';

export const campaignsRouter = Router();

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// Regenerating with the same name/tags previously overwrote the prior campaign in place — bump a
// numeric suffix until the directory is free instead of silently clobbering it.
async function uniqueSlug(base: string): Promise<string> {
  let slug = base;
  let n = 2;
  while (await getTextStore().exists(path.join(CAMPAIGNS_DIR, slug, 'world.json'))) {
    slug = `${base}-${n}`;
    n++;
  }
  return slug;
}

// ── list ──────────────────────────────────────────────────────────────────────

campaignsRouter.get('/', async (_req, res) => {
  res.json(await listCampaigns());
});

// Same delete as the admin panel's, but reachable from the game lobby, which has no admin
// password — the game password guards it instead.
campaignsRouter.delete('/:id', requireGamePassword, async (req, res) => {
  const campaignId = req.params.id ?? '';
  const blocker = await campaignDeleteBlocker(campaignId);
  if (blocker) { res.status(409).json({ error: blocker }); return; }
  try {
    const { resources } = req.body as { resources?: ResourceCleanupRequest };
    let messages: string[] = [];
    if (resources && (resources.tiles || resources.creatures || resources.props)) {
      // Every dungeon the campaign kept, not just the first — they accumulate now that leaving one
      // preserves it for re-entry, and cleaning only ds[0] would orphan the rest of the art.
      for (const dungeon of await loadDungeons(campaignId)) {
        messages = messages.concat(await deleteUnusedResources(dungeon, resources, { excludeId: campaignId, excludeKind: 'campaign' }));
      }
    }
    // A game whose generation failed still has its unfinished saved adventure; it goes too.
    const meta = await getWorldMeta(campaignId);
    if (meta?.generating && meta.savedAdventure) await deleteSavedAdventure(meta.savedAdventure);
    await deleteCampaign(campaignId);
    clearCampaignRuntimeState(campaignId);
    res.json({ ok: true, messages });
  } catch (err) {
    logError('routes/campaigns:deleteCampaign', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// ── campaign meta ─────────────────────────────────────────────────────────────

// Live Planning VDM progress for the lobby's Progress tab: the calls in flight and the world build's
// overall progress, then every change. Visual only. Streamed text is withheld outside development.
campaignsRouter.get('/:id/planning', async (req, res) => {
  const slug = req.params.id ?? '';
  if (!(await getWorldMeta(slug))) { res.status(404).json({ error: 'Campaign not found' }); return; }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  // Background passes not running yet (just after a restart): the snapshot still shows what's left.
  const fromFile = await worldBuildProgress(slug);
  const showText = process.env.NODE_ENV === 'development';
  const unsubscribe = subscribePlanning(slug, evt => {
    const seeded = evt.type === 'snapshot' && !evt.world ? { ...evt, world: fromFile } : evt;
    res.write(`data: ${JSON.stringify(showText ? seeded : withoutText(seeded))}\n\n`);
  });
  req.on('close', unsubscribe);
});

// World-generation steps that failed, and a retry for each — the lobby's Failures tab. Development
// only: in production they're retried on the next server start.
campaignsRouter.get('/:id/worldgen/failures', async (req, res) => {
  if (process.env.NODE_ENV !== 'development') { res.status(404).end(); return; }
  res.json(await worldGenFailures(req.params.id ?? ''));
});

campaignsRouter.post('/:id/worldgen/retry', async (req, res) => {
  if (process.env.NODE_ENV !== 'development') { res.status(404).end(); return; }
  const { step, target } = req.body as { step?: unknown; target?: unknown };
  if (!(WORLD_GEN_STEPS as readonly unknown[]).includes(step) || (target !== undefined && typeof target !== 'string')) {
    res.status(400).json({ error: 'Unknown step' });
    return;
  }
  const slug = req.params.id ?? '';
  const refused = await retryWorldGenStep(slug, step as WorldGenFailure['step'], target);
  if (refused) { res.status(409).json({ error: refused }); return; }
  res.json(await worldGenFailures(slug));
});

campaignsRouter.get('/:id', async (req, res) => {
  const slug = req.params.id ?? '';
  const meta = await getWorldMeta(slug);
  if (!meta) { res.status(404).json({ error: 'Campaign not found' }); return; }
  const { gamePassword: _pw, ...rest } = meta;
  const safeMeta = { ...rest, worldStatus: await readWorldStatus(slug, meta) };
  // merge tags from meta.json if present
  try {
    const raw = await getTextStore().get(path.join(CAMPAIGNS_DIR, slug, 'meta.json'));
    const campaign = raw === null ? {} : (JSON.parse(raw) as { tags?: string[] });
    res.json({ ...safeMeta, tags: campaign.tags ?? [], houseRules: meta.houseRules ?? DEFAULT_HOUSE_RULES, calendarSystem: calendarOf(slug, await readManifest(slug)).system });
  } catch (err) {
    logError('routes/campaigns:getById', err);
    res.json({ ...safeMeta, houseRules: meta.houseRules ?? DEFAULT_HOUSE_RULES, calendarSystem: calendarOf(slug, await readManifest(slug)).system });
  }
});

// ── game password auth ────────────────────────────────────────────────────────
// Empty/unset gamePassword means the game has no password — anyone gets in.

campaignsRouter.post('/:id/auth', async (req, res) => {
  const { password } = req.body as { password: string };
  const meta = await getWorldMeta(req.params.id ?? '');
  if (!meta) { res.status(404).json({ error: 'Campaign not found' }); return; }
  if (meta.gamePassword && meta.gamePassword !== password) { res.status(401).json({ error: 'Invalid password' }); return; }
  res.json({ ok: true });
});

// Anyone may learn whether a password is set; only the admin (the campaign list's reveal/copy)
// gets the password itself.
campaignsRouter.get('/:id/game-password', async (req, res) => {
  const meta = await getWorldMeta(req.params.id ?? '');
  if (!meta) { res.status(404).json({ error: 'Campaign not found' }); return; }
  const isAdmin = isAdminRequest(req);
  res.json({ hasPassword: !!meta.gamePassword, ...(isAdmin ? { gamePassword: meta.gamePassword ?? '' } : {}) });
});

campaignsRouter.put('/:id/game-password', requireGamePassword, async (req, res) => {
  const slug = req.params.id ?? '';
  if (!(await getWorldMeta(slug))) { res.status(404).json({ error: 'Campaign not found' }); return; }
  const { gamePassword } = req.body as { gamePassword?: string };
  // Queued: background generation writes world.json too.
  await updateWorldMeta(slug, meta => { if (gamePassword) meta.gamePassword = gamePassword; else delete meta.gamePassword; });
  res.json({ gamePassword: gamePassword ?? '' });
});

campaignsRouter.post('/:id/save-adventure', async (req, res) => {
  const campaignSlug = req.params.id ?? '';
  const { name } = req.body as { name?: string };
  try {
    const meta = await getWorldMeta(campaignSlug);
    if (!meta) { res.status(404).json({ error: 'Campaign not found' }); return; }
    const adventureName = name || meta.name || campaignSlug;
    const adventureSlug = await uniqueAdventureSlug(slugifyAdventureName(adventureName));
    await saveCampaignAsAdventure(campaignSlug, adventureSlug, adventureName);
    res.json({ ok: true, slug: adventureSlug });
  } catch (err) {
    logError('routes/campaigns:saveAdventure', err);
    res.status(500).json({ ok: false, error: String(err) });
  }
});

// ── house rules ───────────────────────────────────────────────────────────────

campaignsRouter.put('/:id/house-rules', requireGamePassword, async (req, res) => {
  const slug = req.params.id ?? '';
  const meta = await getWorldMeta(slug);
  if (!meta) { res.status(404).json({ error: 'Campaign not found' }); return; }
  const houseRules = req.body as HouseRules;
  await writeWorldMeta(slug, { ...meta, houseRules });
  res.json(houseRules);
});

// Switches the campaign's calendar: the same Day 1, as far through the year, on the other one (convertCalendar).
campaignsRouter.put('/:id/calendar', requireGamePassword, async (req, res) => {
  const slug = req.params.id ?? '';
  const system = (req.body as { system?: unknown }).system;
  if (typeof system !== 'string' || !(system in CALENDARS)) { res.status(400).json({ error: 'Unknown calendar' }); return; }
  const manifest = await readManifest(slug);
  if (!manifest) { res.status(404).json({ error: 'Campaign not found' }); return; }
  manifest.calendar = convertCalendar(calendarOf(slug, manifest), system as CalendarSystem);
  await writeManifest(slug, manifest);
  io.to(campaignRoom(slug)).emit('clock:update', { worldTimeSecs: manifest.worldTimeSecs, calendar: manifest.calendar });
  res.json({ calendarSystem: manifest.calendar.system });
});

// ── concept generation ────────────────────────────────────────────────────────

campaignsRouter.post('/concepts', licenseOrJwtMiddleware, async (req, res) => {
  const { tags, type = 'campaign' } = req.body as { tags: string[]; type?: 'campaign' | 'one-shot' };
  if (!tags?.length) { res.status(400).json({ error: 'tags required' }); return; }
  const config = await getConfig();
  try {
    const raw = await getFeatureProvider(config, 'campaignConcepts').complete(buildConceptsPrompt(tags, type));
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    res.json(parseLlmJson<WorldConcept[]>(cleaned));
  } catch (err) {
    logError('routes/campaigns:concepts', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Concept generation failed' });
  }
});

// ── world generation (SSE) ────────────────────────────────────────────────────

campaignsRouter.post('/generate', licenseOrJwtMiddleware, async (req, res) => {
  const { tags, concept, name, type = 'campaign', combat, puzzleDifficulty } = req.body as { tags: string[]; concept: WorldConcept; name: string; type?: 'campaign' | 'one-shot' | 'dungeon-crawl'; combat?: CrawlCombat; puzzleDifficulty?: PuzzleDifficulty };
  if (!concept || !tags?.length) { res.status(400).json({ error: 'tags and concept required' }); return; }

  // Campaigns and dungeon crawls: created now, generated in the background — red on their tile until
  // playable (worldGen.ts, dungeon/crawlGen.ts). The saved adventure generated alongside the game
  // gets every file generation writes (storage/mirror.ts).
  if (type === 'campaign' || type === 'dungeon-crawl') {
    try {
      const config = await getConfig();
      // Development only: a small test world (worldGen.ts SIZES.test; 3–4 dungeon rooms) — cheap test data.
      const testWorld = process.env.NODE_ENV === 'development' && !!config.devTestWorlds;
      // The client's rename step gives the user final say over the title. concept.name only covers a
      // caller that omits `name` — the UI never does.
      const title = name || concept.name;
      const slug = await uniqueSlug(slugify(title));
      const adventure = await startSavedAdventure(title, type);
      await mirrorGeneration(slug, adventure, () => Promise.all([
        writeWorldMeta(slug, {
          id: randomUUID(), name: title, campaignDir: slug, type,
          concept: { name: concept.name, description: concept.description },
          ...(type === 'dungeon-crawl' ? { combat: combat && combat in CRAWL_COMBAT_SHARE ? combat : 'medium' } : {}),
          puzzleDifficulty: puzzleDifficulty && puzzleDifficulty in PUZZLE_DIFFICULTY ? puzzleDifficulty : 'medium',
          generating: {},
          savedAdventure: adventure,
          ...(testWorld ? { testWorld: true } : {}),
        }),
        writeCampaignFile(slug, 'meta.json', JSON.stringify({ tags, concept, createdAt: new Date().toISOString() }, null, 2)),
        ...(type === 'dungeon-crawl' ? [writeCampaignFile(slug, 'crawlgen.json', '{}')] : []),
      ]));
      await claimGame(slug, req);
      res.json({ id: slug, name: title });
      void (type === 'campaign' ? runBackgroundPasses(slug) : runCrawlGen(slug));
    } catch (err) {
      logError('routes/campaigns:generate', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Generation failed' });
    }
    return;
  }

  // One-shots: generated while the user waits, streamed.
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  const send = (data: object) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  try {
    const config = await getConfig();
    // Runs alongside the world generation below; never throws.
    const genrePromise = classifyCampaignGenre(tags, config);
    const slug = await uniqueSlug(slugify(name || concept.name));
    const worldId = randomUUID();
    const progress = (message: string) => send({ type: 'progress', message });

    let accumulated = '';
    progress('Generating world…');
    await getFeatureProvider(config, 'worldGeneration').stream(
      buildWorldGenPrompt(tags, concept.name, concept.description),
      token => { accumulated += token; send({ type: 'token', text: token }); },
    );
    const start = accumulated.indexOf('{');
    const end   = accumulated.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('Model did not return a JSON object');
    const world = parseLlmJson<Record<string, unknown> & { world?: { name?: string } }>(accumulated.slice(start, end + 1));
    await writeVault(slug, world, concept, progress);

    // The client's rename step gives the user final say over the title — an explicitly-provided
    // name wins over whatever the world-generation step invented on its own.
    const campaignName = name || world.world?.name || concept.name;
    const genre = await genrePromise;
    await Promise.all([
      writeWorldMeta(slug, {
        id: worldId,
        name: campaignName,
        campaignDir: slug,
        type,
        concept: { name: concept.name, description: concept.description },
        genre,
      }),
      writeCampaignFile(slug, 'meta.json', JSON.stringify({ tags, concept, createdAt: new Date().toISOString() }, null, 2)),
    ]);
    await claimGame(slug, req);

    send({ type: 'complete', id: slug, name: campaignName });
  } catch (err) {
    logError('routes/campaigns:generate', err);
    send({ type: 'error', message: err instanceof Error ? err.message : 'Generation failed' });
  } finally {
    res.end();
  }
});

// A co-GM game: an empty world its human GM builds (coGm/createRoute.ts) — no generation, so no credits needed.
campaignsRouter.post('/co-gm', licenseOrJwtMiddleware, createCoGmGame(slugify, uniqueSlug));

// A campaign or crawl whose generation failed carries on from the step that failed.
campaignsRouter.post('/:id/generation/retry', async (req, res) => {
  const slug = req.params.id ?? '';
  const meta = await getWorldMeta(slug);
  if (!meta) { res.status(404).json({ error: 'Campaign not found' }); return; }
  if (!meta.generating?.error) { res.status(409).json({ error: 'Nothing to retry — it isn\'t stuck on a failure.' }); return; }
  void (meta.type === 'dungeon-crawl' ? runCrawlGen(slug) : runBackgroundPasses(slug));
  res.json({ ok: true });
});

// ── create from module ────────────────────────────────────────────────────────

campaignsRouter.post('/from-module', licenseOrJwtMiddleware, async (req, res) => {
  const { adventureSlug, campaignName } = req.body as { adventureSlug?: string; campaignName?: string };
  if (!adventureSlug || !campaignName) {
    res.status(400).json({ error: 'adventureSlug and campaignName are required' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  function send(data: object) { res.write(`data: ${JSON.stringify(data)}\n\n`); }

  const slug = await uniqueSlug(slugify(campaignName));
  try {
    send({ type: 'progress', message: 'Copying module entities…' });
    await copyCompendiumToCampaign(adventureSlug, slug, campaignName);

    send({ type: 'progress', message: 'Generating DM brief…' });
    const locationSlugs = await listEntitySlugs(slug, 'location');
    const npcSlugs = await listEntitySlugs(slug, 'npc');
    const factionSlugs = await listEntitySlugs(slug, 'faction');

    // Classified here rather than inside copyCompendiumToCampaign — that's a storage function and
    // has no business making an LLM call. Without a genre, worldMeta.genre stays undefined and
    // every dungeon and arena this campaign ever generates skips the tile map entirely: nothing is
    // reused, AND nothing is recorded back for the next one (see ensureTilesetSupport's `if (genre)`),
    // so a module campaign pays full price for art forever and contributes none of it.
    // The module's own title carries most of the signal — named IPs are exactly what the
    // classification prompt is told to place — with the location names covering homebrew modules
    // whose title says nothing about how the place physically looks.
    // Started before the brief and awaited after, so the two model calls overlap; never throws.
    const compendiumMeta = await loadCompendiumMeta(adventureSlug);
    const genrePromise = classifyCampaignGenre([
      compendiumMeta?.name || campaignName,
      ...(compendiumMeta?.source ? [compendiumMeta.source] : []),
      ...locationSlugs.slice(0, 12).map(s => s.replace(/-/g, ' ')),
    ], await getConfig());

    const brief = await generateDmBrief(campaignName, locationSlugs, npcSlugs, factionSlugs);

    send({ type: 'progress', message: 'Writing campaign files…' });
    const today = new Date().toISOString().slice(0, 10);
    const initialQuests = (brief.initialQuests ?? []).map(q => ({
      id: q.id, name: q.name, description: q.description,
      status: 'undiscovered' as const, log: [], addedAt: today,
    }));

    const manifest = (await readManifest(slug)) ?? emptyManifest();
    if (brief.startingLocationSlug) {
      manifest.currentLocation = brief.startingLocationSlug;
      manifest.updatedAt = new Date().toISOString();
    }

    // copyCompendiumToCampaign already wrote world.json — this stamps the classified genre onto it
    // rather than rebuilding the shape here, so the two writers can't drift.
    const worldMeta = await getWorldMeta(slug);
    const genre = await genrePromise;

    await Promise.all([
      writeCampaignFile(slug, 'dm-brief.md', brief.dmBrief),
      writeManifest(slug, manifest),
      upsertQuests(slug, initialQuests),
      writeCampaignFile(slug, 'acts.json', JSON.stringify(brief.acts ?? [], null, 2)),
      ...(worldMeta ? [writeWorldMeta(slug, { ...worldMeta, genre })] : []),
    ]);
    await claimGame(slug, req);

    send({ type: 'complete', id: slug, name: campaignName });
  } catch (err) {
    logError('routes/campaigns:from-module', err);
    send({ type: 'error', message: err instanceof Error ? err.message : 'Failed to create campaign' });
  } finally {
    res.end();
  }
});

// ── create from saved adventure ───────────────────────────────────────────────
// No LLM calls: the template already carries a starting location, undiscovered quests, and a
// reset dungeon — spinning up a copy is a plain filesystem clone, so no SSE progress is needed.

campaignsRouter.post('/from-adventure', licenseOrJwtMiddleware, async (req, res) => {
  const { adventureSlug, campaignName } = req.body as { adventureSlug?: string; campaignName?: string };
  if (!adventureSlug || !campaignName) {
    res.status(400).json({ error: 'adventureSlug and campaignName are required' });
    return;
  }

  if (await isSavedAdventureBuilding(adventureSlug)) {
    res.status(409).json({ error: 'This adventure is still being generated — it can be played once it\'s finished.' });
    return;
  }

  const slug = await uniqueSlug(slugify(campaignName));
  try {
    await copyAdventureToCampaign(adventureSlug, slug, campaignName);
    await claimGame(slug, req);
    res.json({ id: slug, name: campaignName });
  } catch (err) {
    logError('routes/campaigns:from-adventure', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create campaign' });
  }
});

// ── character endpoints ───────────────────────────────────────────────────────

// ?dead=1 adds this session's fallen (not yet buried) — a wiped crawl's failure screen scores them.
campaignsRouter.get('/:id/party', async (req, res) => {
  const chars = await listCharacters(req.params.id ?? '', { includeDead: req.query.dead === '1' });
  res.json(chars.map(publicCharacter));
});

/** The NPCs travelling with the party (recruited, summoned) — for the Party view and trade partners. `owner`: the
 * player whose ally it is (it stands in their group). `tradable`: a recruited one, which carries its own things (a summon
 * doesn't — api trades.ts). */
campaignsRouter.get('/:id/allies', async (req, res) => {
  const slug = req.params.id ?? '';
  const [allies, chars] = await Promise.all([loadPartyAllies(slug), listCharacters(slug)]);
  res.json(allies.map(a => {
    const owner = chars.find(c => c.id === a.ownerId)?.name;
    return { id: a.id, name: a.name, ...(a.portraitSrc ? { portraitSrc: a.portraitSrc } : {}), ...(owner ? { owner } : {}), ...(!a.summonedBy && owner ? { tradable: true } : {}) };
  }));
});

campaignsRouter.get('/:id/memorial', async (req, res) => {
  const chars = await listFallen(req.params.id ?? '');
  res.json(chars.map(publicCharacter));
});

/** A finished dungeon crawl: how it ended (ending.json) and everyone who lived through it — no one for a failed one (the
 * fallen are on the Memorial). Ending null = not finished. */
campaignsRouter.get('/:id/hall-of-fame', async (req, res) => {
  const slug = req.params.id ?? '';
  const ending = await readEnding(slug);
  res.json({ ending, heroes: ending && !ending.failed ? (await listSurvivors(slug)).map(publicCharacter) : [] });
});

campaignsRouter.post('/:id/party', async (req, res) => {
  const slug = req.params.id ?? '';
  // Secrets and server-owned credentials never come from the body; the plain password is only read to hash it.
  const { gamePassword, password, passwordHash: _ph, authTokenHash: _th, creationSnapshot, ...data } = req.body as Omit<Character, 'createdAt'> & { id?: string; gamePassword?: string; creationSnapshot?: Record<string, unknown> };
  if (!gamePasswordMatches(await getWorldMeta(slug), gamePassword)) { res.status(401).json({ error: 'Wrong game password' }); return; }
  if (!password) { res.status(400).json({ error: 'A character password is required' }); return; }
  if (await readEnding(slug)) { res.status(409).json({ error: 'This dungeon is finished — no new characters' }); return; }
  const meta = await getWorldMeta(slug);
  if (meta?.type === 'campaign' && !meta.testBattle && imageFeatureOn(await getConfig(), 'storyboardImages') && !data.backstory?.trim()) {
    res.status(400).json({ error: 'A backstory is required — storyboards are on' });
    return;
  }
  // The DM tells players from the system by sender name, so a character can't take a system name
  // (a "System" character's chat would read as roll results) or carry markup/brackets.
  const name = data.name?.trim() ?? '';
  if (!name || [...NON_PLAYER_SENDERS].some(n => n.toLowerCase() === name.toLowerCase()) || /[<>[\]]|\(virtual dm\)/i.test(name)) {
    res.status(400).json({ error: 'That character name is not allowed' });
    return;
  }
  if (data.voice && !characterVoiceOptions((await getConfig()).workflows, data.gender).includes(data.voice)) delete data.voice;
  const existing = await listCharacters(slug, { includeDead: true });
  if (existing.some(c => c.name.toLowerCase() === data.name?.toLowerCase())) {
    res.status(409).json({ error: 'A character with that name already exists in this campaign' });
    return;
  }
  // The client picks the id (its portrait is uploaded under it before this call) — but never one
  // already taken, or creating would overwrite someone else's character.
  const charId = data.id ?? randomUUID();
  if (await getCharacter(slug, charId)) { res.status(409).json({ error: 'That character id is already taken' }); return; }
  // The track was uploaded under this id before this call — a url anywhere else isn't one of ours.
  const music = data.storyboardMusic;
  if (music && !(typeof music.url === 'string' && typeof music.name === 'string' && music.url.startsWith(`${characterMusicBase(slug, charId)}/`))) delete data.storyboardMusic;
  const { token, fields } = issueToken({}, password);
  // Common + two Standard picks (2024 PHB); a class's own are derived. Short of two, unset — the sheet asks for them.
  const languages = creationLanguages(data.languages);
  const { languages: _sent, ...rest } = data;
  const character: Character = { ...rest, ...fields, passwordHash: hashPassword(password), id: charId, campaignId: slug, createdAt: new Date().toISOString(),
    ...(languages.length === 3 ? { languages } : {}) };
  // 2024 PHB Artificer (Tinker's Magic): always knows Mending, free of the normal cantrip
  // choices — granted here rather than as a pickable option, since it's automatic per RAW.
  if (character.class === 'Artificer' && !(character.spells ?? []).includes('Mending')) {
    character.spells = [...(character.spells ?? []), 'Mending'];
    character.spellSources = { ...(character.spellSources ?? {}), Mending: "Tinker's Magic" };
  }
  // Every picked spell's material goes in a Component Pouch, one use each (the pouch isn't sold).
  await writeCharacter(slug, charId, grantComponentPouch(character, character.spells ?? []));
  if (creationSnapshot && typeof creationSnapshot === 'object') {
    // Secrets and the portrait's bytes never go in it — portrait.jpg is read back in when it's downloaded.
    // `uncapped` is read off the campaign, not the client: a Test Battle character's stats never carry into a real game.
    const { password: _pw, id: _id, portraitBase64: _img, ...draft } = creationSnapshot;
    await writeCreationSnapshot(slug, charId, { v: 1, uncapped: (await getWorldMeta(slug))?.testBattle === true, draft });
  }
  res.json({ id: charId, token });
  // The Test Battle roster is throwaway — no lore sync or storyboard (both are model calls).
  if ((await getWorldMeta(slug))?.testBattle) return;
  void syncCharacterToWorldLore(slug, character);
  void generateCharacterStoryboard(slug, character);
});

campaignsRouter.post('/:id/party/concept-suggest', requireGamePassword, async (req, res) => {
  const { concept } = req.body as { concept: string };
  if (!concept?.trim()) { res.status(400).json({ error: 'A character concept is required' }); return; }
  const config = await getConfig();
  try {
    const raw = await getFeatureProvider(config, 'characterConceptSuggestion').complete(buildCharacterConceptPrompt(concept));
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    res.json(parseLlmJson<{
      summary: string;
      options: { class: string; species: string; subspecies: string | null; skills: string[]; spells: string[]; reason: string }[];
    }>(cleaned));
  } catch (err) {
    logError('routes/campaigns:concept-suggest', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Concept suggestion failed' });
  }
});

// Auto-build: one classifier call per creation step — the client owns the option lists and applies each reply.
campaignsRouter.post('/:id/party/build-pick', requireGamePassword, async (req, res) => {
  const { concept, build, decisions } = req.body as { concept: string; build: string; decisions: PickDecision[] };
  if (!Array.isArray(decisions)) { res.status(400).json({ error: 'decisions are required' }); return; }
  try {
    const config = await getConfig();
    // Unassigned: Luna at low effort — short pick-from-a-list calls, no reason to pay for more.
    const provider = getFeatureProviderOr(config, 'characterBuildPick', buildChainAdapter([{ provider: 'openai', model: 'gpt-6-luna', effort: 'low' }], config));
    res.json({ picks: await pickBuildOptions(provider, concept ?? '', build ?? '', decisions) });
  } catch (err) {
    logError('routes/campaigns:build-pick', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Build pick failed' });
  }
});

campaignsRouter.post('/:id/party/backstory-check', requireGamePassword, async (req, res) => {
  const slug = req.params.id ?? '';
  const { name, species, background, characterClass, backstory, gender, appearance } = req.body as
    { name: string; species: string; background: string; characterClass: string; backstory: string; gender?: string; appearance?: string };
  const meta = await getWorldMeta(slug);
  if (meta?.type !== 'campaign') { res.status(403).json({ error: 'Backstory tools are only available for campaign-type worlds' }); return; }
  const config = await getConfig();
  try {
    const worldMd = await readCampaignFile(slug, 'world.md') ?? '';
    const raw = await getFeatureProvider(config, 'backstoryCheck').complete(
      buildBackstoryCheckPrompt(worldMd, { name, species, background, characterClass, backstory, gender, appearance }),
    );
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    res.json(parseLlmJson<{ score: number; verdict: string; issues: string[]; suggestions: string[] }>(cleaned));
  } catch (err) {
    logError('routes/campaigns:backstory-check', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Backstory check failed' });
  }
});

campaignsRouter.post('/:id/party/backstory-generate', requireGamePassword, async (req, res) => {
  const slug = req.params.id ?? '';
  const { name, species, background, characterClass, gender, appearance } = req.body as
    { name: string; species: string; background: string; characterClass: string; gender?: string; appearance?: string };
  const meta = await getWorldMeta(slug);
  if (meta?.type !== 'campaign') { res.status(403).json({ error: 'Backstory tools are only available for campaign-type worlds' }); return; }
  const config = await getConfig();
  try {
    const worldMd = await readCampaignFile(slug, 'world.md') ?? '';
    // Picked server-side — left to the LLM it reaches for tragedy nearly every time.
    const hook = BACKSTORY_HOOKS[Math.floor(Math.random() * BACKSTORY_HOOKS.length)]!;
    const backstory = await getFeatureProvider(config, 'backstoryGeneration').complete(
      buildBackstoryGeneratePrompt(worldMd, { name, species, background, characterClass, gender, appearance }, hook),
    );
    res.json({ backstory: backstory.trim() });
  } catch (err) {
    logError('routes/campaigns:backstory-generate', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Backstory generation failed' });
  }
});

campaignsRouter.post('/:id/party/backstory-rewrite', requireGamePassword, async (req, res) => {
  const slug = req.params.id ?? '';
  const { name, species, background, characterClass, backstory, suggestions, gender, appearance } = req.body as
    { name: string; species: string; background: string; characterClass: string; backstory: string; suggestions: string[]; gender?: string; appearance?: string };
  if (!backstory?.trim() || !Array.isArray(suggestions) || suggestions.length === 0) {
    res.status(400).json({ error: 'A backstory and at least one suggestion are required' });
    return;
  }
  const meta = await getWorldMeta(slug);
  if (meta?.type !== 'campaign') { res.status(403).json({ error: 'Backstory tools are only available for campaign-type worlds' }); return; }
  const config = await getConfig();
  try {
    const worldMd = await readCampaignFile(slug, 'world.md') ?? '';
    const rewritten = await getFeatureProvider(config, 'backstoryGeneration').complete(
      buildBackstoryRewritePrompt(worldMd, { name, species, background, characterClass, backstory, gender, appearance }, suggestions),
    );
    res.json({ backstory: rewritten.trim() });
  } catch (err) {
    logError('routes/campaigns:backstory-rewrite', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Backstory rewrite failed' });
  }
});

campaignsRouter.get('/:id/party/:charId', async (req, res) => {
  const char = await getCharacter(req.params.id ?? '', req.params.charId ?? '');
  if (!char) { res.status(404).json({ error: 'Character not found' }); return; }
  const maxHp = calcMaxHp(char);
  res.json(publicCharacter({ ...char, maxHp, currentHp: char.currentHp ?? maxHp }));
});

/** The creator's draft at creation, as a character file's contents ({ v, uncapped, draft }). 404 when there's none. */
campaignsRouter.get('/:id/party/:charId/creation-snapshot', async (req, res) => {
  const snapshot = await getCreationSnapshot(req.params.id ?? '', req.params.charId ?? '');
  if (!snapshot) { res.status(404).json({ error: 'This character has no creation snapshot' }); return; }
  res.json(snapshot);
});

campaignsRouter.get('/:id/party/:charId/portrait', async (req, res) => {
  const { id, charId } = req.params as { id: string; charId: string };
  const store = getMediaStore();
  // try .jpg first (new), fall back to .png (legacy)
  const jpg = await store.get(path.join(CAMPAIGNS_DIR, id, 'party', charId, 'portrait.jpg'));
  if (jpg) { res.type('.jpg').send(jpg); return; }
  const png = await store.get(path.join(CAMPAIGNS_DIR, id, 'party', charId, 'portrait.png'));
  if (!png) { res.status(404).json({ error: 'Portrait not found' }); return; }
  res.type('.png').send(png);
});

// A nemesis's own portrait, stored against it in this campaign (see dungeon/creaturePortraits.ts's
// nemesisPortraitUrl). Both params reach path.join, so anything not already slug-shaped 404s.
campaignsRouter.get('/:id/nemeses/:nemesisId/portrait', async (req, res) => {
  const { id, nemesisId } = req.params as { id: string; nemesisId: string };
  if (!/^[\w-]+$/.test(id) || !/^[\w-]+$/.test(nemesisId)) { res.status(404).json({ error: 'Portrait not found' }); return; }
  const data = await getMediaStore().get(path.join(nemesisPortraitDir(id, nemesisId), 'portrait_01.jpg'));
  if (!data) { res.status(404).json({ error: 'Portrait not found' }); return; }
  res.type('.jpg').send(data);
});

campaignsRouter.get('/:id/party/:charId/token', async (req, res) => {
  const { id, charId } = req.params as { id: string; charId: string };
  const data = await getMediaStore().get(path.join(CAMPAIGNS_DIR, id, 'party', charId, 'token.png'));
  if (!data) { res.status(404).json({ error: 'Token not found' }); return; }
  res.type('.png').send(data);
});

// Manifest (slide URLs + captions) as JSON — for an on-demand single-viewer "Play" fetch, distinct
// from the room-wide session-start broadcast (socketHandlers/session.ts's storyboard:queue).
campaignsRouter.get('/:id/party/:charId/storyboard', async (req, res) => {
  const { id, charId } = req.params as { id: string; charId: string };
  const storyboard = await getCharacterStoryboard(id, charId);
  if (!storyboard) { res.status(404).json({ error: 'No storyboard generated for this character' }); return; }
  res.json(storyboard);
});

campaignsRouter.get('/:id/party/:charId/storyboard/:n', async (req, res) => {
  const { id, charId, n } = req.params as { id: string; charId: string; n: string };
  if (!new RegExp(`^[1-${SLIDE_COUNT}]$`).test(n)) { res.status(400).json({ error: 'Invalid slide number' }); return; }
  const data = await getMediaStore().get(path.join(CAMPAIGNS_DIR, id, 'party', charId, `storyboard_slide_${n}.jpg`));
  if (!data) { res.status(404).json({ error: 'Storyboard slide not found' }); return; }
  res.type('.jpg').send(data);
});

// A storyboard film's images (dungeon/storyboard.ts characterAssetUrl / campaignAssetUrl).
const STORYBOARD_ASSET = /^storyboard-[a-z0-9-]+\.(png|jpg)$/;
campaignsRouter.get('/:id/party/:charId/storyboard-asset/:file', async (req, res) => {
  const { id, charId, file } = req.params as { id: string; charId: string; file: string };
  if (!STORYBOARD_ASSET.test(file) || !/^[\w-]+$/.test(id) || !/^[\w-]+$/.test(charId)) { res.status(400).json({ error: 'Invalid storyboard image' }); return; }
  const data = await getMediaStore().get(path.join(CAMPAIGNS_DIR, id, 'party', charId, file));
  if (!data) { res.status(404).json({ error: 'Storyboard image not found' }); return; }
  res.type(path.extname(file)).send(data);
});
campaignsRouter.get('/:id/scenario-storyboard-asset/:file', async (req, res) => {
  const { id, file } = req.params as { id: string; file: string };
  if (!STORYBOARD_ASSET.test(file) || !/^[\w-]+$/.test(id)) { res.status(400).json({ error: 'Invalid storyboard image' }); return; }
  const data = await getMediaStore().get(path.join(CAMPAIGNS_DIR, id, file));
  if (!data) { res.status(404).json({ error: 'Storyboard image not found' }); return; }
  res.type(path.extname(file)).send(data);
});

// Every living character's storyboard progress, { [characterId]: 0..1 } — the lobby's portrait rings.
campaignsRouter.get('/:id/storyboard-progress', async (req, res) => {
  const { id } = req.params as { id: string };
  if (!/^[\w-]+$/.test(id)) { res.status(404).json({ error: 'Campaign not found' }); return; }
  res.json(await getStoryboardProgress(id));
});

// Dungeon-crawl worlds only — campaign-root equivalent of the two routes above, for the scenario
// storyboard rather than any one character's.
campaignsRouter.get('/:id/scenario-storyboard', async (req, res) => {
  const { id } = req.params as { id: string };
  const storyboard = await getScenarioStoryboard(id);
  if (!storyboard) { res.status(404).json({ error: 'No scenario storyboard generated for this campaign' }); return; }
  res.json(storyboard);
});

// Development only: the lobby's Generate Cover button, for a game whose cover failed or predates the toggle.
campaignsRouter.post('/:id/cover', async (req, res) => {
  const slug = req.params.id ?? '';
  const meta = await getWorldMeta(slug);
  if (!meta) { res.status(404).json({ error: 'Campaign not found' }); return; }
  const config = await getConfig();
  const blocker = coverArtBlocker(config);
  if (blocker) { res.status(400).json({ error: blocker }); return; }
  const worldgen = await readCampaignFile(slug, 'worldgen.json');
  const overview = worldgen ? (JSON.parse(worldgen) as { world?: { overview?: string } }).world?.overview : undefined;
  const synopsis = meta.scenarioSynopsis || overview || meta.concept?.description || '';
  if (!await generateCoverArt(slug, synopsis, config)) { res.status(500).json({ error: 'Cover art generation failed — see the API log.' }); return; }
  res.json({ ok: true });
});

campaignsRouter.get('/:id/cover', async (req, res) => {
  const { id } = req.params as { id: string };
  const data = await getMediaStore().get(path.join(CAMPAIGNS_DIR, id, COVER_FILE));
  if (!data) { res.status(404).json({ error: 'No cover art generated for this campaign' }); return; }
  res.type('.png').send(data);
});

campaignsRouter.get('/:id/scenario-storyboard/:n', async (req, res) => {
  const { id, n } = req.params as { id: string; n: string };
  if (!new RegExp(`^[1-${Math.max(SCENARIO_SLIDE_COUNT, SLIDE_COUNT)}]$`).test(n)) { res.status(400).json({ error: 'Invalid slide number' }); return; }
  const data = await getMediaStore().get(path.join(CAMPAIGNS_DIR, id, `scenario-storyboard_slide_${n}.jpg`));
  if (!data) { res.status(404).json({ error: 'Scenario storyboard slide not found' }); return; }
  res.type('.jpg').send(data);
});

// Lobby login: pick the character, give its password and the game's. Returns a fresh login token
// (replacing any older one) that the game socket presents at connection — never shown to the player.
campaignsRouter.post('/:id/party/auth', async (req, res) => {
  const slug = req.params.id ?? '';
  const { characterId, password, gamePassword } = req.body as { characterId?: string; password?: string; gamePassword?: string };
  if (!gamePasswordMatches(await getWorldMeta(slug), gamePassword)) { res.status(401).json({ error: 'Wrong game password' }); return; }
  const char = characterId ? await getCharacter(slug, characterId) : null;
  // Same answer for a wrong character or a wrong password — don't confirm which ids exist.
  if (!char || !password || !passwordMatches(char, password) || !isListed(char, true) || char.deathState === 'permadead') {
    res.status(401).json({ error: 'Invalid character or password' });
    return;
  }
  const { token, fields } = issueToken(char, password);
  const updated = await updateCharacter(slug, char.id, c => ({ ...c, ...fields }));
  res.json({ token, character: publicCharacter(updated ?? char) });
});

// ── portrait processing ───────────────────────────────────────────────────────

// A character's own portrait needs its login token (x-character-token); one being made — no
// character with that id yet — needs the game password, like the rest of creation.
campaignsRouter.post('/:id/party/portrait', async (req, res) => {
  const { charId, base64image, gamePassword } = req.body as { charId: string; base64image: string; gamePassword?: string };
  if (!charId || !base64image) { res.status(400).json({ error: 'charId and base64image required' }); return; }
  const owner = await getCharacter(req.params.id ?? '', charId);
  const allowed = owner
    ? tokenMatches(owner, req.headers['x-character-token'])
    : gamePasswordMatches(await getWorldMeta(req.params.id ?? ''), gamePassword);
  if (!allowed) { res.status(401).json({ error: 'Not allowed to change this portrait' }); return; }

  try {
    const input = Buffer.from(base64image, 'base64');
    const { portrait, token } = await processPortrait(input);

    await Promise.all([
      writeCharacterImage(req.params.id ?? '', charId, 'portrait.jpg', portrait),
      writeCharacterImage(req.params.id ?? '', charId, 'token.png', token),
    ]);

    res.json({
      portraitPath: `party/${charId}/portrait.jpg`,
      tokenPath: `party/${charId}/token.png`,
    });
  } catch (err) {
    logError('routes/campaigns:portrait', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Portrait processing failed' });
  }
});

// ── vault writer (one-shots) ──────────────────────────────────────────────────
// Campaign worlds are written by worldGen.ts, pass by pass.

interface WorldData {
  world?: { name?: string; overview?: string; history?: string; currentState?: string; hooks?: string[]; countdown?: string };
  geography?: { regions?: unknown[]; startingLocation?: { name?: string; description?: string } };
  factions?: Array<{ name?: string; description?: string; goals?: string; methods?: string }>;
  npcs?: Array<{ name?: string; role?: string; race?: string; gender?: string; occupation?: string; personality?: string; motivation?: string; secret?: string; factionAffiliation?: string | null; crossFactionTie?: string | null }>;
  scenario?: { objective?: string; climax?: string; resolution?: string };
}

async function writeVault(slug: string, data: Record<string, unknown>, concept: WorldConcept, onProgress: (msg: string) => void = () => {}): Promise<void> {
  const w = data as WorldData;

  const hooksSection = (w.world?.hooks?.length)
    ? `\n## Hooks\n${w.world.hooks.map(h => `- ${h}`).join('\n')}\n`
    : '';
  const countdownSection = w.world?.countdown
    ? `\n## Countdown\n${w.world.countdown}\n`
    : '';

  const worldMd = `# ${w.world?.name ?? 'World'}\n\n## Overview\n${w.world?.overview ?? ''}\n\n## History\n${w.world?.history ?? ''}\n\n## Current State\n${w.world?.currentState ?? ''}${hooksSection}${countdownSection}`;


  const toSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  const npcs = w.npcs ?? [];
  const npcFiles = npcs.map(n => {
    const name = n.name ?? 'Unknown';
    const crossTie = n.crossFactionTie ? `\n**Cross-faction tie:** ${n.crossFactionTie}` : '';
    const content = `# ${name}\n\n**Role:** ${n.role ?? ''} | **Race:** ${n.race ?? ''} | **Gender:** ${n.gender ?? ''} | **Occupation:** ${n.occupation ?? ''}\n\n**Personality:** ${n.personality ?? ''}\n**Motivation:** ${n.motivation ?? ''}\n**Secret:** ${n.secret ?? ''}\n**Faction:** ${n.factionAffiliation ?? 'Independent'}${crossTie}\n`;
    return writeEntityPart(slug, 'npc', toSlug(name), 'profile', content);
  });

  const geo = w.geography;
  const allLocations: Array<{ name: string; description: string }> = [];
  if (geo?.startingLocation?.name) allLocations.push({ name: geo.startingLocation.name, description: geo.startingLocation.description ?? '' });
  for (const r of geo?.regions ?? []) {
    const region = r as { name?: string; description?: string; keyLocations?: Array<{ name?: string; description?: string }> };
    if (region.name) allLocations.push({ name: region.name, description: region.description ?? '' });
    for (const l of region.keyLocations ?? []) {
      if (l.name) allLocations.push({ name: l.name, description: l.description ?? '' });
    }
  }
  const locationFiles = allLocations.map(({ name, description }) => {
    return writeEntityPart(slug, 'location', toSlug(name), 'profile', `# ${name}\n\n${description}\n`);
  });

  const scenarioFiles: Promise<void>[] = [];
  if (w.scenario) {
    const s = w.scenario;
    const scenarioMd = `# Scenario\n\n## Objective\n${s.objective ?? ''}\n\n## Climax\n${s.climax ?? ''}\n\n## Resolution\n${s.resolution ?? ''}\n`;
    scenarioFiles.push(writeCampaignFile(slug, 'scenario.md', scenarioMd));
  }

  const startingLocationSlug = geo?.startingLocation?.name ? toSlug(geo.startingLocation.name) : null;
  const manifest = emptyManifest();
  if (startingLocationSlug) manifest.currentLocation = startingLocationSlug;
  const rawStartingTime = (w as Record<string, unknown>).startingTime as string | undefined;
  if (rawStartingTime) {
    const [hh, mm] = rawStartingTime.split(':').map(Number);
    if (!isNaN(hh!) && !isNaN(mm!)) manifest.worldTimeSecs = hh! * 3600 + mm! * 60;
  }

  const today = new Date().toISOString().slice(0, 10);
  type InitialQuest = { id: string; name: string; description: string };
  type ActDef = { act: number; conditions: string[] };
  const rawQuests = (w as Record<string, unknown>).initialQuests as InitialQuest[] | undefined ?? [];
  const rawActs = (w as Record<string, unknown>).acts as ActDef[] | undefined ?? [];
  const initialQuests = rawQuests.map(q => ({
    id: q.id, name: q.name, description: q.description,
    status: 'undiscovered' as const, log: [], addedAt: today,
  }));

  console.log(`[worldgen] initial quests (${initialQuests.length}):\n${initialQuests.map(q => `  ${q.id}: ${q.name} — ${q.description}`).join('\n')}`);

  // Report what's being created before writing
  onProgress(`World: ${w.world?.name ?? concept.name}`);
  if (npcs.length) {
    const preview = npcs.slice(0, 4).map(n => n.name ?? '?').join(', ');
    onProgress(`${npcs.length} NPCs — ${preview}${npcs.length > 4 ? '…' : ''}`);
  }
  if (allLocations.length) {
    const preview = allLocations.slice(0, 4).map(l => l.name).join(', ');
    onProgress(`${allLocations.length} locations — ${preview}${allLocations.length > 4 ? '…' : ''}`);
  }
  const factions = w.factions ?? [];
  if (factions.length) {
    const preview = factions.slice(0, 3).map(f => f.name ?? '?').join(', ');
    onProgress(`${factions.length} factions — ${preview}${factions.length > 3 ? '…' : ''}`);
  }
  if (rawQuests.length) onProgress(`${rawQuests.length} quests`);
  if (w.scenario) onProgress('Scenario and hooks');

  await Promise.all([
    writeCampaignFile(slug, 'world.md', worldMd),
    ...(w.factions ?? []).filter(f => f.name).map(f => writeEntityPart(slug, 'faction', toSlug(f.name!), 'profile',
      renderFactionProfile({ name: f.name!, description: f.description ?? '', region: '', seat: '', goals: f.goals ?? '', methods: f.methods ?? '', extra: '' }))),
    writeCampaignFile(slug, 'manifest.json', JSON.stringify(manifest, null, 2)),
    upsertQuests(slug, initialQuests),
    writeCampaignFile(slug, 'acts.json', JSON.stringify(rawActs, null, 2)),
    ...npcFiles,
    ...locationFiles,
    ...scenarioFiles,
  ]);
}
