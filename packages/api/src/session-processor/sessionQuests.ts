import path from 'path';
import { listEntitySlugs, writeEntityPart, appendEntityNotes, resolveLocationSlug, getWorldMeta, readManifest, readQuests, listQuestIds, newQuest, upsertQuests, QUEST_STATUSES, VISIBLE_QUEST_STATUSES, readCampaignFile, upsertQuestlines } from '../storage.ts';
import { getConfig } from '../storage.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { toSlug } from '../combat/dice.ts';
import { buildDmBriefPrompt, buildSessionQuestsPrompt, buildPlotHookCandidatePrompt, buildDungeonQuestPrompt } from './prompts.ts';
import type { AppConfig, Dungeon, Quest, PlotHook } from 'shared';
import { gamePlotHooks, markPlotHookUsed } from '../plotHookPool.ts';
import { aiAllowed } from 'shared';
import { logError } from '../logger.ts';
import { planningStream } from '../planningProgress.ts';
import { buildEntitySummaries } from './entitySummaries.ts';

export interface DmBriefResult {
  startingLocationSlug: string;
  dmBrief: string;
  initialQuests?: Array<{ id: string; name: string; description: string }>;
  acts?: Array<{ act: number; conditions: string[] }>;
}

export async function generateDmBrief(
  moduleName: string,
  locationSlugs: string[],
  npcSlugs: string[],
  factionSlugs: string[],
): Promise<DmBriefResult> {
  const config = await getConfig();
  const provider = getFeatureProvider(config, 'dmBrief');
  const prompt = buildDmBriefPrompt(moduleName, locationSlugs, npcSlugs, factionSlugs);
  const raw = await provider.complete(prompt);
  console.log('[dm-brief] raw response:\n', raw);
  const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
  const parsed = JSON.parse(cleaned) as DmBriefResult;
  // Guard: ensure the slug is actually in the provided list
  if (!locationSlugs.includes(parsed.startingLocationSlug)) {
    parsed.startingLocationSlug = locationSlugs[0] ?? '';
  }
  return parsed;
}

// ── Session quest generation ──────────────────────────────────────────────────

// Grounds a quest's invented cast as real entity files from the moment it's seeded, instead of
// leaving them as names that only exist inside quest description text — mirrors
// routes/campaigns.ts's syncCharacterToWorldLore (same "skip anything that collides with an
// existing slug" rule: a same-named entity is almost certainly the established one, and this
// pass must never clobber hand-authored lore). Returns the resolved slug for every entity passed
// in (whether newly created here or already on disk) so the caller can link a Quest record to it
// — see relatedNpc/relatedLocation on Quest.
async function seedNamedEntities(
  campaignSlug: string, originLabel: string, entities: Array<{ name: string; type: 'npc' | 'faction' | 'location'; description: string }>,
): Promise<Array<{ name: string; type: 'npc' | 'faction' | 'location'; slug: string }>> {
  return Promise.all(entities.filter(e => e.name?.trim()).map(async e => {
    const slug = e.type === 'location' ? await resolveLocationSlug(campaignSlug, e.name) : toSlug(e.name);
    const existingSlugs = await listEntitySlugs(campaignSlug, e.type);
    if (!existingSlugs.includes(slug)) {
      await writeEntityPart(campaignSlug, e.type, slug, 'profile', `# ${e.name}\n\n${e.description}\n`);
      await appendEntityNotes(campaignSlug, e.type, slug, `Introduced by "${originLabel}".`, e.type === 'location' ? '## Scene Notes' : '## Observed');
    }
    return { name: e.name, type: e.type, slug };
  }));
}

const UNDISCOVERED_THRESHOLD = 2;

// Deterministic pre-filter — the only judgment call left to the LLM is Task 3 in
// buildPlotHookCandidatePrompt (does this one fit well enough to beat an invented alternative).
// Empty storyTags means "not yet known" (see WorldMeta.storyTags), not "nothing fits" — every
// not-yet-used hook stays eligible until play has actually proven a theme, at which point overlap
// starts breaking ties toward what this campaign has shown itself to be about.
function pickEligiblePlotHook(hooks: PlotHook[], campaignSlug: string, storyTags: string[]): PlotHook | undefined {
  const eligible = hooks.filter(h =>
    !h.usedIn.some(u => u.campaignId === campaignSlug) &&
    (storyTags.length === 0 || h.tags.some(t => storyTags.includes(t))),
  );
  if (!eligible.length) return undefined;
  return eligible
    .map(h => ({ hook: h, overlap: h.tags.filter(t => storyTags.includes(t)).length }))
    .sort((a, b) => b.overlap - a.overlap)[0]!.hook;
}

