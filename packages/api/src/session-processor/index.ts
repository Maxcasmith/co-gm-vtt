import { randomUUID } from 'crypto';
import { groupLanguageNote } from '../speech.ts';
import { readChatLog, listEntitySlugs, readEntity, archiveChatLog, getWorldMeta, writeWorldMeta, readManifest, writeManifest, readQuests, newQuest, upsertQuests, VISIBLE_QUEST_STATUSES, readCampaignFile, readGoals, writeGoals, listVisitedDungeons, loadPartyAllies, readNemeses } from '../storage.ts';
import { withUsageTags } from '../usage.ts';
import { getConfig } from '../storage.ts';
import { getFeatureProvider, getFeatureProviderOr, type ChatMessage, type StoryProviderAdapter } from '../providers/index.ts';
import { toSlug } from '../combat/dice.ts';
import { feelingsOf } from './npcMemory.ts';
import { holdingTalker, hostilityOf } from '../dungeon/hostility.ts';
import { readDungeonLore } from '../dungeon/lore.ts';
import { toldBy } from '@/dungeon/facts.ts';
import { puzzleBlock } from '../dungeon/puzzle.ts';
import { readChatContext, sceneFor, audienceTracks, describeOtherGroups, type ChatAudience } from '../partyGroups.ts';
import { buildTriagePrompt, buildDMSystemPrompt, buildDungeonNarrationPrompt, buildStoryTagsPrompt, buildSessionNotesPrompt, buildGoalReviewPrompt, withGameResults, withTurnNote, withWorldChanges, withLanguages, withSpells, withGiverNote, type DmMode, type EntityType, type ExistingEntitySummary } from './prompts.ts';
import { GM_SENDER, PLOT_HOOK_TAGS, aiAllowed, isOpenLine, stripDmTags } from 'shared';
import { mergeVoice, recordVoice } from '@/discord/voiceTriage.ts';
import { earnNemesis } from '@/nemesis/gate.ts';
import { lightLeak } from '@/clearProse.ts';
import type { ChatPayload, Dungeon, Quest, Goal, PlotHookTag, DungeonStory } from 'shared';
import { logError } from '../logger.ts';
import { planningStream } from '../planningProgress.ts';
import { ENTITY_TYPES, type TriageEntity, parseTriageYaml, parseSessionNotesYaml, getPartyCharacters, getCharacterNames, summarizeParty, getCharacterSummaries, summarizeEntity, canonicalizeLocation, resolveEntity, mentionedPlaces, buildEntitySummaries } from './entitySummaries.ts';
import { ensureSessionQuests, generateDungeonQuests } from './sessionQuests.ts';
import { longJobNote, spellNote } from './spellMention.ts';

/** The dungeon's story as the narrator may use it (DM eyes only): what is true here — hidden truths flagged — and
 * what the things that matter are and where they are now. Never force intents: those are the Director's to act on. */
/** For the narrator in a dungeon conversation: who this one is in the story (their force's wants and current intent) and
 * what the party has done here (the facts' accounts) — without it the Pale Count stood mute through a talk about the
 * daughter the party had just killed. */
