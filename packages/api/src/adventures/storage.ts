import { randomUUID } from 'crypto';
import path from 'path';
import type { SavedAdventureMeta, WorldMeta, Dungeon, Quest, ScenarioStoryboard } from 'shared';
import { PUZZLE_DIFFICULTY, isDungeonQuest } from 'shared';
import { campaignDir, emptyManifest, QUEST_STATUSES } from '../storage.ts';
import { getTextStore, getMediaStore } from '../storage/index.ts';
import { campaignAssetUrl, scenarioSlideUrl } from '../dungeon/storyboard.ts';
import { logError } from '../logger.ts';

export { SAVED_ADVENTURES_DIR } from '../storage/mirror.ts';
import { SAVED_ADVENTURES_DIR } from '../storage/mirror.ts';

export function slugifyAdventureName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function adventureDir(slug: string): string {
  return path.join(SAVED_ADVENTURES_DIR, slug);
}

// Collision-avoidance for a new saved-adventure directory, scoped to SAVED_ADVENTURES_DIR.
// adventure.json is always the last thing saveCampaignAsAdventure writes, so its presence is
// the marker that a slug is already taken.
export async function uniqueAdventureSlug(base: string): Promise<string> {
  let slug = base;
  let n = 2;
  while (await getTextStore().exists(path.join(adventureDir(slug), 'adventure.json'))) {
    slug = `${base}-${n}`;
    n++;
  }
  return slug;
}

// Files that hold live-play state, never part of a reusable template.
const PLAY_STATE_FILES = ['chat.json', 'encounter.json', 'world-state.json', 'nemeses.json', 'party-allies.json', 'puzzle-bypasses.json',
  // The co-GM's lobby login (coGm/gmLogin.ts): a copy would let it into every game made from the template.
  'gm.json',
  // The Discord bot's key hash and who is who on the call (discord/link.ts): this table's, not the template's.
  'discord.json',
  // The nemesis gate's recent decisions (nemesis/gate.ts): this table's play.
  'nemesis-gate.json'];
// voice: a Discord call's recorded sessions (discord/voiceStore.ts).
const PLAY_STATE_DIRS = ['party', 'sessions', 'voice'];

async function countEntities(entitiesDir: string): Promise<SavedAdventureMeta['entityCount']> {
  const types = ['npc', 'creature', 'faction', 'location'] as const;
  const counts = await Promise.all(
    types.map(async type => {
      const entries = await getTextStore().list(path.join(entitiesDir, type));
      return entries.filter(f => !f.includes('.')).length;
    }),
  );
  return { npc: counts[0]!, creature: counts[1]!, faction: counts[2]!, location: counts[3]! };
}