export async function ensureSessionQuests(campaignSlug: string): Promise<void> {
  // Dungeon-crawl worlds are closed-world: quests come only from the dungeon's own seeded goals
  // (generateDungeonQuests), never invented mid-session. A campaign-wide invented quest here would be
  // untagged (no sourceDungeonId), so the dungeon narrator would never surface it — permanently
  // orphaned since there's no open-world narration path left to discover it through either.
  const meta = await getWorldMeta(campaignSlug);
  if (meta?.type === 'dungeon-crawl') return;
  // A co-GM game with Quests and Plot Hooks off: the GM writes the quests (pool hooks included), not this pass.
  if (!aiAllowed(meta, 'questGeneration')) return;

  const undiscoveredIds = await listQuestIds(campaignSlug, 'undiscovered');
  if (undiscoveredIds.length >= UNDISCOVERED_THRESHOLD) return;
  const quests = await readQuests(campaignSlug, VISIBLE_QUEST_STATUSES);

  try {
    const [manifest, actsRaw] = await Promise.all([
      readManifest(campaignSlug),
      readCampaignFile(campaignSlug, 'acts.json'),
    ]);

    const acts = actsRaw ? JSON.parse(actsRaw) as Array<{ act: number; conditions: string[] }> : [];
    const currentAct = manifest?.act ?? 1;
    const actConditions = acts.find(a => a.act === currentAct)?.conditions ?? [];

    const existingIds = [...undiscoveredIds, ...quests.map(q => q.id)];
    const openNames = quests.filter(q => q.status === 'open').map(q => q.name);
    const resolvedNames = quests.filter(q => q.status === 'resolved').map(q => q.name);

    const config = await getConfig();
    const provider = getFeatureProvider(config, 'questGeneration');
    const today = new Date().toISOString().slice(0, 10);

    // Pool contributes at most one quest per call — the rest of `needed` (if any) still comes from
    // plain invention below, same as before this feature existed.
    let remainingNeeded = UNDISCOVERED_THRESHOLD - undiscoveredIds.length;
    const newQuests: Quest[] = [];

    const entitySummaries = await buildEntitySummaries(campaignSlug);
    const pool = await gamePlotHooks(campaignSlug);
    const chosenHook = pickEligiblePlotHook(pool, campaignSlug, meta?.storyTags ?? []);
    if (chosenHook) {
      const candidatePrompt = buildPlotHookCandidatePrompt({
        campaignName: meta?.name ?? campaignSlug,
        entitySummaries,
        currentAct,
        actConditions,
        existingIds,
        openQuestNames: openNames,
        resolvedQuestNames: resolvedNames,
        currentLocation: manifest?.currentLocation ?? null,
        poolHook: { title: chosenHook.title, structuralRequirements: chosenHook.structuralRequirements, beats: chosenHook.beats },
      });

      const raw = await planningStream(campaignSlug, 'sessionQuestCandidates', 'Finding quests for this session', provider, candidatePrompt);
      console.log('[session-quests] plot-hook candidate raw response:\n', raw);
      const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
      const parsed = JSON.parse(cleaned) as {
        poolCandidate: {
          score: number;
          beats: Array<{ order: number; id: string; name: string; description: string }>;
          entities?: Array<{ name: string; type: 'npc' | 'faction' | 'location'; description: string }>;
        };
        inventedCandidate: { score: number; id: string; name: string; description: string };
      };

      const poolWins = parsed.poolCandidate.score > parsed.inventedCandidate.score
        && parsed.poolCandidate.beats.length === chosenHook.beats.length;

      if (poolWins) {
        const arcBeats = parsed.poolCandidate.beats
          .slice().sort((a, b) => a.order - b.order)
          .map(b => ({ order: b.order, questId: b.id, name: b.name, description: b.description }));
        const first = arcBeats[0]!;

        const seeded = await seedNamedEntities(campaignSlug, chosenHook.title, parsed.poolCandidate.entities ?? []);
        const relatedNpc = seeded.find(e => e.type === 'npc')?.slug;
        const relatedLocation = seeded.find(e => e.type === 'location')?.slug;
        // The hook's first beat is the questline's first quest; the rest is the outline each next quest follows, bent
        // by how play goes (quests/checker.ts) — never written up front as quests (docs/QUESTLINES.md).
        const questlineId = `ql-${first.questId}`;
        await upsertQuestlines(campaignSlug, [{
          id: questlineId, name: first.name, status: 'dormant', goals: [], questIds: [first.questId], source: 'plot-hook',
          hook: { plotHookId: chosenHook.id, outline: arcBeats.map(b => `${b.name}: ${b.description}`) },
          ...(relatedNpc ? { resolver: { kind: 'npc' as const, id: relatedNpc } } : {}),
        }]);
        newQuests.push(newQuest({
          id: first.questId, name: first.name, description: first.description, status: 'undiscovered', log: [], addedAt: today, questlineId,
          ...(relatedNpc ? { relatedNpc } : {}), ...(relatedLocation ? { relatedLocation } : {}),
        }));
        await markPlotHookUsed(chosenHook.id, campaignSlug);
        console.log(`[session-quests] plot hook "${chosenHook.title}" selected (score ${parsed.poolCandidate.score} vs invented ${parsed.inventedCandidate.score}) — a questline following ${arcBeats.length} beat(s)`);
      } else {
        const c = parsed.inventedCandidate;
        newQuests.push(newQuest({ id: c.id, name: c.name, description: c.description, status: 'undiscovered', log: [], addedAt: today }));
      }
      remainingNeeded -= 1;
    }

    if (remainingNeeded > 0) {
      const prompt = buildSessionQuestsPrompt({
        campaignName: meta?.name ?? campaignSlug,
        entitySummaries,
        currentAct,
        actConditions,
        existingIds: [...existingIds, ...newQuests.map(q => q.id)],
        openQuestNames: openNames,
        resolvedQuestNames: resolvedNames,
        currentLocation: manifest?.currentLocation ?? null,
        needed: remainingNeeded,
      });

      const raw = await planningStream(campaignSlug, 'sessionQuests', 'Writing session quests', provider, prompt);
      console.log('[session-quests] raw response:\n', raw);
      const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
      const generated = JSON.parse(cleaned) as Array<{
        id: string; name: string; description: string;
        relatedNpc?: { name: string; description: string } | null;
        relatedLocation?: { name: string; description: string } | null;
      }>;
      const knownIds = new Set([...existingIds, ...newQuests.map(q => q.id)]);
      for (const q of generated) {
        if (!q.id || !q.name || knownIds.has(q.id)) continue;
        knownIds.add(q.id);

        const toSeed: Array<{ name: string; type: 'npc' | 'location'; description: string }> = [];
        if (q.relatedNpc?.name) toSeed.push({ ...q.relatedNpc, type: 'npc' });
        if (q.relatedLocation?.name) toSeed.push({ ...q.relatedLocation, type: 'location' });
        const seeded = toSeed.length ? await seedNamedEntities(campaignSlug, q.name, toSeed) : [];
        const relatedNpc = seeded.find(e => e.type === 'npc')?.slug;
        const relatedLocation = seeded.find(e => e.type === 'location')?.slug;

        newQuests.push(newQuest({
          id: q.id, name: q.name, description: q.description, status: 'undiscovered', log: [], addedAt: today,
          ...(relatedNpc ? { relatedNpc } : {}), ...(relatedLocation ? { relatedLocation } : {}),
        }));
      }
    }

    if (newQuests.length) {
      await upsertQuests(campaignSlug, newQuests);
      console.log(`[session-quests] added ${newQuests.length} undiscovered quest(s): ${newQuests.map(q => q.id).join(', ')}`);
    }
  } catch (err) {
    logError('session-processor/index:ensureSessionQuests', err);
  }
}