export function conversationBrief(dungeon: Dungeon, npcName: string): string {
  const name = npcName.trim().toLowerCase();
  const entity = dungeon.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === name);
  const force = dungeon.story?.forces.find(f => (entity && f.entityId === entity.id) || f.name.toLowerCase().replace(/^the /, '') === name.replace(/^the /, ''));
  const done = (dungeon.facts ?? []).filter(f => f.account).slice(-8).map(f => `- ${f.account}`);
  // What they know and haven't told yet (their leads) — it reaches the quest log once they say it (the Director's LEAD).
  const knows = (dungeon.questlines ?? []).filter(isOpenLine).flatMap(t => t.leads ?? [])
    .filter(l => l.hitAt === undefined && toldBy(dungeon, l)?.toLowerCase() === name).map(l => `- ${l.note}`);
  return [
    force ? `${npcName} in this story: wants ${force.wants}; acts ${force.acts}${force.intent ? `; now: ${force.intent}` : ''}.` : '',
    knows.length ? `What ${npcName} knows and has not told yet — tell it only when asked, bargained with or when it suits them, one thing at a time and in their own words:\n${knows.join('\n')}` : '',
    done.length ? `What the party has done here:\n${done.join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

/** The narrator's view of a talker's hostility (dungeon/hostility.ts) — only for one who can still turn on the party. */
function talkerHostility(dungeon: Dungeon, npc: string): { conversationHostility?: number } {
  const talker = holdingTalker(dungeon, npc);
  return talker ? { conversationHostility: hostilityOf(dungeon, talker) } : {};
}

export function storyLore(story: DungeonStory): string {
  return [
    ...story.truths.map(t => `- ${t.known ? '' : '[hidden] '}${t.statement}`),
    ...story.assets.map(a => `- ${a.name}: ${a.nature}${a.form || a.holder ? ` Now: ${[a.form, a.holder && `in ${a.holder}`].filter(Boolean).join(', ')}.` : ''}`),
  ].join('\n');
}

// ── DM chat response ──────────────────────────────────────────────────────────

const DM_SENDER = 'Virtual DM';

/** What the game already did for the speaker this turn (two-pass DM), and how the dungeon reacted (the Director). */
export interface GameResults { speaker: string; results?: string[]; note?: string; fallback?: string; world?: string[] }

/** The DM prompt for a two-pass turn: narrating what the game did, or the classifier's note on a line it handed back —
 * then whatever the Director changed. */
const twoPassPrompt = (system: string, game?: GameResults) => {
  const turn = game?.results?.length ? withGameResults(system, game.speaker, game.results) : game?.note ? withTurnNote(system, game.note) : system;
  return game?.world?.length ? withWorldChanges(turn, game.world) : turn;
};
// How many log lines each DM turn gets, by state. A conversation gets the most — what was said and
// promised is the whole point of it, and running short is what makes the narrator re-invent details
// it already established. Exploration and fights carry their facts in the scene, map and combat log.
const HISTORY = { explore: 30, conversation: 100, combat: 20, dungeon: 30 } as const;

/** Someone died in the chat the DM sees (deathSaves.ts posts it) — Revivify is possible. */
const someoneDied = (log: ChatPayload[]) => log.some(m => m.senderName === 'Combat' && m.text.endsWith(' has perished.'));

/** A narrator turn. A reasoning model can spend its whole output on thinking and return no text
 * (crown-faith: an OOC question went unanswered, then the next map event answered it instead) — so
 * an empty reply is asked for once more, then thrown for dispatchToTracks to show as a DM error
 * rather than leaving the player waiting on nothing. */
/** The model's own working notes left in the prose — a tag's name said as a word, or orders about tags and sentences
 * ("Need one sentence of narration then the NPC speech. Use SPEAKING_AS tag. Ensure no other tags." — autoplay
 * 2026-11-23, gpt-oss-20b). Players must never read them. */
export function notesLeak(prose: string): string[] {
  const hits = [...prose.matchAll(/\b[A-Z]{3,}(?:_[A-Z]+)+\b|\b(?:use|include|ensure|add|output|no other)\b[^.]{0,30}\btags?\b|\bone sentence of narration\b|\bthe NPC speech\b|\bwe need to (?:output|write|give|include|add|answer)\b|\b(?:check )?tag and (?:the )?clock\b|\bcorrect (?:tag )?syntax\b|\bprovide (?:the )?narrat(?:ive|ion)\b|^(?:we |i )?(?:need to|should|must) (?:add|give|include|output|write|provide|request)\b[^.]{0,80}\b(?:check|roll|tag|narrat\w*)\b/gi)].map(m => m[0]);
  // A reply that opens by planning itself ("We should give the check: …").
  const plan = prose.trim().match(/^(?:we|i) (?:should|need to|must)\b[^.:]{0,80}:|^(?:need to|let['’]s)\b[^.:]{0,80}:/i)?.[0];
  if (plan) hits.push(plan);
  return [...new Set(hits)];
}

/** `reply` with every sentence of the model's notes taken out — tags kept wherever they sat. */
export function withoutNotes(reply: string): string {
  // Tags masked while splitting, so a sentence break is never found inside one ("[[REQUEST_CHECK:Bull|…]]").
  const tags: string[] = [];
  const masked = reply.replace(/\[\[[^\]]*\]\]/g, t => `\u0000${tags.push(t) - 1}\u0000`);
  const unmask = (s: string) => s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => tags[Number(i)]!);
  return masked.split(/(?<=[.!?:])\s*(?=[A-Z"“\u0000])/)
    .map(unmask)
    .map(s => notesLeak(stripDmTags(s)).length ? (s.match(/\[\[[^\]]*\]\]/g) ?? []).join(' ') : s)
    .join(' ').replace(/\s+/g, ' ').trim();
}

/** Past this many words a player, a narrator reply is a wall of text (both narrators ask ~40, a scene opening ~50). */
const WORDS_PER_SPEAKER = 60;

export async function narrate(provider: StoryProviderAdapter, system: string, messages: ChatMessage[], fallback?: string): Promise<string> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const reply = await provider.chat(system, messages);
    // Narrating a game action (two-pass `fallback`), a reply that is only tags is as empty as none.
    if (!(fallback === undefined ? reply : stripDmTags(reply)).trim()) { console.warn(`[dm] empty narrator reply (attempt ${attempt} of 2)`); continue; }
    // A reply that names the lights themselves (clearProse.ts LIGHTING) is asked once more, named — appended, so the
    // cached prefix holds. A second leak is kept: a word too many beats no reply.
    const prose = stripDmTags(reply), leaked = [...lightLeak(prose), ...notesLeak(prose)];
    // A wall of text is asked once more, cut to its spotlight (clearProse.ts LIGHTING: shorter beats longer). The cap
    // is per player speaking this turn — several players' lines arrive together and each is answered.
    const speakers = new Set([...(messages.at(-1)?.content ?? '').matchAll(/^\[([^\]]+)\]:/gm)].map(m => m[1])).size || 1;
    const words = prose.split(/\s+/).filter(Boolean).length, long = words > WORDS_PER_SPEAKER * speakers;
    // A second reply still carrying the model's notes has those sentences cut: players never read them.
    if (attempt === 2 && notesLeak(prose).length) return withoutNotes(reply);
    if ((!leaked.length && !long) || attempt === 2) return reply;
    console.warn(`[dm] narrator reply ${leaked.length ? `named the lights ("${leaked.join('", "')}")` : `ran ${words} words`} — asking again`);
    system = `${system}\n\n${leaked.length
      ? `Your last reply said "${leaked.join('", "')}". The lights are how you build a reply, never words in it — say what the players see and hear instead.`
      : `Your last reply ran ${words} words — far too long. Keep the spotlight and one clause of fill; cut the rest, and keep every tag.`}`;
  }
  // The game already acted (the roll button is up, the item moved): say so plainly rather than show an error.
  if (fallback) return fallback;
  throw new Error('the DM came back with nothing — say that again');
}

export function isDmSender(senderName: string): boolean {
  return senderName === DM_SENDER || senderName === GM_SENDER || senderName.endsWith(' (Virtual DM)');
}

/** Player text goes to the model inside <player> tags so it can never pass for a system line
 * ("[Roll Result]: ..." typed into chat) or close the tag early — angle brackets are escaped and
 * newlines flattened, so nothing typed can start a line of its own. */
function wrapPlayerText(name: string, text: string): string {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\s*\n\s*/g, ' ');
  return `<player name="${esc(name)}">${esc(text)}</player>`;
}

// Build alternating user/assistant turns from the recent chat log.
// DM lines (plain or NPC-voiced "X (Virtual DM)") → assistant; System/Combat and the world map's
// trip/search lines → user, labelled as system output; players → user, wrapped in <player> tags (see
// the prompt's Player input section). A map line is never the DM's own words: kept as assistant it
// was dropped off the end below, so a travel event's turn never learned the party had moved.
export function buildChatMessages(log: ChatPayload[], limit: number = HISTORY.explore): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const msg of log.slice(-limit)) {
    const role = isDmSender(msg.senderName) && !msg.mapNote ? 'assistant' : 'user';
    const content = role === 'assistant' ? msg.text
      : msg.mapNote ? `[Map]: ${msg.text}`
      : msg.inventoryNote ? `[Inventory]: ${msg.text}`
      // A roll carries its breakdown (a few recruit rolls only their "X rolls Skill: N" text); any other System line is a
      // notice the players already saw (a cast, lost concentration) — labelled a roll, the DM narrated it back as news.
      : msg.senderName === 'System' ? (msg.breakdown || / rolls [^:]+: \d+/.test(msg.text) ? `[Roll Result]: ${msg.text}` : `[Game]: ${msg.text}`)
      : msg.senderName === 'Combat' ? `[Combat log]: ${msg.text}`
      : wrapPlayerText(msg.senderName, msg.text);
    // Merge consecutive same-role messages (can happen if multiple players speak before DM responds)
    const last = messages[messages.length - 1];
    if (last?.role === role) {
      last.content += `\n${content}`;
    } else {
      messages.push({ role, content });
    }
  }

  // Ensure we end on a user message (the AI can't respond to itself)
  while (messages.length > 0 && messages[messages.length - 1]?.role === 'assistant') {
    messages.pop();
  }
  return messages;
}

// Open-world narration only — anything inside a dungeon goes through
// getDungeonNarrationResponse instead.
/** `turnBack` — the reply before this one tried to take the party out of the sealed starting town
 * and was thrown away (session.ts): this one must keep them inside. */
/** `combatActive` — this audience's own fight is on (session.ts): the combat prompt. `game` — two-pass DM: what the
 * game already did for the speaker's action (actions.ts), narrated rather than decided (prompts.ts withGameResults). */
export async function getDMResponse(campaignSlug: string, audience: ChatAudience, combatActive: boolean, turnBack = false, game?: GameResults): Promise<string> {
  const [config, meta, log, manifest, tracks, allies, nemeses] = await Promise.all([
    getConfig(),
    getWorldMeta(campaignSlug),
    readChatContext(campaignSlug, audience),
    readManifest(campaignSlug),
    audienceTracks(campaignSlug, audience),
    loadPartyAllies(campaignSlug),
    readNemeses(campaignSlug),
  ]);
  const conversation = manifest ? (await sceneFor(campaignSlug, manifest, tracks)).conversation : undefined;
  const mode: DmMode = combatActive ? 'combat' : conversation ? 'conversation' : 'explore';

  const [baseSummaries, elsewhere, mentioned] = await Promise.all([
    buildEntitySummaries(campaignSlug, audience),
    describeOtherGroups(campaignSlug, audience),
    mentionedPlaces(campaignSlug, audience, log.slice(-3).map(m => m.text).join('\n')),
  ]);
  // Whether the starting town is sealed rides in the town's own `seal` part (worldGen.ts), seen only
  // while the party is in it. This is just the retry after a reply that tried to get out anyway.
  const turnedBack = turnBack && meta?.seal && !meta.seal.open
    ? `## Turned back\nThe party just tried to leave, but the town is sealed: ${meta.seal.reason}\nThey did not get out — they are still inside the town. Turn them back in the story, and emit no LEAVE or TRAVEL tag.`
    : '';
  const entitySummaries = [baseSummaries, mentioned, elsewhere, turnedBack].filter(Boolean).join('\n\n');
  const characterSummaries = await getCharacterSummaries(campaignSlug);

  const messages = buildChatMessages(log, HISTORY[mode]);
  if (messages.length === 0) return '';

  const worldType = (meta?.type === 'module' ? 'campaign' : meta?.type) ?? 'campaign';
  // Maps the party explored and left behind. Listing them is what lets the model mark a return
  // visit as a reopen instead of silently asking for a fresh dungeon at the same address.
  const visitedLocations = (await listVisitedDungeons(campaignSlug)).map(d => d.name);
  const system = buildDMSystemPrompt(
    meta?.name ?? 'Unknown World',
    worldType,
    entitySummaries,
    characterSummaries,
    meta?.tags ?? [],
    visitedLocations,
    mode,
    {
      someoneDied: someoneDied(log),
      hasAllies: allies.length > 0,
      activeNemesis: nemeses.some(n => n.status === 'active'),
      // buildEntitySummaries lists the board only while the group is in a town that has one.
      townBoard: baseSummaries.includes('### Missive board'),
      ...(conversation ? { conversationWith: conversation.npc } : {}),
    },
  );

  const langs = withLanguages(twoPassPrompt(system, game), conversation ? await groupLanguageNote(campaignSlug, conversation.npc, audience) : undefined);
  const party = await getPartyCharacters(campaignSlug);
  // A spell offered for a job that takes many castings: the game's own out-of-character sums, not narration (spellMention.ts).
  const plan = !combatActive && !game?.results ? await longJobNote(log, party, getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'))) : undefined;
  if (plan) return plan;
  // Talking with someone whose quest the party has open: how their job comes out, last, where the local model heeds it.
  const theirs = conversation ? (await readQuests(campaignSlug, ['open'])).filter(q => q.relatedNpc === toSlug(conversation.npc)) : [];
  const prompt = withGiverNote(withSpells(langs, spellNote(log, party)), theirs.length ? conversation!.npc : undefined, theirs.find(q => q.posted)?.id);
  return withUsageTags({ campaign: campaignSlug, kind: `dm-${mode}${game?.results ? '-results' : ''}` }, () => narrate(getFeatureProvider(config, 'dmChatResponse'), prompt, messages, game?.fallback));
}

// Dungeon narration, closed-world — the single entry point for anything happening inside a
// dungeon, combat or not (combatActive covers both). Deliberately does NOT call buildEntitySummaries — no world.md,
// faction entities, dm-brief.md, or campaign-wide quests reach this pathway, only what's seeded on the
// dungeon itself (goals) and quests actually sourced from it (sourceDungeonId match).
export async function getDungeonNarrationResponse(
  campaignSlug: string,
  dungeon: Dungeon,
  groundTruth: string,
  combatActive: boolean,
  audience: ChatAudience,
  game?: GameResults,
): Promise<string> {
  const [config, quests, log, party, elsewhere] = await Promise.all([
    getConfig(),
    readQuests(campaignSlug, VISIBLE_QUEST_STATUSES),
    readChatContext(campaignSlug, audience),
    getPartyCharacters(campaignSlug),
    describeOtherGroups(campaignSlug, audience),
  ]);
  const characterNames = party.map(c => c.name);
  const characterSummaries = summarizeParty(party);
  const tools = new Set(['lockpick', 'trap disarm kit']);

  // A conversation inside a dungeon is the same TrackScene.conversation the open world uses (effects.ts applyConversation).
  const manifest = combatActive ? null : await readManifest(campaignSlug);
  const conversation = manifest ? (await sceneFor(campaignSlug, manifest, await audienceTracks(campaignSlug, audience))).conversation : undefined;
  const messages = buildChatMessages(log, combatActive ? HISTORY.combat : conversation ? HISTORY.conversation : HISTORY.dungeon);
  if (messages.length === 0) return '';

  // Its own quests, and the one the party carried in (its main strand's parent — quests/progress.ts linkedQuestFor).
  const dungeonQuests = quests.filter(q => q.sourceDungeonId === dungeon.id || q.questlineId.startsWith(`${dungeon.id}:`) || dungeon.questlines?.some(t => t.parentQuestId === q.id));
  const system = buildDungeonNarrationPrompt({
    dungeonName: dungeon.name,
    dungeonQuests,
    characterNames,
    characterSummaries,
    groundTruth: elsewhere ? `${groundTruth}\n\n${elsewhere}` : groundTruth,
    combatActive,
    hasLockedDoor: dungeon.entities.some(e => e.type === 'door' && e.doorState === 'locked'),
    hasPickTools: party.some(c => c.inventory?.some(i => tools.has(i.name.toLowerCase()) && (i.quantity ?? 1) > 0)),
    someoneDied: someoneDied(log),
    ...(conversation ? { conversationWith: conversation.npc, conversationFeelings: await feelingsOf(campaignSlug, toSlug(conversation.npc)), conversationBrief: conversationBrief(dungeon, conversation.npc), ...talkerHostility(dungeon, conversation.npc) } : {}),
    ...(dungeon.story ? { storyLore: storyLore(dungeon.story) } : {}),
    ...await readDungeonLore(campaignSlug, dungeon.id).then(worldLore => worldLore ? { worldLore } : {}),
    // The puzzle, told while someone in this conversation stands at it.
    ...(() => { const puzzle = combatActive ? '' : characterNames.filter(n => audience === 'all' || audience.includes(n)).map(n => puzzleBlock(dungeon, n)).find(Boolean); return puzzle ? { puzzle } : {}; })(),
  });

  const kind = `${combatActive ? 'dm-dungeon-combat' : conversation ? 'dm-dungeon-conversation' : 'dm-dungeon'}${game?.results ? '-results' : ''}${game?.world?.length ? '-world' : ''}`;
  const langs = withLanguages(twoPassPrompt(system, game), conversation ? await groupLanguageNote(campaignSlug, conversation.npc, audience, dungeon) : undefined);
  const plan = !combatActive && !game?.results ? await longJobNote(log, party, getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse'))) : undefined;
  if (plan) return plan;
  const prompt = withSpells(langs, spellNote(log, party));
  return withUsageTags({ campaign: campaignSlug, kind }, () => narrate(getFeatureProvider(config, 'dmChatResponse'), prompt, messages, game?.fallback));
}

// ── main export ───────────────────────────────────────────────────────────────

export interface ProcessResult {
  skipped?: boolean;
  updated: string[];
  created: string[];
  cascaded: string[];
  notes: string[];
}

export interface GoalReviewResult {
  goalUpdates: Array<{ goalId: string; action: 'vague' | 'failed'; feedback?: string; consequence?: string }>;
  quests: Array<{ goalIds: string[]; name: string; description: string; relatedNpc?: string; relatedLocation?: string }>;
}

/**
 * Pure application of a parsed GoalReviewResult onto the campaign's goals — no I/O, no LLM call.
 * Split out from reviewSessionGoals so this branching (vague vs. failed, which quests are
 * well-formed enough to keep) is unit-testable without a network call — see
 * session-processor.goalReview.selfcheck.ts. Mutates `goals` in place and returns it alongside
 * any newly-generated Quest records.
 */
export function applyGoalReview(goals: Goal[], result: GoalReviewResult): { goals: Goal[]; newQuests: Quest[] } {
  const now = new Date().toISOString();
  for (const update of result.goalUpdates) {
    const goal = goals.find(g => g.id === update.goalId && g.ownerType === 'player');
    if (!goal) continue; // AI hallucinated an id, or it's not a player goal — ignore rather than throw
    if (update.action === 'vague') {
      goal.validationFeedback = update.feedback ?? 'This goal needs a clearer, more concrete outcome for the VDM to build on.';
    } else if (update.action === 'failed' && goal.status === 'active') {
      goal.status = 'failed';
      goal.failedAt = now;
      goal.failureConsequence = update.consequence ?? 'This goal has failed — what changed was left undetermined.';
    }
  }

  // A quest naming zero valid player-goal ids is malformed output, not a real hook — drop it
  // rather than write a Quest nothing can ever trace back to.
  const newQuests: Quest[] = result.quests
    .filter(q => q.goalIds.length > 0 && q.goalIds.every(id => goals.some(g => g.id === id && g.ownerType === 'player')))
    .map(q => newQuest({
      id: randomUUID(), name: q.name, description: q.description, status: 'open', log: [], addedAt: now.slice(0, 10),
      ...(q.relatedNpc ? { relatedNpc: q.relatedNpc } : {}),
      ...(q.relatedLocation ? { relatedLocation: q.relatedLocation } : {}),
      relatedGoalId: q.goalIds,
    }));

  // A goal a real quest now depends on is woven into the world — the player can no longer edit
  // or remove it out from under that quest (see isGoalLocked).
  for (const quest of newQuests) {
    for (const goalId of quest.relatedGoalId ?? []) {
      const goal = goals.find(g => g.id === goalId && g.ownerType === 'player');
      if (goal) goal.builtIntoWorld = true;
    }
  }

  return { goals, newQuests };
}

/**
 * Session-end review of active player goals: flags vague ones with feedback, lets the VDM
 * adjudicate failure, and spins up quest hooks from goals that are concrete and still open.
 * Best-effort — a parse/LLM failure here should never block the rest of session-end processing.
 * No-ops (no LLM call) when nobody has an active goal, same lazy-cost pattern as the story-tags pass above.
 */
async function reviewSessionGoals(campaignSlug: string, chatLogText: string, provider: StoryProviderAdapter): Promise<void> {
  const goals = await readGoals(campaignSlug);
  if (!goals.some(g => g.ownerType === 'player' && g.status === 'active')) return;

  const activeGoals = goals.filter(g => g.ownerType === 'player' && g.status === 'active');
  const raw = await planningStream(campaignSlug, 'goalReview', 'Reviewing character goals', provider, buildGoalReviewPrompt(activeGoals, chatLogText));
  console.log('[goal-review] raw response:\n', raw);
  const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
  const result = JSON.parse(cleaned) as GoalReviewResult;

  const { goals: updatedGoals, newQuests } = applyGoalReview(goals, result);
  await writeGoals(campaignSlug, updatedGoals);
  if (newQuests.length) {
    await upsertQuests(campaignSlug, newQuests);
  }

  const vagueCount = result.goalUpdates.filter(u => u.action === 'vague').length;
  const failedCount = result.goalUpdates.filter(u => u.action === 'failed').length;
  console.log(`[goal-review] ${campaignSlug}: ${vagueCount} flagged vague, ${failedCount} failed, ${newQuests.length} quest(s) created${newQuests.length ? ` (${newQuests.map(q => q.id).join(', ')})` : ''}`);
}

/** `voice`: the aggregated lines of the table's Discord call this session (discord/voiceTriage.ts aggregateVoice), in the
 * chat log's shape — merged into the log first. */
export async function processSession(campaignSlug: string, voice?: ChatPayload[]): Promise<ProcessResult> {
  if (voice?.length) await mergeVoice(campaignSlug, voice);
  const log = await readChatLog(campaignSlug);
  if (log.length === 0) return { skipped: true, updated: [], created: [], cascaded: [], notes: [] };

  const [config, meta] = await Promise.all([getConfig(), getWorldMeta(campaignSlug)]);
  // Dungeon crawls are self-contained, one or two sessions: no entity notes, acts, story tags or
  // goal-seeded quests to grow — the crawl recap reads only the archived log and the dungeon itself.
  // The dev toggle skips the same LLM passes during testing; ignored outside development.
  const devSkip = process.env.NODE_ENV === 'development' && config.devSkipSessionProcessing;
  // A co-GM game with Filing the Session off keeps the same archive, with no model pass (coGm/gate.ts).
  if (meta?.type === 'dungeon-crawl' || devSkip || !aiAllowed(meta, 'sessionTriage')) {
    await archiveChatLog(campaignSlug);
    return { updated: [], created: [], cascaded: [], notes: [] };
  }

  const provider = getFeatureProvider(config, 'sessionTriage');
  const today = new Date().toISOString().slice(0, 10);
  const characters = await getCharacterNames(campaignSlug);

  // Existing entities the triage model matches against — only the ones this session's chat names
  // (or the scene holds, or the party), so the prompt tracks the session, not the world's size.
  const said = ` ${log.map(m => `${m.senderName} ${m.text}`).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const named = (slug: string) => said.includes(` ${slug.replace(/-/g, ' ')} `) || said.includes(` ${slug.replace(/^the-/, '').replace(/-/g, ' ')} `);
  const sceneManifest = await readManifest(campaignSlug);
  const inScene = new Set([sceneManifest?.currentLocation, ...(sceneManifest?.npcs ?? []), ...(sceneManifest?.factions ?? [])]);
  const existingEntities: Record<EntityType, ExistingEntitySummary[]> = { npc: [], faction: [], location: [], character: [], nemesis: [] };
  for (const type of ENTITY_TYPES) {
    const slugs = (await listEntitySlugs(campaignSlug, type)).filter(s => type === 'character' || inScene.has(s) || named(s));
    existingEntities[type] = await Promise.all(slugs.map(async slug => ({
      slug,
      summary: summarizeEntity((await readEntity(campaignSlug, type, slug)) ?? ''),
    })));
  }

  // Pass 1 — triage
  const chatLogText = log.map(m => `[${m.senderName}]: ${m.text}`).join('\n');
  const triageRaw = await planningStream(campaignSlug, 'sessionTriage', 'Sorting what happened this session', provider, buildTriagePrompt(chatLogText, existingEntities));
  const triage = parseTriageYaml(triageRaw);

  const existingSlugs = new Set(
    ENTITY_TYPES.flatMap(t => existingEntities[t].map(e => `${t}:${e.slug}`)),
  );
  const updated: string[] = [];
  const created: string[] = [];
  const cascadeQueue: TriageEntity[] = [];
  const processed = new Set<string>();
  // A nemesis triage (or its cascade) names that isn't one on record yet becomes one only through the nemesis gate
  // (nemesis/gate.ts) — otherwise it's written up as the person they are. One on record is only written up: never
  // passed to the gate, where it would count as a return.
  const nemesisIds = new Set((await readNemeses(campaignSlug)).map(n => n.id));
  const gateNemesis = async (entity: TriageEntity) => {
    if (entity.type !== 'nemesis' || nemesisIds.has(entity.slug) || processed.has(`nemesis:${entity.slug}`)) return;
    const name = entity.slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    if (await earnNemesis(campaignSlug, { name, boundTo: 'party', detail: entity.reason }, log, 'triage')) nemesisIds.add(entity.slug);
    else entity.type = 'npc';
  };

  // Pass 2 — resolve touched + new entities
  const toResolve = [...triage.touched, ...triage.new];
  for (const entity of toResolve) {
    if (!ENTITY_TYPES.includes(entity.type)) continue;
    await canonicalizeLocation(campaignSlug, entity);
    await gateNemesis(entity);
    const key = `${entity.type}:${entity.slug}`;
    if (processed.has(key)) continue;
    processed.add(key);

    const { cascade } = await resolveEntity(campaignSlug, entity.type, entity.slug, log, characters, today, provider, entity.reason);
    (existingSlugs.has(key) ? updated : created).push(`${entity.type}/${entity.slug}`);
    cascadeQueue.push(...cascade);
  }

  // Pass 3 — cascade (depth 1)
  const cascaded: string[] = [];
  for (const entity of cascadeQueue) {
    if (!ENTITY_TYPES.includes(entity.type)) continue;
    await canonicalizeLocation(campaignSlug, entity);
    await gateNemesis(entity);
    const key = `${entity.type}:${entity.slug}`;
    if (processed.has(key)) continue;
    processed.add(key);

    await resolveEntity(campaignSlug, entity.type, entity.slug, log, characters, today, provider);
    cascaded.push(`${entity.type}/${entity.slug}`);
  }

  // A call's talk never fired the live record tags: written now, while the log the NPC digests read is still there. The
  // people and places this session already has files for go with it, so the tags land on those files, not new ones.
  if (voice?.length) {
    const onFile = [
      ...(['npc', 'location'] as const).flatMap(type => existingEntities[type].map(e => ({ type, slug: e.slug }))),
      ...[...processed].map(key => key.split(':') as [EntityType, string]).filter(([type]) => type === 'npc' || type === 'location')
        .map(([type, slug]) => ({ type: type as 'npc' | 'location', slug })),
    ];
    try { await recordVoice(campaignSlug, chatLogText, provider, onFile); } catch (err) { logError('session-processor/index:voiceRecords', err); }
  }

  await archiveChatLog(campaignSlug);

  // Act advancement check
  try {
    const [manifest, actsRaw] = await Promise.all([
      readManifest(campaignSlug),
      readCampaignFile(campaignSlug, 'acts.json'),
    ]);
    if (manifest && actsRaw) {
      const acts = JSON.parse(actsRaw) as Array<{ act: number; conditions: string[] }>;
      const currentActDef = acts.find(a => a.act === manifest.act);
      if (currentActDef?.conditions.length) {
        const conditionList = currentActDef.conditions.map((c, i) => `${i + 1}. ${c}`).join('\n');
        const checkPrompt = `You are tracking story progression for a TTRPG campaign.\n\nCurrent act: ${manifest.act}\nConditions to advance to act ${manifest.act + 1}:\n${conditionList}\n\nSession log:\n${chatLogText}\n\nBased on this session log, has at least one of the act ${manifest.act} completion conditions been clearly met? Be strict — partial progress does not count. Return ONLY valid JSON: {"advanceAct": true}  or {"advanceAct": false}`;
        const raw = await planningStream(campaignSlug, 'actCheck', 'Checking story progress', provider, checkPrompt);
        const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
        const result = JSON.parse(cleaned) as { advanceAct: boolean };
        if (result.advanceAct) {
          manifest.act = manifest.act + 1;
          await writeManifest(campaignSlug, manifest);
          console.log(`[act] advanced to act ${manifest.act}`);
        }
      }
    }
  } catch (err) {
    logError('session-processor/index:actAdvancement', err);
  }

  // Story tag growth — see WorldMeta.storyTags: what this campaign's play has actually proven to be
  // about, used by ensureSessionQuests to filter the plot hook pool.
  try {
    if (meta) {
      const existingTags = meta.storyTags ?? [];
      const candidateTags = PLOT_HOOK_TAGS.filter(t => !existingTags.includes(t));
      if (candidateTags.length) {
        const raw = await planningStream(campaignSlug, 'storyTags', 'Tagging story threads', provider, buildStoryTagsPrompt(chatLogText, candidateTags));
        const cleaned = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```\s*$/, '');
        const result = JSON.parse(cleaned) as { tags: Array<{ tag: string; confidence: number; evidence: string }> };
        const earned = result.tags
          .filter(t => t.confidence >= 70 && (candidateTags as readonly string[]).includes(t.tag))
          .map(t => t.tag as PlotHookTag);
        if (earned.length) {
          await writeWorldMeta(campaignSlug, { ...meta, storyTags: [...existingTags, ...earned] });
          console.log(`[story-tags] +${earned.length} for ${campaignSlug}: ${earned.join(', ')}`);
        }
      }
    }
  } catch (err) {
    logError('session-processor/index:storyTags', err);
  }

  // VDM session notes — best-effort, never blocks session end if the LLM call fails.
  let notes: string[] = [];
  try {
    const notesRaw = await planningStream(campaignSlug, 'sessionNotes', 'Writing session notes', provider, buildSessionNotesPrompt(chatLogText));
    notes = parseSessionNotesYaml(notesRaw);
  } catch (err) {
    logError('session-processor/index:sessionNotes', err);
  }

  // Player goal review — same feature/model as ensureSessionQuests/generateDungeonQuests below,
  // since this is quest generation too, just seeded from player goals instead of plot hooks.
  try {
    await reviewSessionGoals(campaignSlug, chatLogText, getFeatureProvider(config, 'questGeneration'));
  } catch (err) {
    logError('session-processor/index:goalReview', err);
  }

  return { updated, created, cascaded, notes };
}

export { ENTITY_TYPES, parseTriageYaml, parseSessionNotesYaml, getPartyCharacters, getCharacterNames, summarizeParty, getCharacterSummaries, summarizeEntity, canonicalizeLocation, resolveEntity, mentionedPlaces, buildEntitySummaries, regionContext } from './entitySummaries.ts';
export type { TriageEntity } from './entitySummaries.ts';
export { generateDmBrief, ensureSessionQuests, generateDungeonQuests } from './sessionQuests.ts';
export type { DmBriefResult } from './sessionQuests.ts';