export async function saveCampaignAsAdventure(campaignSlug: string, adventureSlug: string, name: string): Promise<void> {
  const textStore = getTextStore();
  const mediaStore = getMediaStore();
  const srcDir = campaignDir(campaignSlug);
  const dstDir = adventureDir(adventureSlug);

  // Sequential, not Promise.all: on the local backend both stores physically share one
  // directory tree, so concurrent copies race to create the same destination folder.
  await textStore.copyPrefix(srcDir, dstDir);
  await mediaStore.copyPrefix(srcDir, dstDir);

  await Promise.all([
    ...PLAY_STATE_FILES.map(f => textStore.delete(path.join(dstDir, f))),
    ...PLAY_STATE_DIRS.map(d => Promise.all([
      textStore.deletePrefix(path.join(dstDir, d)),
      mediaStore.deletePrefix(path.join(dstDir, d)),
    ])),
  ]);

  // Every dungeon's story openings: the only thread beats a fresh start has (the rest are written in play).
  const dungeonKeys = async () => [
    ...(await textStore.list(path.join(dstDir, 'dungeons'))).filter(n => n.endsWith('.json')).map(n => path.join(dstDir, 'dungeons', n)),
    path.join(dstDir, 'dungeon.json'),
  ];
  const openings = new Set<string>();
  for (const key of await dungeonKeys()) {
    const raw = await textStore.get(key);
    if (raw !== null) for (const t of (JSON.parse(raw) as Dungeon).questlines ?? []) if (t.opening) openings.add(t.opening.id);
  }

  // Quests/dungeon reset to a fresh starting state — a template is replayed from scratch every
  // time, never resumed mid-progress. Any quest seeded by a dungeon's own goals (sourceDungeonId
  // set — see generateDungeonQuests and a thread's opening) was never discovery-gated: it's written straight
  // to 'open' at dungeon-generation time and the dungeon's closed-world narration never fires a
  // QUEST_ADD to un-hide it, so resetting it to 'undiscovered' would hide it forever. Only
  // campaign-level narrative quests (no sourceDungeonId — discovered mid-session via QUEST_ADD)
  // reset to 'undiscovered'. A strand's quest the Director wrote in play is dropped — only openings start a story.
  // Quests are filed by status (quests/<status>/<id>.json), so a reset is a move between folders.
  try {
    const questsDir = path.join(dstDir, 'quests');
    for (const status of QUEST_STATUSES) {
      for (const file of (await textStore.list(path.join(questsDir, status))).filter(f => f.endsWith('.json'))) {
        const key = path.join(questsDir, status, file);
        const raw = await textStore.get(key);
        if (raw === null) continue;
        const quest = JSON.parse(raw) as Quest;
        if (isDungeonQuest(quest) && !openings.has(quest.id)) { await textStore.delete(key); continue; }
        const reset: Quest = { ...quest, status: quest.sourceDungeonId ? 'open' : 'undiscovered', log: [], goals: quest.goals.map(({ evidence: _e, at: _a, ...g }) => ({ ...g, status: 'open' as const })) };
        await textStore.put(path.join(questsDir, reset.status, file), JSON.stringify(reset, null, 2));
        if (reset.status !== status) await textStore.delete(key);
      }
    }
  } catch (err) { logError('adventures/storage:saveCampaignAsAdventure:quests', err); }

  // Every dungeon, both storage shapes: dungeons/<id>.json plus a legacy single dungeon.json
  // (pre-step-15 saves) — same pair loadDungeons reads. Handling only the legacy file left every
  // multi-dungeon campaign saving a template with its loot and traps still revealed.
  let hasDungeon = false;
  try {
    for (const key of await dungeonKeys()) {
      const raw = await textStore.get(key);
      if (raw === null) continue;
      const dungeon = JSON.parse(raw) as Dungeon;
      // Only entities that are actually hidden behind a Perception check reset — decorative props
      // (type 'object') are placed with discovered: true and stay that way (see placer.ts), since
      // furniture isn't something a search reveals. Resetting them too left every prop invisible in
      // any campaign cloned from a template.
      dungeon.entities = dungeon.entities.map(e => e.hideDC === undefined ? e : { ...e, discovered: false });
      // The story starts over: nothing has happened, no goal is met, only the strands with an opening (or a parent) are known.
      dungeon.facts = [];
      if (dungeon.questlines) dungeon.questlines = dungeon.questlines.map(({ outcome: _outcome, ask: _ask, ...t }) => ({
        ...t, status: 'active', revealed: !!t.opening || !!t.parentQuestId, questIds: t.opening ? [t.opening.id] : [],
        goals: t.goals.map(({ evidence: _e, at: _a, ...g }) => ({ ...g, status: 'open' as const })),
        ...(t.leads ? { leads: t.leads.map(({ hitAt: _hitAt, ...l }) => l) } : {}),
      }));
      // The story beneath, as written: nothing bent, nothing triggered, everything back where it started.
      if (dungeon.story) {
        const s = dungeon.story;
        dungeon.story = {
          ...s, changes: [],
          truths: s.truths.filter(t => !t.fromPlay),
          triggers: s.triggers.map(({ fired: _fired, ...t }) => t),
          forces: s.forces.map(({ intent: _intent, ...f }) => ({ ...f, where: f.home ?? f.where })),
          assets: s.assets.map(({ form: _form, holder, ...a }) => ({ ...a, ...(a.home ?? holder ? { holder: a.home ?? holder! } : {}) })),
        };
      }
      // The puzzle as set: nothing solved, no hints past the up-front ones, every lock shut again.
      if (dungeon.puzzle) {
        const p = dungeon.puzzle;
        p.revealed = [];
        p.layers = p.layers.map(({ solved: _solved, ...l }) => ({ ...l, hintsGiven: Math.min(PUZZLE_DIFFICULTY[p.difficulty].upfrontHints, Math.max(0, l.hints.length - 1)) }));
        for (const l of p.layers) {
          const lock = dungeon.entities.find(e => e.id === l.lockId);
          if (lock?.type === 'door' && (lock.puzzleLock || lock.requiresKeyId)) lock.doorState = lock.requiresKeyId ? 'locked' : 'sealed';
          else if (lock?.type === 'loot' && l.effect.kind !== 'reveal') lock.locked = true;
        }
      }
      await textStore.put(key, JSON.stringify(dungeon, null, 2));
      hasDungeon = true;
    }
  } catch (err) { logError('adventures/storage:saveCampaignAsAdventure:dungeon', err); }

  const manifestKey = path.join(dstDir, 'manifest.json');
  try {
    const raw = await textStore.get(manifestKey);
    if (raw !== null) {
      const original = JSON.parse(raw) as { currentLocation: string | null };
      const fresh = { ...emptyManifest(), currentLocation: original.currentLocation };
      await textStore.put(manifestKey, JSON.stringify(fresh, null, 2));
    }
  } catch (err) { logError('adventures/storage:saveCampaignAsAdventure:manifest', err); }

  // A template is reused across many campaigns — never carry the source game's password along.
  const worldMetaKey = path.join(dstDir, 'world.json');
  const worldMeta = await (async () => {
    try {
      const raw = await textStore.get(worldMetaKey);
      if (raw === null) return null;
      const parsed = JSON.parse(raw) as WorldMeta;
      const { gamePassword: _pw, ...stripped } = parsed;
      await textStore.put(worldMetaKey, JSON.stringify(stripped, null, 2));
      return stripped;
    } catch (err) { logError('adventures/storage:saveCampaignAsAdventure:worldMeta', err); return null; }
  })();

  const meta: SavedAdventureMeta = {
    slug: adventureSlug,
    name,
    sourceType: worldMeta?.type ?? 'campaign',
    savedAt: new Date().toISOString(),
    hasDungeon,
    ...(worldMeta?.scenarioSynopsis ? { scenarioSynopsis: worldMeta.scenarioSynopsis } : {}),
    ...(worldMeta?.concept?.name ? { theme: worldMeta.concept.name } : {}),
    entityCount: await countEntities(path.join(dstDir, 'entities')),
  };
  await textStore.put(path.join(dstDir, 'adventure.json'), JSON.stringify(meta, null, 2));
}