// Generated BEFORE the dungeon itself (see effects.ts's dungeon_gen handler) — dungeonId is
// already decided by the caller and stamped onto every quest returned here, so unlike
// ensureSessionQuests these are never orphaned: they're scoped to this dungeon's closed-world
// narration from the moment they exist, whether or not the dungeon has finished generating yet.
export async function generateDungeonQuests(
  cid: string, dungeonId: string, name: string, dungeonType: string, storyContext: string, config: AppConfig,
): Promise<Quest[]> {
  try {
    const existingIds = (await Promise.all(QUEST_STATUSES.map(s => listQuestIds(cid, s)))).flat();
    const provider = getFeatureProvider(config, 'questGeneration');
    const prompt = buildDungeonQuestPrompt({ locationName: name, dungeonType, storyContext, existingIds });
    const raw = await planningStream(cid, 'dungeonQuests', `Quests for ${name}`, provider, prompt);
    const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
    const generated = JSON.parse(cleaned) as Array<{ id: string; name: string; description: string }>;

    const today = new Date().toISOString().slice(0, 10);
    return generated
      .filter(q => q.id && q.name && !existingIds.includes(q.id))
      .map(q => newQuest({ id: q.id, name: q.name, description: q.description, status: 'open' as const, log: [], addedAt: today, sourceDungeonId: dungeonId }));
  } catch (err) {
    logError('session-processor/index:generateDungeonQuests', err);
    return [];
  }
}
