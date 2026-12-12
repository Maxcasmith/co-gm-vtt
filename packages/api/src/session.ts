import path from 'path';
import { aiOnFor } from './coGm/gate.ts';
import { conversationOf } from './dungeon/runtime.ts';
import { handInFromAsk, onlyAsks, rewardFromSpeech } from './quests/effects.ts';
import { sendSpeech } from './speech.ts';
import { rememberCheckRequests } from './rollDcs.ts';
import { SKILL_ABILITY, trackOf, stripDmTags, type ChatPayload, type CheckRequest, type GroupColor, type RecordedFact } from 'shared';
import { CAMPAIGNS_DIR, listEntitySlugs, readEntity, getWorldMeta, getConfig, saveDungeon, loadDungeons, readManifest, writeManifest, emptyManifest, readQuests, upsertQuests, VISIBLE_QUEST_STATUSES, appendChatLog, replaceChatEntries, appendNote, listCharacters, readCampaignFile, updateCharacter, updateWorldMeta, writeEnding } from './storage.ts';
import { getTextStore } from './storage/index.ts';
import { townPeople } from './townPeople.ts';
import { factionsDigest, worldGenEvents } from './worldGen.ts';
import { getFeatureProvider, getFeatureProviderOr, hasFeatureProvider } from './providers/index.ts';
import { directDungeon } from './session-processor/director.ts';
import { buildRecapPrompt, buildDungeonRecapPrompt, buildDungeonEpiloguePrompt, hailWorldLine, buildArrivalOpeningPrompt, withoutNames, type ArrivalOpening } from './session-processor/prompts.ts';
import { loadState } from './worldGenCore.ts';
import { processSession, getDMResponse, getDungeonNarrationResponse, isDmSender } from './session-processor/index.ts';
import { describeDungeonState, describeDungeonGroundTruth, describeCombatLocation } from './dungeon/index.ts';
import { FIXES_TIME, processVdmResponse, repairMissedEvent, repairMissedPickup, type TagEffect } from './tag-processor.ts';
import { logError, logTagDebug } from './logger.ts';
import { arrivedAt, heardOf } from './townDirections.ts';
import { withUsageTags } from './usage.ts';
import { io, campaignRoom, activeSessions, dungeonsIn, dungeonOf, connected, dmQueue, dmBatch, fightOf, toFight, occupantsOf, inFlight, type Audience } from './state.ts';
import { batchWindow } from './utils/batchWindow.ts';
import { beginTurn, blendReplies, clearHolds, endTurn, flushHold, heldTurn, holdReply, turnsView, type Turn } from './dmHold.ts';
import { endCombat } from './combat/runtime/lifecycle.ts';
import { applyEffects, triesToLeaveSealedTown } from './effects.ts';
import { dropRepeats, playerTurn, twoPassAction } from './actions.ts';
import { accountForTurn } from './dungeon/facts.ts';
import { adaptDungeon, isPivotal } from './session-processor/adaptation.ts';
import { ABANDONED, runDirectorCommands } from './dungeon/toolkit.ts';
import { noteStoryUsed } from './dungeon/pacing.ts';
import { getWorldTimeSecs } from './combat/runtime/environment.ts';
import { conversationTurn, lockedDoorNear, roomTold, scoreTalkLine } from './dungeon/runtime.ts';
import { dungeonEvents, reacting } from './dungeon/events.ts';
import { pendingOf } from './dungeon/narrateEvents.ts';
import { dropObstacleCheck, forcesWith, holdObstacleCheck, obstaclesNear } from './dungeon/obstacle.ts';
import { clearHelp } from './help.ts';
import { awaitingRecruitRoll, dropRecruitRoll } from './recruit.ts';
import { beginClimax, draftClimax, draftIsStale, waitForClimax } from '@/dungeon/climax.ts';
import { advancePhase, phaseOf } from '@/dungeon/phase.ts';
import { audienceTracks, toTracks, tagForSplit, readChatContext, getPartyGroups, postChat, sceneFor, type ChatAudience } from './partyGroups.ts';
import { oocFacts, whereFacts } from './oocFacts.ts';
import { npcVoice } from './npcVoice.ts';
import { firstMeeting } from './session-processor/firstMeeting.ts';
import { judgeWandTurn } from '@/wandJudge.ts';
import { onDungeonEnded } from '@/quests/progress.ts';
import { isPlaceholder, namePlaceholder } from '@/session-processor/npcNaming.ts';
import { emitQuests } from '@/quests/questLog.ts';
import { waitForVoice } from '@/discord/voiceWait.ts';

// Keyed per campaign + audience tracks, not per campaign alone — two split groups' DM turns are
// independent and shouldn't wait on each other; same-track turns still serialize.
export function queueDMResponse(key: string, fn: () => Promise<void>): void {
  const prev = dmQueue.get(key) ?? Promise.resolve();
  dmQueue.set(key, prev.then(fn).catch(err => logError('index:queueDMResponse', err)));
}

/** The HUD roster (living + this session's dead) and which of them wear a skull — to `to`, or the whole campaign. */
export async function broadcastRoster(cid: string, to: Audience = io.to(campaignRoom(cid))): Promise<void> {
  const chars = await listCharacters(cid, { includeDead: true });
  to.emit('players:characters', Object.fromEntries(chars.map(c => [c.name, c.id])));
  to.emit('party:dead', chars.filter(c => c.deathState).map(c => c.name));
}

export function endSession(cid: string): void {
  const sessionId = activeSessions.get(cid);
  if (!sessionId) return;
  activeSessions.delete(cid);
  console.log(`[session] ${cid} ended session ${sessionId}`);
  io.to(campaignRoom(cid)).emit('session:state', false);
  // This session's dead are buried — off the roster for good (CLAUDE-README "Character death").
  void listCharacters(cid, { includeDead: true })
    .then(chars => Promise.all(chars.filter(c => c.deathState).map(c => updateCharacter(cid, c.id, x => ({ ...x, deathState: 'buried' })))))
    .then(() => broadcastRoster(cid));
  // Positions live on each dungeon already — just flush every loaded map.
  for (const dungeon of dungeonsIn(cid)) void saveDungeon(cid, dungeon);
  void readManifest(cid).then(manifest => {
    const m = manifest ?? emptyManifest();
    m.sessionsPlayed = (m.sessionsPlayed ?? 0) + 1;
    void writeManifest(cid, m);
  });
  // A session the Discord bot recorded waits for its transcript first, out of sight (discord/voiceWait.ts).
  void waitForVoice(cid).then(voice => processSession(cid, voice ?? undefined)).then(async result => {
    const names = [...(result.updated ?? []), ...(result.created ?? []), ...(result.cascaded ?? [])];
    const text = result.skipped
      ? 'Session ended — no chat to process.'
      : `Session ended — notes updated: ${names.join(', ') || 'nothing new'}`;
    io.to(campaignRoom(cid)).emit('chat:message', { text, senderName: 'System', timestamp: Date.now() });
    await emitQuests(cid);

    for (const noteText of result.notes ?? []) {
      try {
        const payload = { text: noteText, authorName: 'Virtual DM', timestamp: Date.now() };
        await appendNote(cid, payload);
        io.to(campaignRoom(cid)).emit('note:added', payload);
      } catch (err) { logError('session:endSession:note', err); }
    }
  });
}