/** A saved adventure generated alongside a new game (mirror.ts): reserved now, marked building,
 * filled by the generation run's writes, finished by finishSavedAdventure. Returns its slug. */
export async function startSavedAdventure(name: string, sourceType: WorldMeta['type']): Promise<string> {
  const slug = await uniqueAdventureSlug(slugifyAdventureName(name) || 'adventure');
  const meta: SavedAdventureMeta = {
    slug, name, sourceType, savedAt: new Date().toISOString(), hasDungeon: false, building: true,
    entityCount: { npc: 0, creature: 0, faction: 0, location: 0 },
  };
  await getTextStore().put(path.join(adventureDir(slug), 'adventure.json'), JSON.stringify(meta, null, 2));
  return slug;
}

/** Generation is done: the saved adventure takes its game's name, type and blurb, counts what it
 * holds, and can be played or deleted. */
export async function finishSavedAdventure(slug: string): Promise<void> {
  const textStore = getTextStore();
  const dir = adventureDir(slug);
  const prev = await loadSavedAdventureMeta(slug);
  if (!prev) return;
  const raw = await textStore.get(path.join(dir, 'world.json'));
  const worldMeta = raw === null ? null : JSON.parse(raw) as WorldMeta;
  const hasDungeon = (await textStore.list(path.join(dir, 'dungeons'))).some(n => n.endsWith('.json')) || await textStore.exists(path.join(dir, 'dungeon.json'));
  const { building: _building, ...rest } = prev;
  const meta: SavedAdventureMeta = {
    ...rest,
    name: worldMeta?.name ?? prev.name,
    sourceType: worldMeta?.type ?? prev.sourceType,
    savedAt: new Date().toISOString(),
    hasDungeon,
    ...(worldMeta?.scenarioSynopsis ? { scenarioSynopsis: worldMeta.scenarioSynopsis } : {}),
    ...(worldMeta?.concept?.name ? { theme: worldMeta.concept.name } : {}),
    entityCount: await countEntities(path.join(dir, 'entities')),
  };
  await textStore.put(path.join(dir, 'adventure.json'), JSON.stringify(meta, null, 2));
}

/** Whether a saved adventure is still being generated alongside its game. */
export async function isSavedAdventureBuilding(slug: string): Promise<boolean> {
  return (await loadSavedAdventureMeta(slug))?.building === true;
}

