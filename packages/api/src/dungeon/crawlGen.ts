// A dungeon crawl, generated in the background: the game shows red (WorldMeta.generating) until it's
// all done, then green — there's no playable-but-unfinished stage. Each piece is a step
// (storage/genSteps.ts) with its outcome in crawlgen.json, so a failure, a retry or a server
// restart carries on from the step that hadn't finished, its half-written files cleared first.
import { randomUUID } from 'crypto';
import type { FactCondition, Quest, WorldConcept } from 'shared';
import {
  getConfig, getWorldMeta, listCampaigns, readCampaignFile, saveDungeon, saveDungeonAscii, updateWorldMeta, upsertQuests, writeCampaignFile,
} from '../storage.ts';
import { getFeatureProvider, type StoryProviderAdapter } from '../providers/index.ts';
import { buildDungeonCrawlPremisePrompt, buildDungeonScenarioGoalPrompt, buildDungeonScenarioSynopsisPrompt } from '../prompts.ts';
import { planningStream } from '../planningProgress.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { logError } from '../logger.ts';
import { genStep, rollBackUnfinished } from '../storage/genSteps.ts';
import { mirrorGeneration } from '../storage/mirror.ts';
import { finishSavedAdventure } from '../adventures/storage.ts';
import { serialized } from './creatureCatalogue.ts';
import { classifyCampaignGenre } from './genreTiles.ts';
import { generateScenarioStoryboard } from './storyboard.ts';
import { generateDungeon } from './index.ts';