// A dungeon's story is over: every strand closed — its goals all met, or one that can never be (facts.ts settleGoals),
// or "Party abandoned mission" when the last group walked out (toolkit.ts leaveDungeon). A strand a campaign quest
// opened ends that quest. A dungeon crawl IS the game: everyone gets the Congrats screen with each strand's outcome, the session ends
// (same processing as the menu's End Session), and the epilogue streams onto the screen as it's written.
dungeonEvents.on('questlines_closed', ({ cid, dungeon }) => {
  void (async () => {
    const lines = dungeon.questlines ?? [];
    // The quest that opened a strand ends with it — done, or failed if the strand was lost — and its own questline's
    // checker reads how it went (quests/progress.ts onDungeonEnded).
    const quests = await readQuests(cid, VISIBLE_QUEST_STATUSES);
    for (const t of lines.filter(x => x.parentQuestId)) {
      const q = quests.find(x => x.id === t.parentQuestId && x.status === 'open');
      if (q) await onDungeonEnded(cid, q, dungeon);
    }
    await emitQuests(cid);
    const meta = await getWorldMeta(cid);
    if (meta?.type !== 'dungeon-crawl') return;
    const ending = {
      dungeonName: dungeon.name,
      ...(dungeon.theme ? { theme: dungeon.theme } : {}),
      questlines: lines.map(t => ({ name: t.name, outcome: t.outcome ?? '' })),
    };
    io.to(campaignRoom(cid)).emit('game:complete', ending);
    endSession(cid);
    const config = await getConfig();
    const provider = getFeatureProviderOr(config, 'dungeonEpilogue', getFeatureProvider(config, 'dmChatResponse'));
    const prompt = buildDungeonEpiloguePrompt({ dungeonName: dungeon.name, synopsis: meta.scenarioSynopsis ?? '', threads: lines, facts: dungeon.facts ?? [], changes: dungeon.story?.changes ?? [] });
    let epilogue = '';
    try {
      epilogue = await withUsageTags({ campaign: cid, kind: 'epilogue' }, () => provider.stream(prompt, (token, reasoning) => { if (!reasoning) io.to(campaignRoom(cid)).emit('game:epilogue', { token }); }));
    } catch (err) {
      logError('session:epilogue', err);
    }
    io.to(campaignRoom(cid)).emit('game:epilogue', { done: true });
    // Kept for the Hall of Fame — the closing screen was the only place it ever lived.
    await writeEnding(cid, { ...ending, epilogue, endedAt: new Date().toISOString() });
  })().catch(err => logError('session:questlines_closed', err));
});

// The Director on its own: something the engine recorded outside a player's turn — a trap sprung, the anchor
// smashed by a DM tag, the boss fallen, a beat completed — may change the dungeon. Debounced per dungeon so a burst
// of facts is one run; never mid-fight (fight_over brings it back). What it changed is narrated as its own reply.
/** Who the group is talking with, if anyone — the Director's conversation toolkit. */
async function talkingWith(cid: string, tracks: GroupColor[] | null): Promise<string | undefined> {
  const manifest = await readManifest(cid);
  return manifest ? (await sceneFor(cid, manifest, tracks)).conversation?.npc : undefined;
}

const WAKES = new Set(['trap_sprung', 'npc_left', 'item_gone', 'room_changed', 'player_dead', 'creature_stance']);
const directorTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** World lines already carried out (fired story triggers) waiting to be narrated with the Director's own, by dungeon. */
const queuedWorld = new Map<string, string[]>();
function wakeDirector(cid: string, dungeonId: string, lines: string[] = []): void {
  const key = `${cid}:${dungeonId}`;
  if (lines.length) queuedWorld.set(key, [...queuedWorld.get(key) ?? [], ...lines]);
  clearTimeout(directorTimers.get(key));
  directorTimers.set(key, setTimeout(() => {
    directorTimers.delete(key);
    void reacting.run('world', async () => {
      const dungeon = dungeonsIn(cid).find(d => d.id === dungeonId);
      const players = occupantsOf(cid, dungeonId);
      if (!activeSessions.has(cid) || !dungeon || !players.length || players.some(p => fightOf(cid, p))) return;
      // A recruiting roll still to come decides whether they come. Castle Black test 4: the adaptation and a world turn
      // had the miller's daughter take Dana's hand while the Persuasion button waited, then the roll refused her. The
      // roll's own turn (or the speaker's next line, which drops the button) wakes us again — nothing queued is lost.
      if (awaitingRecruitRoll(cid, players)) return;
      const config = await getConfig();
      const provider = getFeatureProviderOr(config, 'dungeonDirector', getFeatureProvider(config, 'dmChatResponse'));
      const tracks = await audienceTracks(cid, players);
      // Queued lines are taken only once the narration can go out — mid-fight they wait for fight_over's wake.
      const queued = queuedWorld.get(key) ?? [];
      queuedWorld.delete(key);
      // The story moved (a thread answered, a story asset or force touched): the adaptation pass bends the dungeon
      // first — never while a turn is mid-flight, whose facts don't carry their specifics yet (that turn's end wakes us).
      const story = pendingAdapt.get(key);
      const adapted = story && !turnsInFlight.has(key)
        ? (pendingAdapt.delete(key), (await adaptDungeon(cid, dungeon, story.causes.join('; '), story.facts,
            getFeatureProviderOr(config, 'dungeonAdaptation', getFeatureProviderOr(config, 'dungeonDirector', getFeatureProvider(config, 'dmChatResponse'))))).lines)
        : [];
      // The adaptation thinks for a minute or more: the session may have ended, or a fight begun, since the check above.
      // Castle Black test 3 narrated a world change mid-fight and another after End Session.
      if (!activeSessions.has(cid)) return;
      const world = [...queued, ...adapted, ...(players.some(p => fightOf(cid, p)) ? [] : await directDungeon(cid, dungeon, players, await readChatContext(cid, players), provider, false, await talkingWith(cid, tracks)))];
      if (!world.length || !activeSessions.has(cid)) return;
      // Mid-fight it waits for fight_over's wake, like queued lines do.
      if (players.some(p => fightOf(cid, p))) { queuedWorld.set(key, [...world, ...queuedWorld.get(key) ?? []]); return; }
      dispatchToTracks(cid, players, tracks, await toTracks(cid, tracks), undefined, world);
    }).catch(err => logError('session:wakeDirector', err));
  }, 1500));
}

/** What moved a dungeon's story since its last adaptation, by `${cid}:${dungeonId}`. */
const pendingAdapt = new Map<string, { causes: string[]; facts: RecordedFact[] }>();
/** Dungeons with a DM turn running now — an adaptation waits for it to end (and for its facts' accounts). */
const turnsInFlight = new Set<string>();
function queueAdaptation(cid: string, dungeonId: string, cause: string, fact?: RecordedFact): void {
  const key = `${cid}:${dungeonId}`;
  const p = pendingAdapt.get(key) ?? { causes: [], facts: [] };
  if (!p.causes.includes(cause)) p.causes.push(cause);
  if (fact) p.facts.push(fact);
  pendingAdapt.set(key, p);
}