export async function loadSavedAdventureMeta(slug: string): Promise<SavedAdventureMeta | null> {
  try {
    const raw = await getTextStore().get(path.join(adventureDir(slug), 'adventure.json'));
    if (raw === null) return null;
    const meta = JSON.parse(raw) as SavedAdventureMeta;
    // Only dungeon-crawls generate a scenarioSynopsis (see routes/campaigns.ts). Campaigns/one-shots
    // already have an equivalent blurb in worldMeta.concept.description — same fallback HomePage
    // and GameLobbyPage use client-side (c.scenarioSynopsis ?? c.concept?.description) — applied
    // here, read-time, so saves made before this existed (e.g. vesper-hollow) pick it up too.
    if (meta.scenarioSynopsis === undefined) {
      try {
        const worldRaw = await getTextStore().get(path.join(adventureDir(slug), 'world.json'));
        const description = worldRaw === null ? undefined : (JSON.parse(worldRaw) as WorldMeta).concept?.description;
        if (description) meta.scenarioSynopsis = description;
      } catch (err) { logError('adventures/storage:loadSavedAdventureMeta:conceptFallback', err); }
    }
    return meta;
  } catch (err) {
    logError('adventures/storage:loadSavedAdventureMeta', err);
    return null;
  }
}

export async function listSavedAdventures(): Promise<SavedAdventureMeta[]> {
  const slugs = await getTextStore().list(SAVED_ADVENTURES_DIR);
  const results = await Promise.all(slugs.map(slug => loadSavedAdventureMeta(slug)));
  return results.filter((r): r is SavedAdventureMeta => r !== null);
}

export async function deleteSavedAdventure(slug: string): Promise<void> {
  const dir = adventureDir(slug);
  await Promise.all([getTextStore().deletePrefix(dir), getMediaStore().deletePrefix(dir)]);
}

// Zero LLM calls — the template already carries its starting location, undiscovered quests, and
// reset dungeon, so spinning up a copy is a plain storage clone plus a fresh campaign identity.
export async function copyAdventureToCampaign(adventureSlug: string, campaignSlug: string, campaignName: string): Promise<void> {
  const textStore = getTextStore();
  const mediaStore = getMediaStore();
  const srcDir = adventureDir(adventureSlug);
  const dstDir = campaignDir(campaignSlug);

  await textStore.copyPrefix(srcDir, dstDir);
  await mediaStore.copyPrefix(srcDir, dstDir);
  await textStore.delete(path.join(dstDir, 'adventure.json'));

  const worldMetaKey = path.join(dstDir, 'world.json');
  // A generated-alongside template carries its source game's generation state: the world is
  // finished by now, so no seal and not generating (its world.json was mirrored at creation), and
  // the copy is its own game, not the template's source.
  const { seal: _seal, savedAdventure: _saved, worldGenSeen: _seen, generating: _generating, ...original } = JSON.parse((await textStore.get(worldMetaKey))!) as WorldMeta;
  const worldMeta: WorldMeta = { ...original, id: randomUUID(), name: campaignName, originalName: original.originalName ?? original.name, campaignDir: campaignSlug };
  await textStore.put(worldMetaKey, JSON.stringify(worldMeta, null, 2));

  // scenario-storyboard.json bakes each slide's URL with the source campaign's slug baked in
  // (generateScenarioStoryboard writes it once, at generation time, for the campaign it was
  // generated for). A plain copy carries those stale URLs over unchanged — the physical
  // jpgs move to campaignSlug's own directory, but slides[].url still points at adventureSlug's
  // old campaign path, which 404s (black screen) once that source campaign is gone or was never
  // a live campaign route to begin with. Rewrite them to the new campaignSlug, same idea as the
  // worldMeta rewrite above.
  const storyboardKey = path.join(dstDir, 'scenario-storyboard.json');
  try {
    const raw = await textStore.get(storyboardKey);
    if (raw !== null) {
      const storyboard = JSON.parse(raw) as ScenarioStoryboard;
      storyboard.slides = storyboard.slides.map((slide, i) => ({ ...slide, url: scenarioSlideUrl(campaignSlug, i + 1) }));
      if (storyboard.film) storyboard.film = { ...storyboard.film, assets: storyboard.film.assets.map(a => a.url ? { ...a, url: campaignAssetUrl(campaignSlug, a.url.split('/').pop()!) } : a) };
      await textStore.put(storyboardKey, JSON.stringify(storyboard, null, 2));
    }
  } catch (err) {
    logError('adventures/storage:copyAdventureToCampaign:storyboard', err);
  }
}