/** crawlgen.json — each step's outcome. Written empty when the crawl is created. */
interface CrawlGenState {
  premise?: string;
  synopsis?: string;
  /** The opening goal derived from the synopsis — empty when that call failed (the manifest invents one). */
  /** The crawl's goal (the goal step), then every revealed thread's opening beat (the dungeon step). */
  opening?: Array<{ id: string; name: string; description: string; threadId?: string; condition?: FactCondition }>;
  dungeonId?: string;
  quests?: boolean;
  storyboard?: boolean;
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const STEP_DONE: Record<string, (st: CrawlGenState) => boolean> = {
  premise: st => st.premise !== undefined,
  synopsis: st => st.synopsis !== undefined,
  goal: st => st.opening !== undefined,
  dungeon: st => st.dungeonId !== undefined,
  quests: st => !!st.quests,
  storyboard: st => !!st.storyboard,
};

/** A provider whose streamed calls show in the lobby's Progress tab, labelled with the stage. */
function shown(slug: string, kind: string, label: () => string, provider: StoryProviderAdapter): StoryProviderAdapter {
  return { ...provider, stream: prompt => planningStream(slug, kind, label(), provider, prompt) };
}

const running = new Set<string>();

/** Generates (or carries on generating) dungeon crawl `slug`. Never throws; a failure leaves the
 * game red with WorldMeta.generating.error until a retry. A second call while one runs is ignored. */
export async function runCrawlGen(slug: string): Promise<void> {
  if (running.has(slug)) return;
  running.add(slug);
  try {
    const meta = await getWorldMeta(slug);
    if (!meta?.savedAdventure) throw new Error('The crawl has no saved adventure to generate into');
    const adventure = meta.savedAdventure;
    await mirrorGeneration(slug, adventure, () => crawlGen(slug));
    await finishSavedAdventure(adventure);
    await updateWorldMeta(slug, m => { delete m.generating; });
    console.log(`[crawlgen] ${slug}: done`);
  } catch (err) {
    logError('crawlGen', err);
    await updateWorldMeta(slug, m => { m.generating = { error: err instanceof Error ? err.message : String(err) }; })
      .catch(e => logError('crawlGen:markFailed', e));
  } finally {
    running.delete(slug);
  }
}

async function crawlGen(slug: string): Promise<void> {
  const st = JSON.parse(await readCampaignFile(slug, 'crawlgen.json') ?? '{}') as CrawlGenState;
  await rollBackUnfinished(slug, id => STEP_DONE[id]?.(st) ?? false);
  await updateWorldMeta(slug, m => { if (m.generating) m.generating = {}; });
  const queue = serialized();
  const save = () => queue(() => writeCampaignFile(slug, 'crawlgen.json', JSON.stringify(st, null, 2)));
  const step = (id: string, fn: () => Promise<void>) =>
    STEP_DONE[id]!(st) ? Promise.resolve() : genStep(slug, id, fn, async () => { await save(); return STEP_DONE[id]!(st); });

  const [meta, raw, config] = await Promise.all([getWorldMeta(slug), readCampaignFile(slug, 'meta.json'), getConfig()]);
  const { tags = [], concept } = (raw ? JSON.parse(raw) : {}) as { tags?: string[]; concept?: WorldConcept };
  if (!meta || !concept) throw new Error('The crawl has no world.json or concept to build from');
  // The client's rename step gave the user final say over the title before generation started.
  const title = meta.name;

  await step('premise', async () => {
    const reply = await planningStream(slug, 'dungeonPremise', 'Writing the premise', getFeatureProvider(config, 'dungeonPremise'), buildDungeonCrawlPremisePrompt(tags, title));
    let premise = concept.description;
    try { premise = parseLlmJson<{ premise?: string }>(reply).premise || premise; } catch (err) { logError('crawlGen:premise', err); }
    await writeCampaignFile(slug, 'world.md', `# ${title}\n\n${premise.trim()}`);
    st.premise = premise;
  });

  // Separate from the short premise above (that one stays a campaign-record blurb) — the richer,
  // dramatic scenario synopsis: read in full in the game lobby, and handed to the manifest as story
  // context so the dungeon serves this scenario rather than just the bare genre tags.
  await step('synopsis', async () => {
    let synopsis = st.premise!;
    try {
      const reply = await planningStream(slug, 'dungeonScenarioSynopsis', 'Writing the scenario synopsis', getFeatureProvider(config, 'dungeonScenarioSynopsis'), buildDungeonScenarioSynopsisPrompt(tags, title, st.premise!));
      synopsis = parseLlmJson<{ synopsis?: string }>(reply).synopsis || synopsis;
    } catch (err) { logError('crawlGen:synopsis', err); }
    const genre = await classifyCampaignGenre(tags, config);
    await updateWorldMeta(slug, m => { m.scenarioSynopsis = synopsis; m.genre = genre; }, true);
    st.synopsis = synopsis;
  });
  const synopsis = st.synopsis!;

  // The storyboard runs alongside the goal and the dungeon, and never throws.
  const storyboard = step('storyboard', async () => {
    await generateScenarioStoryboard(slug, title, synopsis, config);
    st.storyboard = true;
  });
  try {
    // One strong opening goal derived from the synopsis, not the manifest's own free-form invention — the same
    // opening-quest mechanism effects.ts's mid-campaign dungeon_gen uses. It opens the dungeon's main thread.
    await step('goal', async () => {
      st.opening = [];
      try {
        const goal = parseLlmJson<{ id?: string; name?: string; description?: string }>(
          await getFeatureProvider(config, 'questGeneration').complete(buildDungeonScenarioGoalPrompt(synopsis, 'dungeon-crawl', [])),
        );
        if (goal.name && goal.description) st.opening = [{ id: goal.id || slugify(goal.name), name: goal.name, description: goal.description }];
      } catch (err) { logError('crawlGen:goal', err); }
    });

    await step('dungeon', async () => {
      const id = randomUUID();
      const genre = (await getWorldMeta(slug))?.genre; // set by the synopsis step
      // Each stage's calls show in the lobby under that stage's name.
      let stage = 'Generating the dungeon';
      const dungeon = await generateDungeon(
        title, 'dungeon-crawl', shown(slug, 'dungeonGeneration', () => stage, getFeatureProvider(config, 'dungeonGeneration')), synopsis,
        { width: 100, height: 100, roomRange: meta.testWorld ? [3, 4] : [14, 20], partySize: meta.partySize ?? 4, id, opening: st.opening ?? [], ...(genre ? { genre } : {}), onProgress: message => { stage = message; } },
        () => {},
        config,
      );
      await saveDungeon(slug, dungeon);
      await saveDungeonAscii(slug, dungeon);
      st.dungeonId = id;
      // Every revealed thread's opening becomes a visible quest now — the goal above (kept verbatim) among them. The
      // rest of the story surfaces in play, as the Director writes each thread's next beat (session-processor/director.ts).
      st.opening = (dungeon.threads ?? []).flatMap(t => t.revealed && t.opening ? [{ ...t.opening, threadId: t.id }] : []);
    });

    await step('quests', async () => {
      const quests: Quest[] = (st.opening ?? []).map(o => ({ ...o, status: 'open', log: [], addedAt: new Date().toISOString().slice(0, 10), sourceDungeonId: st.dungeonId! }));
      await upsertQuests(slug, quests);
      st.quests = true;
    });
  } finally {
    await storyboard;
  }
}

/** On server start: carry on every crawl that was still generating. */
export async function resumeCrawlGen(): Promise<void> {
  try {
    for (const c of await listCampaigns()) {
      if (c.type === 'dungeon-crawl' && (c.worldStatus === 'pending' || c.worldStatus === 'failed')) void runCrawlGen(c.id);
    }
  } catch (err) { logError('crawlGen:resume', err); }
}