// What the dungeon records while it moves on its own (events.ts reacting 'world') is its own move, never a reason to move
// again: Castle Black test 4 looped Director HAPPENED → adaptation → Director → … every two minutes with the player
// standing still. A player's turn ('turn') may queue an adaptation, but its own facts — the narrator's ROOM_DETAIL, its
// Director's DETAIL — never wake the Director again: that turn's reply already told them, and test 4's second run,
// a minute later, told the open coffin again.
dungeonEvents.on('story_fact', ({ cid, dungeon, fact, goals, beats, blocked }) => {
  if (draftIsStale(dungeon)) void draftClimax(cid, dungeon);
  const by = reacting.getStore();
  if (by === 'world') return;
  if (goals.length || isPivotal(dungeon.story, fact)) queueAdaptation(cid, dungeon.id, goals.length ? `goal ${goals.map(m => `${m.questlineId}/${m.goalId}`).join(', ')}` : fact.kind, fact);
  if (by === 'turn' && !goals.length && !beats.length && !blocked.length) return;
  if (goals.length || beats.length || blocked.length || WAKES.has(fact.kind) || (fact.kind === 'creature_dead' && fact.boss) || pendingAdapt.has(`${cid}:${dungeon.id}`)) wakeDirector(cid, dungeon.id);
});
dungeonEvents.on('questline_closed', ({ cid, dungeon, questline }) => {
  // The strand the party came for closed inside the climax: it is over, whatever its own end was.
  if (questline.revealed && phaseOf(dungeon) === 'climax') advancePhase(cid, dungeon, 'reward');
  // Walking out closes every strand at once — the story is over, nothing left to bend.
  if (questline.outcome === ABANDONED) return;
  queueAdaptation(cid, dungeon.id, `strand "${questline.ask ?? questline.name}" ${questline.status}: ${questline.outcome}`);
  wakeDirector(cid, dungeon.id);
});
// Authored story triggers (DungeonStory.triggers) whose moment came: the engine runs their commands now — the
// Count rises the instant his anchor breaks — and the narrator tells it with whatever the Director adds.
dungeonEvents.on('story_triggers', ({ cid, dungeon, triggers }) => {
  void (async () => {
    const config = await getConfig();
    const provider = getFeatureProviderOr(config, 'dungeonDirector', getFeatureProvider(config, 'dmChatResponse'));
    // Authored content, told like a turn's — whatever moved it.
    const commands = triggers.flatMap(t => t.then);
    // They start their cooldowns, so the Director can't undo them at once (dungeon/pacing.ts noteStoryUsed).
    noteStoryUsed(dungeon, commands, await getWorldTimeSecs(cid));
    const lines = await reacting.run('turn', () => runDirectorCommands(cid, dungeon, commands, provider));
    // A setback is a challenge, never a wall: told as one, so whatever the players try that fits the fiction can get them through.
    for (const t of triggers) if (t.setback) lines.push(`A setback: ${t.note}. It has no set answer — any way through that fits the fiction can work ("yes, and" / "no, but"); never a dead end.`);
    wakeDirector(cid, dungeon.id, lines);
  })().catch(err => logError('session:story_triggers', err));
});
// The dungeon's phases (dungeon/phase.ts): the climax is drafted again as the story moves; when it begins, its lead-up is
// told at once while the climax is written (dungeon/climax.ts), and told again when it opens. The resolution wakes the
// Director to settle the threads.
dungeonEvents.on('phase_changed', ({ cid, dungeon, to }) => {
  if (to === 'climax') { const leadUp = beginClimax(cid, dungeon); if (leadUp) wakeDirector(cid, dungeon.id, [leadUp]); return; }
  if (to === 'reward') { wakeDirector(cid, dungeon.id); return; }
  void draftClimax(cid, dungeon);
});
dungeonEvents.on('climax_ready', ({ cid, dungeon, lines }) => { if (lines.length) wakeDirector(cid, dungeon.id, lines); });
// One who talks first saw a PC walk into its room: the conversation opens on it — the same as the narrator's
// [[CONVERSATION:ENTER]], first impressions and all — and the narrator gives its opening words as the world's reaction.
// From there it's an ordinary conversation: the players answer, and the Director turns it when the talk gives cause.
dungeonEvents.on('talker_hails', ({ cid, dungeon, entity, by }) => {
  void (async () => {
    if (!activeSessions.has(cid) || fightOf(cid, by)) return;
    // Only the group of the one who walked in: a split party member elsewhere in the dungeon doesn't hear it.
    const tracks = await audienceTracks(cid, [by]);
    const groups = await getPartyGroups(cid);
    const players = occupantsOf(cid, dungeon.id).filter(name => !tracks || tracks.includes(trackOf(groups, name)));
    // Already talking with someone: not now — the next step in its sight tries again.
    if (await talkingWith(cid, tracks)) { delete entity.hailedBy; return; }
    await applyEffects(cid, [{ type: 'conversation_enter', npcName: entity.name }], players);
    // The room is told first, and the narrator sees it in the history — the hail never contradicts it.
    await roomTold(cid, by);
    dispatchToTracks(cid, players, tracks, await toTracks(cid, tracks), undefined, [hailWorldLine(entity.name, by)]);
  })().catch(err => logError('session:talker_hails', err));
});
// A PC walked out of a talk with one who can turn: the talk is over either way (the fight, if the meter was too high,
// was started by the step itself — runtime.ts).
dungeonEvents.on('talk_left', ({ cid, by }) => {
  void applyEffects(cid, [{ type: 'conversation_leave' }], [by]).catch(err => logError('session:talk_left', err));
});
dungeonEvents.on('fight_over', ({ cid, players }) => {
  for (const id of new Set(players.map(p => dungeonOf(cid, p)?.id).filter((id): id is string => !!id))) wakeDirector(cid, id);
});

// The starting town's gates opened (worldGen.ts pass 1.5) after the party tried to leave. The DM
// tells them once they're in open-world play: now if nobody is fighting or in a dungeon, otherwise
// on the first open-world narration after (dispatchToTracks). Never announced if nobody tried.
worldGenEvents.on('gatesOpen', cid => { void announceGatesOpen(cid).catch(err => logError('session:gatesOpen', err)); });

/** Announces the open gates now, if a session is running and nobody is in a fight or a dungeon. */
export async function announceGatesOpen(cid: string): Promise<void> {
  if (!activeSessions.has(cid) || [...connected].some(name => fightOf(cid, name) || dungeonOf(cid, name))) return;
  if (await noteGatesOpen(cid)) dispatchDMResponse(cid, 'all');
}

/** Puts the open gates in the chat log for the DM to narrate — once: true only for the caller that
 * claimed it. */
async function noteGatesOpen(cid: string): Promise<boolean> {
  let owed = false;
  await updateWorldMeta(cid, meta => { if (meta.seal?.open) { delete meta.seal; owed = true; } });
  if (owed) await appendChatLog(cid, { text: '[The town\'s gates are open again — the party is free to leave. Let them hear of it in the story.]', senderName: 'System', timestamp: Date.now() });
  return owed;
}

async function buildEntitySummaries(campaignId: string): Promise<string> {
  const lines: string[] = [];

  // World bible — generated campaigns; absent for modules, that's fine
  try {
    const worldMd = await getTextStore().get(path.join(CAMPAIGNS_DIR, campaignId, 'world.md'));
    if (worldMd !== null) lines.push(`### world.md\n${worldMd.slice(0, 1000)}`);
    const factions = await factionsDigest(campaignId);
    if (factions) lines.push(`### factions\n${factions.slice(0, 1000)}`);
  } catch (err) { logError('index:buildEntitySummaries', err); }

  // Characters — always load (the active party)
  const charSlugs = await listEntitySlugs(campaignId, 'character');
  for (const slug of charSlugs) {
    const content = await readEntity(campaignId, 'character', slug);
    if (content) lines.push(`### character/${slug}\n${content.slice(0, 500)}`);
  }

  const manifest = await readManifest(campaignId);
  if (!manifest) return lines.join('\n\n') || '(no entity notes yet)';

  // Current location — full content (scene text + DM notes)
  if (manifest.currentLocation) {
    const content = await readEntity(campaignId, 'location', manifest.currentLocation);
    if (content) lines.push(`### location/${manifest.currentLocation} [CURRENT]\n${content}`);
  }

  // NPCs and factions in current scene
  for (const slug of manifest.npcs) {
    const content = await readEntity(campaignId, 'npc', slug);
    if (content) lines.push(`### npc/${slug}\n${content.slice(0, 800)}`);
  }
  for (const slug of manifest.factions) {
    const content = await readEntity(campaignId, 'faction', slug);
    if (content) lines.push(`### faction/${slug}\n${content.slice(0, 600)}`);
  }

  // Adjacent zones — names only so DM can narrate transitions
  if (manifest.connectedZones.length) {
    lines.push(`### Connected zones\n${manifest.connectedZones.join(', ')}`);
  }

  return lines.join('\n\n') || '(no entity notes yet)';
}

/** A generated world whose party still stands at the starting town itself (worldGen.ts's pass 1): what
 * session one's arrival is written from. Null for anything else (crawls, modules, a world generated
 * before arrivals, where the party already stands in the starting scene) — they keep the plain opening. */
async function arrivalOpening(campaignId: string, seal: string | undefined): Promise<ArrivalOpening | null> {
  const [raw, manifest, characters] = await Promise.all([readCampaignFile(campaignId, 'worldgen.json'), readManifest(campaignId), listCharacters(campaignId)]);
  if (!raw) return null;
  const st = loadState(raw);
  if (!manifest || manifest.currentLocation !== st.startSlug) return null;
  const town = st.regions.flatMap(r => r.settlements).find(s => s.slug === st.startSlug);
  if (!town) return null;
  // Only the scene's own note: the place's whole entity holds its hidden part, which the opening leaked (20b, 2026-11-26).
  // No scene window (stocking left it out twice): nothing is under way to hint at.
  const sceneNotes = st.pass1.startLocation && st.pass1.scene ? st.pass1.scene.happens : null;
  const sceneName = st.pass1.startLocation ? (await readEntity(campaignId, 'location', st.pass1.startLocation))?.match(/^#\s+(.+)$/m)?.[1]?.trim() : undefined;
  const people = await townPeople(campaignId);
  return {
    town: town.name,
    ...(town.brief.draw ? { draw: town.brief.draw } : {}),
    heroes: characters.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(c => ({ name: c.name, ...(c.backstory ? { backstory: c.backstory } : {}) })),
    ...(sceneNotes && sceneName ? { scene: { name: sceneName, notes: sceneNotes } } : {}),
    ...(seal ? { seal } : {}),
    people,
  };
}

export async function isFirstSession(campaignId: string): Promise<boolean> {
  const sessionsDir = path.join(CAMPAIGNS_DIR, campaignId, 'sessions');
  return (await getTextStore().list(sessionsDir)).length === 0;
}

export async function runRecap(campaignId: string): Promise<{ text: string; isFirstSession: boolean }> {
  const sessionsDir = path.join(CAMPAIGNS_DIR, campaignId, 'sessions');
  const firstSession = await isFirstSession(campaignId);

  let lastSessionText: string | null = null;
  if (!firstSession) {
    const files = (await getTextStore().list(sessionsDir)).sort();
    const last = files[files.length - 1];
    if (last) {
      try {
        const raw = await getTextStore().get(path.join(sessionsDir, last));
        const msgs = raw === null ? [] : (JSON.parse(raw) as Array<{ senderName: string; text: string }>);
        lastSessionText = msgs.map(m => `[${m.senderName}]: ${m.text}`).join('\n');
      } catch (err) { logError('index:runRecap', err); }
    }
  }

  const meta = await getWorldMeta(campaignId);
  const config = await getConfig();
  const provider = getFeatureProvider(config, 'sessionRecap');

  // Dungeon-crawl worlds are closed-world (see getDungeonNarrationResponse) — the open-world recap
  // pulls in world.md/faction/NPC notes and improvises freely, which is exactly what invented
  // the hallucinated rope-ladder/gills prose. Route through the dungeon's own seeded goals/quests
  // and floor plan instead, same as every other narration path into a dungeon.
  if (meta?.type === 'dungeon-crawl') {
    // Skip arenas: they live in the same dungeons/ store, and a transient combat map is never what
    // a dungeon-crawl recap is about.
    const dungeon = dungeonsIn(campaignId).find(d => !d.arena) ?? (await loadDungeons(campaignId)).find(d => !d.arena);
    const dungeonQuests = dungeon ? (await readQuests(campaignId, VISIBLE_QUEST_STATUSES)).filter(q => q.sourceDungeonId === dungeon.id) : [];
    const groundTruth = dungeon ? describeDungeonGroundTruth(dungeon, {}) : '(no dungeon generated yet)';
    const text = await provider.complete(buildDungeonRecapPrompt({
      dungeonName: dungeon?.name ?? meta.name ?? 'the dungeon',
      dungeonQuests,
      groundTruth,
      lastSessionText,
      isFirstSession: firstSession,
    }));
    return { text, isFirstSession: firstSession };
  }

  const entitySummaries = await buildEntitySummaries(campaignId);
  const opening = firstSession ? await arrivalOpening(campaignId, meta?.seal && !meta.seal.open ? meta.seal.reason : undefined) : null;
  const text = await provider.complete(opening
    ? buildArrivalOpeningPrompt(meta?.name ?? 'Unknown World', entitySummaries, opening)
    : buildRecapPrompt(lastSessionText, entitySummaries, meta?.name ?? 'Unknown World', firstSession));
  // The opening names no one the party hasn't met, whatever the model wrote.
  return { text: opening ? withoutNames(text, opening.people ?? []) : text, isFirstSession: firstSession };
}

function normalizeSentence(s: string): string {
  return stripDmTags(s).toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let intersection = 0;
  for (const word of a) if (b.has(word)) intersection++;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

// Backstop for the "never restate a dressing/scene detail" prompt instruction — that's an
// instruction, not a guarantee. Strips a sentence from the new response if it's a close word-set
// match (Jaccard > 0.6) for a sentence the DM already said in its last few turns. Falls back to
// the untouched response if stripping would empty it out — an occasional repeat beats a blank turn.
export function stripRepeatedSentences(newText: string, recentDmText: string): string {
  const recentSets = recentDmText
    .split(/(?<=[.!?])\s+/)
    .map(s => normalizeSentence(s))
    .filter(s => s.split(/\s+/).length >= 4)
    .map(s => new Set(s.split(/\s+/)));
  if (!recentSets.length) return newText;

  const sentences = newText.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter(sentence => {
    const norm = normalizeSentence(sentence);
    const words = norm.split(/\s+/).filter(Boolean);
    if (words.length < 4) return true; // too short to judge meaningfully — keep
    const wordSet = new Set(words);
    return !recentSets.some(rs => jaccard(wordSet, rs) > 0.6);
  });

  const result = kept.join(' ').replace(/\s{2,}/g, ' ').trim();
  // Only a tag left ("[[CLOCK:30]]") is still a blank bubble once the client strips it.
  return stripDmTags(result).trim().length ? result : newText;
}

// A dungeon narrator reply is one short paragraph. Anything after its first line break has only
// ever been the floor plan pasted back (room descriptions, dressing lines) — drop it, keeping any
// tags it carried so their effects still show as applied in the stored text.
export function dropPastedBlock(text: string): string {
  const [first, ...rest] = text.trim().split(/\n+/);
  if (!rest.length) return text;
  const tags = rest.join(' ').match(/\[\[[^\]]+\]\]/g) ?? [];
  return [first!.trim(), ...tags].join(' ');
}

const CHECK_ASK_RE = /\b(check|roll)\b/i;

// A player who names a skill and asks to check/roll it should always get a [[REQUEST_CHECK]]
// button — but that's a prompt instruction, not a guarantee, and it's been observed skipped
// (a player asked to "insight check" someone and got narrated tells with no roll offered).
// Backstop: if the DM's own tags produced no check/save request for a player this turn, and
// their message names a skill alongside check/roll wording, synthesize the request directly.
// A turn can batch several players' lines (dispatchDMResponse's window), so every player line
// since the DM last spoke is considered, not just the final one. No second LLM pass needed — a
// CheckRequest is just {player, skill, type}, nothing an LLM would need to invent.
export function detectMissedSkillCheck(recentLog: ChatPayload[], existing: CheckRequest[]): CheckRequest[] {
  const isDm = (m: ChatPayload) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');
  const sinceDm = recentLog.slice(recentLog.findLastIndex(isDm) + 1)
    .filter(m => m.senderName !== 'System' && m.senderName !== 'Combat');

  const found: CheckRequest[] = [];
  for (const m of sinceDm) {
    if (!CHECK_ASK_RE.test(m.text)) continue;
    const lower = m.text.toLowerCase();
    const skill = Object.keys(SKILL_ABILITY).find(s => new RegExp(`\\b${s.toLowerCase().replace(/ /g, '\\s+')}\\b`, 'i').test(lower));
    if (!skill || [...existing, ...found].some(c => c.player === m.senderName && c.skill === skill)) continue;
    found.push({ player: m.senderName, skill, type: 'check' });
  }
  return found;
}

// The dungeon prompt says a Lockpick attempt on a floor-plan door is [[ITEM_USED]], never a
// REQUEST_CHECK — but the model sometimes asks for Sleight of Hand anyway, and a plain check result
// can't open a map door (Wrenmarch cellar: rolled 16 vs DC 16, narrated open, door stayed locked).
// Any such check from a player with a Lockpick next to a locked door becomes the real lockpick path.
const LOCKPICK_SKILL_RE = /sleight of hand|thieves|dexterity/i;
export function lockpickChecksToItemUse(
  checkRequests: CheckRequest[],
  narration: string,
  canPick: (player: string) => boolean,
): { checkRequests: CheckRequest[]; lockpickers: string[] } {
  if (!/\block|\bpick/i.test(narration)) return { checkRequests, lockpickers: [] };
  const lockpickers: string[] = [];
  const kept = checkRequests.filter(c => {
    if (c.type !== 'check' || !LOCKPICK_SKILL_RE.test(c.skill) || !canPick(c.player)) return true;
    lockpickers.push(c.player);
    return false;
  });
  return { checkRequests: kept, lockpickers };
}

/** `audience` — who the DM is answering (see ChatAudience): while the party is split, only their
 * track(s) see the reply, and the DM only sees the chat those tracks saw. */
export function dispatchDMResponse(cid: string, audience: ChatAudience, combatEndedNear?: { gx: number; gy: number }[]): void {
  if (!activeSessions.has(cid)) return;
  // A co-GM game with Narration off: the GM answers the table, so no DM turn opens (and nobody sees it "thinking").
  if (!aiOnFor(cid, 'dmChatResponse')) return;
  void audienceTracks(cid, audience).then(async tracks => {
    const to = await toTracks(cid, tracks);
    // A combat-victory aftermath is its own turn — nothing to wait for.
    if (combatEndedNear) return dispatchToTracks(cid, audience, tracks, to, combatEndedNear);

    // Players on the same track posting within the window get one reply covering all of them
    // (buildChatMessages merges their consecutive lines into one turn). Sliding window, capped at
    // 3× so a busy table can't hold the DM back indefinitely.
    to.emit('dm:thinking', true);
    const windowMs = Math.max(0, Number((await getConfig()).dmBatchWindowSeconds) || 0) * 1000;
    const key = dmQueueKey(cid, tracks);
    // The turn joins the queue when its batch opens, not when it fires: a line posted while the last turn ran used to
    // sit in the window uncounted, so that turn flushed alone and this one replied again (briar-courts 2026-11-26: two
    // replies, no pips).
    const held = dmBatch.has(key) ? undefined : beginTurn(key, true);
    if (held) to.emit('dm:turns', turnsView(key));
    batchWindow(dmBatch, key, windowMs, windowMs * 3, audience, mergeAudience, merged => {
      if (!activeSessions.has(cid)) { endTurn(key, held!); to.emit('dm:thinking', false); return; }
      void toTracks(cid, tracks).then(liveTo => dispatchToTracks(cid, merged, tracks, liveTo, undefined, undefined, held));
    });
  }).catch(err => logError('session:dispatchDMResponse', err));
}

/** The DM-only line a Continue beat answers (bracketed: never shown — partyGroups.ts history filter). */
const BEAT_LINE = '[Nobody at the table speaks — the scene plays on.]';
/** How a Continue beat is told: appended last (prompt cache order), the same for any scene. */
const BEAT_NOTE = 'Nobody at the table spoke: the players are letting the scene play on. Carry it one beat further through the people and world around them — what follows from the last exchange. Never write what any player character says, does, decides or feels, and ask for no roll. Stop where the moment turns to the party.';

/** The Adventure Log's Continue: one beat of the scene with no player line. Nothing while this group's DM is already
 * busy or a line is waiting in the batch window — what a player types always comes first. */
export function continueScene(cid: string, audience: ChatAudience): void {
  if (!activeSessions.has(cid)) return;
  if (!aiOnFor(cid, 'dmChatResponse')) return;
  void audienceTracks(cid, audience).then(async tracks => {
    const key = dmQueueKey(cid, tracks);
    if (dmBatch.has(key) || turnsView(key).turns.some(done => !done)) return;
    dispatchToTracks(cid, audience, tracks, await toTracks(cid, tracks), undefined, undefined, undefined, true);
  }).catch(err => logError('session:continueScene', err));
}

function dmQueueKey(cid: string, tracks: GroupColor[] | null): string {
  return tracks ? `${cid}:${[...tracks].sort().join(',')}` : cid;
}

function mergeAudience(a: ChatAudience, b: ChatAudience): ChatAudience {
  return a === 'all' || b === 'all' ? 'all' : [...new Set([...a, ...b])];
}

/** Each queue's last reply: when it was posted, the newest line in the chat its narration read, and when its own
 * effects started posting. */
type LastReply = { postedAt: number; readUpTo: number; effectsAt: number };
const lastReply = new Map<string, LastReply>();

/** Nothing since the last reply, and every line before it was in the chat its narration read — or was the reply's own
 * effect line ("Rei Sato gains 12 gold."). Counting that one as unread re-ran the turn, tags and all: the gold twice
 * (get-famous-or-die-trying 2026-10-26). */
export function alreadyAnswered(log: ChatPayload[], prev?: LastReply): boolean {
  const own = (m: ChatPayload) => !!prev && m.senderName === 'System' && m.timestamp >= prev.effectsAt && m.timestamp <= prev.postedAt;
  const newestLine = Math.max(0, ...log.filter(m => !isDmSender(m.senderName) && !own(m)).map(m => m.timestamp));
  return !!prev && log.at(-1)?.timestamp === prev.postedAt && newestLine <= prev.readUpTo;
}

/** The tags a world turn may carry — what the world does; never a player's pickup, purchase, spell or journey. */
const WORLD_TURN_EFFECTS = new Set<TagEffect['type']>(['npc_rel', 'npc_state', 'npc_met', 'scene_state', 'room_detail', 'rumor', 'conversation_enter', 'conversation_leave', 'combat_init']);

/** `beat` — the Adventure Log's Continue (continueScene): nobody spoke, the scene plays on through the people around the
 * party. Run like a world turn — no player line, no action, no Director — told under BEAT_NOTE. */
function dispatchToTracks(cid: string, audience: ChatAudience, tracks: GroupColor[] | null, to: Audience, combatEndedNear?: { gx: number; gy: number }[], world?: string[], begun?: Turn, beat = false): void {
  to.emit('dm:thinking', true);
  const key = dmQueueKey(cid, tracks);
  const quiet = !!world || beat;
  // Its reply is held until every turn queued with it is done, then goes out with theirs (dmHold.ts).
  const held = begun ?? beginTurn(key, !combatEndedNear && !quiet);
  to.emit('dm:turns', turnsView(key));
  queueDMResponse(key, () => heldTurn.run(key, async () => {
    let turnKey = '';
    try {
      // Ended while this waited in the queue: nothing more is told (Castle Black test 3 narrated after End Session).
      if (!activeSessions.has(cid)) return;
      // A turn the last reply already answered: two players a few seconds apart (outside the batch window) got
      // one reply covering both, then the second turn's reply repeated it, tags and all — the Castle Black cellar
      // key and wine went into inventory twice. Nothing since that reply, and every line before it read → skip.
      // A Director reaction (world) is its own turn — there's no player line to have answered.
      if (!combatEndedNear && !quiet && alreadyAnswered(await readChatContext(cid, audience), lastReply.get(key))) return;
      // The narrator answers the chat it reads — a DM-only line (bracketed, never broadcast) gives it a turn to answer.
      // Posted here, in the queue, so it lands after any player turn queued ahead of it, not before that turn's reply.
      if (world) await appendChatLog(cid, { text: '[Something in the dungeon just changed — narrate it now.]', senderName: 'System', timestamp: Date.now(), ...await tagForSplit(cid, tracks) });
      else if (beat) await appendChatLog(cid, { text: BEAT_LINE, senderName: 'System', timestamp: Date.now(), ...await tagForSplit(cid, tracks) });
      // Only this audience's own group — a split group's narrator mustn't treat the others' tokens
      // as "the party", and it only ever describes the map its own group is standing on.
      const groups = await getPartyGroups(cid);
      const ourPlayers = [...connected].filter(name => !tracks || tracks.includes(trackOf(groups, name)));
      const dungeon = ourPlayers.map(name => dungeonOf(cid, name)).find(d => !!d);
      const playerPositions = Object.fromEntries(
        Object.entries(dungeon?.positions ?? {}).filter(([name]) => ourPlayers.includes(name))
      );
      // Anything inside a dungeon → the closed-world dungeon narrator, combat or not. Exploration
      // gets the full floor plan so spatial questions can be answered accurately; combat gets the
      // lighter discovered-only view, since between-turn narration has no spatial reasoning to do
      // and the mechanical combat log already carries the blow-by-blow. Only genuinely open-world
      // play still reaches the general narrator.
      // This audience's own fight, not "is anyone in the campaign fighting" — another group's battle elsewhere doesn't make this an in-combat narration.
      const audienceFights = audience === 'all' ? [] : [...new Set(audience.map(k => fightOf(cid, k)).filter(f => !!f))];
      const combatActive = audienceFights.length > 0;
      let groundTruth = dungeon
        ? (combatActive ? describeDungeonState(dungeon, playerPositions) : describeDungeonGroundTruth(dungeon, playerPositions))
        : undefined;
      // Victory dispatch only: anchor the aftermath to where the fight actually happened (the
      // defeated creatures' own positions), not just the player's token — a ranged/aggro fight
      // can end with the player still standing well outside the room the kill happened in.
      if (dungeon && combatEndedNear?.length) {
        groundTruth = `${groundTruth}\n${describeCombatLocation(dungeon, combatEndedNear)}`;
      }
      if (dungeon) console.log(`[dm] dispatch cid=${cid} combatActive=${combatActive} positions=${JSON.stringify(playerPositions)} combatEndedNear=${JSON.stringify(combatEndedNear ?? [])}`);
      if (!dungeon && !combatActive) await noteGatesOpen(cid);
      const config = await getConfig();
      // Two-pass DM: the speaker's physical action is decided and run first; the DM narrates what happened.
      // In a fight the combat UI owns actions, so the turn goes straight to the DM.
      // Every fact this turn records gets the turn's specifics afterwards (accountForTurn, below).
      const factsFrom = dungeon?.facts?.length ?? 0;
      turnKey = dungeon ? `${cid}:${dungeon.id}` : '';
      if (turnKey) turnsInFlight.add(turnKey);
      // A beat answers no player line: the last one was answered already.
      const said = beat ? undefined : playerTurn(await readChatContext(cid, audience));
      if (said && !world) dropRecruitRoll(cid, said.speaker);
      // A held cored wand weighs what its holder just did (wandJudge.ts) — out of a fight; in one, at the end of their turn.
      if (said && !world && !combatActive) void judgeWandTurn(cid, said.speaker, await readChatContext(cid, audience));
      // A line said to one who can turn on the party moves its hostility (dungeon/hostility.ts): its judge runs at the same
      // time as the action classifier, then applies — at 20 the ordinary aggro starts the fight and the narrator shows
      // them turning. (Bundled into the classifier it cost more and scored calming worse — experiments/talks-first/cost.ts.)
      const talking = dungeon && !combatActive && !world && said ? {
        dungeon, recent: (await readChatContext(cid, audience)).slice(-10).map(m => `${m.senderName}: ${stripDmTags(m.text)}`),
        provider: getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse')),
      } : null;
      const [verdict, scored] = await Promise.all([
        // Its facts are this turn's: the turn's own Director run, next, reacts to them.
        !combatActive && !quiet ? reacting.run('turn', () => twoPassAction(cid, audience, dungeon)) : null,
        talking ? scoreTalkLine(cid, talking.dungeon, tracks, said!.speaker, said!.said, talking.recent, talking.provider) : null,
      ]);
      const talkTurn = talking && scored ? await conversationTurn(cid, talking.dungeon, tracks, said!.speaker, said!.said, talking.recent, talking.provider, scored) : null;
      const twoPass = verdict && 'outcome' in verdict ? verdict : null;
      // The game answered out of character (a place nobody mentioned): that's the turn — no narration.
      if (twoPass?.outcome.ooc) {
        await postChat(cid, { text: twoPass.outcome.ooc, senderName: 'Virtual DM', timestamp: Date.now() }, audience);
        return;
      }
      const turn = twoPass ? { speaker: twoPass.speaker, results: twoPass.outcome.results, fallback: twoPass.outcome.fallback || `${twoPass.speaker} acts.` }
        : verdict && 'note' in verdict ? { speaker: verdict.speaker, note: verdict.note } : undefined;
      // The Director: how the dungeon reacts to this turn. A plain roll or a question changes nothing unless the
      // engine recorded something; anything the classifier left to the DM (talking to the captive, smashing the
      // coffin) may, so it runs anyway. A reaction it made on its own (world) is narrated as it stands. Not while a
      // recruiting roll waits — its facts stay unseen until the roll's turn.
      // The climax still being written: the turn waits for it, behind the loading screen (dungeon/climax.ts).
      if (dungeon && !world) await waitForClimax(cid, dungeon);
      const directed = world ?? (dungeon && !beat && !combatActive && !combatEndedNear && !awaitingRecruitRoll(cid, ourPlayers)
        ? await reacting.run('turn', async () => directDungeon(cid, dungeon, ourPlayers, await readChatContext(cid, audience), getFeatureProviderOr(config, 'dungeonDirector', getFeatureProvider(config, 'dmChatResponse')), !verdict || ('note' in verdict && !('question' in verdict)), await talkingWith(cid, tracks)))
        : []);
      if (talkTurn?.turned) directed.push(`${talkTurn.npc} has had enough of talk — they attack ${said!.speaker}`);
      const game = beat ? { speaker: 'the party', note: BEAT_NOTE } : directed.length ? { ...(turn ?? { speaker: 'the party' }), world: directed, fallback: turn?.fallback ?? 'Something in the dungeon changes.' } : turn;
      const readUpTo = (await readChatContext(cid, audience)).at(-1)?.timestamp ?? 0;
      const response = dungeon
        ? await getDungeonNarrationResponse(cid, dungeon, groundTruth!, combatActive, audience, game)
        : await getDMResponse(cid, audience, combatActive, false, game);
      if (!response || !activeSessions.has(cid)) return;

      if (response.includes('[COMBAT END]')) {
        // The game ends its own fights (claimVictory: dead, surrendered or fled); the DM's tag only
        // closes one with no enemy left standing — e.g. one whose enemies never generated.
        for (const fight of audienceFights.filter(f => !f.enemies.some(p => !p.isDead()))) {
          const fightAudience = toFight(fight);
          void endCombat(cid, fight);
          fightAudience.emit('combat:state', false);
        }
      }

      let rawResponse = response.replace(/\[COMBAT END\]/g, '').trim();
      const processResponse = async (text: string) => hasFeatureProvider(config, 'tagEffectProcessing')
        ? await processVdmResponse(text, getFeatureProvider(config, 'tagEffectProcessing'))
        : { effects: [] as TagEffect[], speakingAs: undefined, checkRequests: [] as CheckRequest[] };
      let processed = await processResponse(rawResponse);
      // A reply that takes the party out of the sealed starting town never reaches the table: nothing
      // of it is applied or shown, and the DM writes one that turns them back instead. If that one
      // tries too, applyMapEffects still drops the way out.
      if (!dungeon && await triesToLeaveSealedTown(cid, processed.effects, audience)) {
        console.warn(`[dm] cid=${cid} reply tried to leave the sealed starting town — asking again: "${stripDmTags(rawResponse).slice(0, 200)}"`);
        rawResponse = (await getDMResponse(cid, audience, combatActive, true, game)).replace(/\[COMBAT END\]/g, '').trim();
        if (!rawResponse) return;
        processed = await processResponse(rawResponse);
      }
      const { speakingAs } = processed;
      let { effects, checkRequests } = processed;
      // The narration's tags for the action the game already ran are ignored; the game's own roll buttons join the DM's.
      if (twoPass) {
        ({ effects, checkRequests } = dropRepeats(twoPass, effects, checkRequests));
        checkRequests = [...twoPass.outcome.checkRequests, ...checkRequests];
      }
      // A world turn narrates the dungeon's move, not a player's: the model re-telling the last player line (Castle
      // Black pantry: "I take the potion" answered twice, the potion added twice) must not run that action again.
      if (quiet) effects = effects.filter(e => WORLD_TURN_EFFECTS.has(e.type));
      // A beat is the people around the party: no hero rolls in it.
      if (beat) checkRequests = [];
      // A question never triggers the asker's roll (the classifier's "ask"), whatever the narration tagged.
      if (verdict && 'question' in verdict) checkRequests = checkRequests.filter(r => r.player.trim().toLowerCase() !== verdict.speaker.trim().toLowerCase());
      // Nor does asking about a job take it on (quests/effects.ts onlyAsks).
      if (said?.said && onlyAsks(said.said)) effects = effects.filter(e => e.type !== 'quest_add');
      // A roll still to come decides the outcome, not this reply: test 4's narration jammed the chapel portcullis for good
      // (ROOM_DETAIL) ahead of the Athletics roll, and every later reply and quest repeated it.
      if (checkRequests.length) effects = effects.filter(e => e.type !== 'room_detail' && e.type !== 'door_unlock');
      if (dungeon) {
        const chars = await listCharacters(cid);
        const canPick = (player: string) => lockedDoorNear(cid, player) &&
          !!chars.find(c => c.name === player)?.inventory?.some(i => i.name.toLowerCase() === 'lockpick' && (i.quantity ?? 1) > 0);
        const converted = lockpickChecksToItemUse(checkRequests, stripDmTags(rawResponse), canPick);
        checkRequests = converted.checkRequests;
        for (const player of converted.lockpickers) {
          if (effects.some(e => e.type === 'item_used' && e.characterName === player)) continue;
          console.warn(`[dm] cid=${cid} asked ${player} for a lockpicking check instead of ITEM_USED — rerouted to the Lockpick`);
          effects.push({ type: 'item_used', characterName: player, itemName: 'Lockpick' });
        }
        // A forcing check beside exactly one barred way is a roll at it — the game settles it and the map
        // (dungeon/obstacle.ts), whatever the narration then says. A search beside a locked door stays a search.
        const log = await readChatContext(cid, audience);
        // The classifier's own roll buttons were held or cleared already (actions.ts).
        for (const c of checkRequests.filter(x => !twoPass?.outcome.checkRequests.includes(x))) {
          const near = c.type === 'check' ? obstaclesNear(dungeon, c.player) : [];
          if (near.length === 1 && forcesWith(near[0]!, c.skill)) holdObstacleCheck(cid, dungeon, near[0]!, c.player, c.skill, log, getFeatureProviderOr(config, 'actionClassifier', getFeatureProvider(config, 'dmChatResponse')));
          else dropObstacleCheck(cid, c.player);
        }
      }

      const recentLog = await readChatContext(cid, audience);
      const recentDmText = recentLog.slice(-12).filter(m => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)')).map(m => m.text).join(' ');
      // Stored and sent with its tags intact (the client strips them for display) — cleanResponse is
      // only for the prose heuristics below.
      // Inside a dungeon the room texts count as already said: the narrator has every room's
      // description in its floor plan and has pasted them back, unentered rooms included (Wrenmarch [100]).
      // A pending detail hasn't been told yet — it's what a world turn is here to narrate (Castle Black: the Director's
      // "the stallion's ribs have split" was stripped as a repeat, leaving a blank reply).
      const roomText = dungeon ? dungeon.rooms.flatMap(r => { const pending = pendingOf(r); return [r.description ?? '', ...(r.dressing ?? []).filter(d => !pending.includes(d))]; }).join(' ') : '';
      const deduped = stripRepeatedSentences(rawResponse, `${recentDmText} ${roomText}`);
      const taggedResponse = dungeon ? dropPastedBlock(deduped) : deduped;
      const cleanResponse = stripDmTags(taggedResponse);

      // A placeholder they're talking with ("the shopkeeper") who this reply names becomes that person (npcNaming.ts).
      const named = dungeon || world ? undefined : await namePlaceholder(cid, tracks, speakingAs, effects);
      const voice = named && (!speakingAs || isPlaceholder(speakingAs)) ? named : speakingAs;
      const effectsAt = Date.now();
      await reacting.run(world ? 'world' : 'turn', () => applyEffects(cid, effects, audience));
      if (dungeon) {
        const told = stripDmTags(taggedResponse).replace(/\s+/g, ' ').slice(0, 320);
        await accountForTurn(cid, dungeon, factsFrom, said ? `${said.speaker}: "${said.said.slice(0, 200)}" — ${told}` : told);
        // The turn's facts now carry their specifics: an adaptation waiting on them can run.
        turnsInFlight.delete(turnKey);
        if (pendingAdapt.has(turnKey) || queuedWorld.has(turnKey)) wakeDirector(cid, dungeon.id);
      }

      // The prompt makes the PICKED_UP_* tag mandatory alongside pickup narration, but that's an
      // instruction, not a guarantee. When narration reads like a pickup and no tag fired, run a
      // second, narrow extraction pass on the flagged text and apply whatever it finds — a repair,
      // not just a log, so a skipped tag doesn't silently leave the item out of inventory.
      if (!twoPass && !beat && !effects.some(e => e.type === 'inventory_add') && /\b(you (take|pick up|pocket|grab)|picks? up (a|an|the|some)|stashes? (it|them|the) (in|into)|slips? (it|them) into (your|his|her|their) (pack|pocket|bag))\b/i.test(cleanResponse)) {
        console.warn(`[dm] cid=${cid} narration reads like an item pickup but no PICKED_UP_* tag was emitted — attempting repair: "${cleanResponse.slice(0, 200)}"`);
        if (hasFeatureProvider(config, 'tagEffectProcessing')) {
          void inFlight(cid, repairMissedPickup(cleanResponse, getFeatureProvider(config, 'tagEffectProcessing')).then(async repaired => {
            if (repaired) await applyEffects(cid, [repaired], audience);
          }));
        }
      }

      // A time fixed with no EVENT_ADD ("meet me at dusk"): one narrow pass for the event, so the world keeps the
      // appointment instead of forgetting it (tag-processor.ts repairMissedEvent).
      if (said?.said?.trim() && !effects.some(e => e.type === 'event_add') && FIXES_TIME.test(cleanResponse) && hasFeatureProvider(config, 'tagEffectProcessing')) {
        void inFlight(cid, repairMissedEvent(cleanResponse, said?.said ?? '', getFeatureProvider(config, 'tagEffectProcessing')).then(async event => {
          if (event) await applyEffects(cid, [event], audience);
        }));
      }

      // Narration that walked the party to a place of their town with no TRAVEL moves them there (townDirections.ts arrivedAt).
      if (!beat && !effects.some(e => e.type === 'travel' || e.type === 'leave' || e.type === 'dungeon_gen' || e.type === 'scene_build')) {
        const reached = await arrivedAt(cid, tracks, cleanResponse).catch(err => { logError('session:arrivedAt', err); return null; });
        if (reached) { logTagDebug(`travel backup — the narration brought the party to ${reached}`); await applyEffects(cid, [{ type: 'travel', locationName: reached }], audience); }
      }
      // A place of the world map the party hadn't heard of, named in the reply with no RUMOR, goes on their map (townDirections.ts heardOf).
      if (!effects.some(e => e.type === 'rumor')) {
        const heard = await heardOf(cid, cleanResponse).catch(err => { logError('session:heardOf', err); return null; });
        if (heard) { logTagDebug(`rumor backup — the reply named ${heard}`); await applyEffects(cid, [{ type: 'rumor', locationName: heard }], audience); }
      }

      // A price the giver named aloud with no QUEST_REWARD is the quest's agreed pay (quests/effects.ts rewardFromSpeech).
      const talker = voice ?? (await conversationOf(cid, [], tracks))?.npc;
      const priced = await rewardFromSpeech(cid, effects, [...recentLog.slice(-12), { speaker: talker, text: taggedResponse }], tracks).catch(err => { logError('session:rewardFromSpeech', err); return null; });
      if (priced) await applyEffects(cid, [priced], audience);
      // Asked for the pay for a finished job and the reply handed nothing in (quests/effects.ts handInFromAsk).
      const handedIn = await handInFromAsk(cid, said?.said ?? '', effects, tracks).catch(err => { logError('session:handInFromAsk', err); return null; });
      if (handedIn) await applyEffects(cid, [handedIn], audience);
      // An out-of-character answer about someone the player asked after, or where they stand, is written onto them (oocFacts.ts).
      if (said && !dungeon) {
        const here = await sceneFor(cid, await readManifest(cid) ?? emptyManifest(), tracks);
        const people = [...new Set([...here.npcs.map(s => s.split('-').map(w => (w[0] ?? '').toUpperCase() + w.slice(1)).join(' ')), ...(here.conversation ? [here.conversation.npc] : [])])];
        const settled = [...oocFacts(said.said, taggedResponse, people, effects), ...whereFacts(said.said, taggedResponse, people, effects)];
        if (settled.length) { logTagDebug(`ooc/where backup — ${settled.map(e => e.type === 'npc_build' || e.type === 'npc_state' ? `${e.type} ${e.npcName}` : '').join(', ')}`); await applyEffects(cid, settled, audience); }
      }

      const missedChecks = beat ? [] : detectMissedSkillCheck(recentLog, checkRequests);
      const finalCheckRequests = [...checkRequests, ...missedChecks];
      rememberCheckRequests(cid, finalCheckRequests); // their DCs wait for the rolls (rollDcs.ts)
      // Help lasts for the helped one's next check: answered without a roll, it's gone (help.ts).
      if (said && !finalCheckRequests.some(c => c.player === said.speaker)) clearHelp(cid, said.speaker);
      for (const missed of missedChecks) console.warn(`[dm] cid=${cid} ${missed.player} asked for a ${missed.skill} check but no REQUEST_CHECK tag was emitted — synthesizing one`);

      const senderName = voice ? `${voice} (Virtual DM)` : 'Virtual DM';
      const tags = await tagForSplit(cid, tracks);
      const postedAt = Date.now();
      const speaker = voice ?? (await conversationOf(cid, [], tracks))?.npc;
      // The DM speaking as someone nobody has met yet builds them first (firstMeeting.ts), so their first line is in their
      // own voice. Only a line spoken as the NPC gets it; plain narration stays the narrator's.
      if (voice && !isPlaceholder(voice)) await firstMeeting(cid, voice, tracks, audience, cleanResponse);
      const npcVoiceName = voice ? await npcVoice(cid, voice, config).catch(err => { logError('session:npcVoice', err); return undefined; }) : undefined;
      const spoken = npcVoiceName ? { npcVoice: npcVoiceName } : {};
      await appendChatLog(cid, { text: taggedResponse, senderName, timestamp: postedAt, ...(speaker ? { speaker } : {}), ...spoken, ...tags });
      lastReply.set(key, { postedAt, readUpTo, effectsAt });
      // Each listener hears the speaker as they understand them (speech.ts): their tongue named, or its words foreign.
      holdReply(key, { postedAt, text: taggedResponse, senderName, checkRequests: finalCheckRequests, send: (text, checkRequests) =>
        sendSpeech(cid, tracks, speaker, text, to, (listener, view) =>
          listener.emit('session:recap', { text: view.text, senderName, checkRequests, ...(view.language ? { language: view.language } : {}), ...spoken, ...tags })) });
    } catch (err) {
      logError('index:dmResponse', err);
      to.emit('chat:message', { text: `[DM error: ${(err as Error).message}]`, senderName: 'System', timestamp: Date.now() });
    } finally {
      // A turn that ended early or failed still releases any adaptation waiting on it.
      if (turnKey && turnsInFlight.delete(turnKey) && (pendingAdapt.has(turnKey) || queuedWorld.has(turnKey))) wakeDirector(cid, turnKey.slice(cid.length + 1));
      // Ended while held: nothing more is told (the same rule as a reply that finishes after End Session).
      const last = endTurn(key, held);
      if (last && !activeSessions.has(cid)) { clearHolds(cid); to.emit('dm:thinking', false); }
      else if (last) {
        const blendedAt = await flushHold(key, async texts => blendReplies(texts, blendProvider(await getConfig())), (at, text) => replaceChatEntries(cid, at, text))
          .catch(err => { logError('session:flushHold', err); return undefined; });
        const prev = lastReply.get(key);
        if (blendedAt && prev) lastReply.set(key, { ...prev, postedAt: blendedAt });
        to.emit('dm:thinking', false);
      }
      to.emit('dm:turns', turnsView(key));
    }
  }));
}

/** The blend's model: its own, else the tag processor's (cheap), else the narrator's. */
function blendProvider(config: Awaited<ReturnType<typeof getConfig>>) {
  return getFeatureProviderOr(config, 'dmBlend', getFeatureProvider(config, hasFeatureProvider(config, 'tagEffectProcessing') ? 'tagEffectProcessing' : 'dmChatResponse'));
}
