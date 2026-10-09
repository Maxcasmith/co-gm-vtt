import path from 'path';
import { SKILL_ABILITY, trackOf, stripDmTags, type ChatPayload, type CheckRequest, type GroupColor } from 'shared';
import { CAMPAIGNS_DIR, listEntitySlugs, readEntity, getWorldMeta, getConfig, saveDungeon, loadDungeons, readManifest, writeManifest, emptyManifest, readQuests, VISIBLE_QUEST_STATUSES, appendChatLog, appendNote, listCharacters, updateCharacter, updateWorldMeta } from './storage.ts';
import { getTextStore } from './storage/index.ts';
import { factionsDigest, worldGenEvents } from './worldGen.ts';
import { getFeatureProvider, hasFeatureProvider } from './providers/index.ts';
import { buildRecapPrompt, buildDungeonRecapPrompt } from './session-processor/prompts.ts';
import { processSession, getDMResponse, getDungeonNarrationResponse, isDmSender } from './session-processor/index.ts';
import { describeDungeonState, describeDungeonGroundTruth, describeCombatLocation } from './dungeon/index.ts';
import { processVdmResponse, repairMissedPickup, type TagEffect } from './tag-processor.ts';
import { logError } from './logger.ts';
import { io, campaignRoom, activeSessions, dungeonsIn, dungeonOf, connected, dmQueue, dmBatch, fightOf, toFight, type Audience } from './state.ts';
import { batchWindow } from './utils/batchWindow.ts';
import { endCombat } from './combat/runtime/lifecycle.ts';
import { applyEffects, triesToLeaveSealedTown } from './effects.ts';
import { dropRepeats, twoPassAction } from './actions.ts';
import { lockedDoorNear } from './dungeon/runtime.ts';
import { dungeonEvents } from './dungeon/events.ts';
import { audienceTracks, toTracks, tagForSplit, readChatContext, getPartyGroups, type ChatAudience } from './partyGroups.ts';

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
  void processSession(cid).then(async result => {
    const names = [...(result.updated ?? []), ...(result.created ?? []), ...(result.cascaded ?? [])];
    const text = result.skipped
      ? 'Session ended — no chat to process.'
      : `Session ended — notes updated: ${names.join(', ') || 'nothing new'}`;
    io.to(campaignRoom(cid)).emit('chat:message', { text, senderName: 'System', timestamp: Date.now() });
    const [quests, manifest] = await Promise.all([readQuests(cid, VISIBLE_QUEST_STATUSES), readManifest(cid)]);
    io.to(campaignRoom(cid)).emit('quest:update', { quests, act: manifest?.act ?? 1 });

    for (const noteText of result.notes ?? []) {
      try {
        const payload = { text: noteText, authorName: 'Virtual DM', timestamp: Date.now() };
        await appendNote(cid, payload);
        io.to(campaignRoom(cid)).emit('note:added', payload);
      } catch (err) { logError('session:endSession:note', err); }
    }
  });
}

// A dungeon crawl's last goal succeeded (questChain.ts's completeChain): the game is won. Everyone
// gets the Congrats screen with the chain they finished, and the session ends — same end-of-session
// processing as the menu's End Session.
dungeonEvents.on('game_complete', ({ cid, dungeon }) => {
  void readQuests(cid, ['resolved']).then(quests => {
    const chainIds = new Set(dungeon.questChain?.map(s => s.id));
    io.to(campaignRoom(cid)).emit('game:complete', {
      dungeonName: dungeon.name,
      ...(dungeon.theme ? { theme: dungeon.theme } : {}),
      quests: quests.filter(q => chainIds.has(q.id) && q.status === 'resolved'),
    });
    endSession(cid);
  }).catch(err => logError('session:game_complete', err));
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
  const text = await provider.complete(buildRecapPrompt(lastSessionText, entitySummaries, meta?.name ?? 'Unknown World', firstSession));
  return { text, isFirstSession: firstSession };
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
  return result.length ? result : newText;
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
  void audienceTracks(cid, audience).then(async tracks => {
    const to = await toTracks(cid, tracks);
    // A combat-victory aftermath is its own turn — nothing to wait for.
    if (combatEndedNear) return dispatchToTracks(cid, audience, tracks, to, combatEndedNear);

    // Players on the same track posting within the window get one reply covering all of them
    // (buildChatMessages merges their consecutive lines into one turn). Sliding window, capped at
    // 3× so a busy table can't hold the DM back indefinitely.
    to.emit('dm:thinking', true);
    const windowMs = Math.max(0, Number((await getConfig()).dmBatchWindowSeconds) || 0) * 1000;
    batchWindow(dmBatch, dmQueueKey(cid, tracks), windowMs, windowMs * 3, audience, mergeAudience, merged => {
      if (!activeSessions.has(cid)) { to.emit('dm:thinking', false); return; }
      void toTracks(cid, tracks).then(liveTo => dispatchToTracks(cid, merged, tracks, liveTo));
    });
  }).catch(err => logError('session:dispatchDMResponse', err));
}

function dmQueueKey(cid: string, tracks: GroupColor[] | null): string {
  return tracks ? `${cid}:${[...tracks].sort().join(',')}` : cid;
}

function mergeAudience(a: ChatAudience, b: ChatAudience): ChatAudience {
  return a === 'all' || b === 'all' ? 'all' : [...new Set([...a, ...b])];
}

/** Each queue's last reply: when it was posted, and the newest line in the chat its narration read. */
const lastReply = new Map<string, { postedAt: number; readUpTo: number }>();

/** Nothing since the last reply, and every line before it was in the chat its narration read. */
export function alreadyAnswered(log: ChatPayload[], prev?: { postedAt: number; readUpTo: number }): boolean {
  const newestLine = Math.max(0, ...log.filter(m => !isDmSender(m.senderName)).map(m => m.timestamp));
  return !!prev && log.at(-1)?.timestamp === prev.postedAt && newestLine <= prev.readUpTo;
}

function dispatchToTracks(cid: string, audience: ChatAudience, tracks: GroupColor[] | null, to: Audience, combatEndedNear?: { gx: number; gy: number }[]): void {
  to.emit('dm:thinking', true);
  const key = dmQueueKey(cid, tracks);
  queueDMResponse(key, async () => {
    try {
      // A turn the last reply already answered: two players a few seconds apart (outside the batch window) got
      // one reply covering both, then the second turn's reply repeated it, tags and all — the Castle Black cellar
      // key and wine went into inventory twice. Nothing since that reply, and every line before it read → skip.
      if (!combatEndedNear && alreadyAnswered(await readChatContext(cid, audience), lastReply.get(key))) return;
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
      const verdict = !combatActive ? await twoPassAction(cid, audience, dungeon) : null;
      const twoPass = verdict && 'outcome' in verdict ? verdict : null;
      const game = twoPass ? { speaker: twoPass.speaker, results: twoPass.outcome.results, fallback: twoPass.outcome.fallback || `${twoPass.speaker} acts.` }
        : verdict && 'note' in verdict ? { speaker: verdict.speaker, note: verdict.note } : undefined;
      const readUpTo = (await readChatContext(cid, audience)).at(-1)?.timestamp ?? 0;
      const response = dungeon
        ? await getDungeonNarrationResponse(cid, dungeon, groundTruth!, combatActive, audience, game)
        : await getDMResponse(cid, audience, combatActive, false, game);
      if (!response) return;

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
      // A question never triggers the asker's roll (the classifier's "ask"), whatever the narration tagged.
      if (verdict && 'question' in verdict) checkRequests = checkRequests.filter(r => r.player.trim().toLowerCase() !== verdict.speaker.trim().toLowerCase());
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
      }

      const recentLog = await readChatContext(cid, audience);
      const recentDmText = recentLog.slice(-12).filter(m => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)')).map(m => m.text).join(' ');
      // Stored and sent with its tags intact (the client strips them for display) — cleanResponse is
      // only for the prose heuristics below.
      // Inside a dungeon the room texts count as already said: the narrator has every room's
      // description in its floor plan and has pasted them back, unentered rooms included (Wrenmarch [100]).
      const roomText = dungeon ? dungeon.rooms.flatMap(r => [r.description ?? '', ...(r.dressing ?? [])]).join(' ') : '';
      const deduped = stripRepeatedSentences(rawResponse, `${recentDmText} ${roomText}`);
      const taggedResponse = dungeon ? dropPastedBlock(deduped) : deduped;
      const cleanResponse = stripDmTags(taggedResponse);

      await applyEffects(cid, effects, audience);

      // The prompt makes the PICKED_UP_* tag mandatory alongside pickup narration, but that's an
      // instruction, not a guarantee. When narration reads like a pickup and no tag fired, run a
      // second, narrow extraction pass on the flagged text and apply whatever it finds — a repair,
      // not just a log, so a skipped tag doesn't silently leave the item out of inventory.
      if (!twoPass && !effects.some(e => e.type === 'inventory_add') && /\b(you (take|pick up|pocket|grab)|picks? up (a|an|the|some)|stashes? (it|them|the) (in|into)|slips? (it|them) into (your|his|her|their) (pack|pocket|bag))\b/i.test(cleanResponse)) {
        console.warn(`[dm] cid=${cid} narration reads like an item pickup but no PICKED_UP_* tag was emitted — attempting repair: "${cleanResponse.slice(0, 200)}"`);
        if (hasFeatureProvider(config, 'tagEffectProcessing')) {
          void repairMissedPickup(cleanResponse, getFeatureProvider(config, 'tagEffectProcessing')).then(repaired => {
            if (repaired) void applyEffects(cid, [repaired], audience);
          });
        }
      }

      const missedChecks = detectMissedSkillCheck(recentLog, checkRequests);
      const finalCheckRequests = [...checkRequests, ...missedChecks];
      for (const missed of missedChecks) console.warn(`[dm] cid=${cid} ${missed.player} asked for a ${missed.skill} check but no REQUEST_CHECK tag was emitted — synthesizing one`);

      const senderName = speakingAs ? `${speakingAs} (Virtual DM)` : 'Virtual DM';
      const tags = await tagForSplit(cid, tracks);
      const postedAt = Date.now();
      await appendChatLog(cid, { text: taggedResponse, senderName, timestamp: postedAt, ...tags });
      lastReply.set(key, { postedAt, readUpTo });
      to.emit('session:recap', { text: taggedResponse, senderName, checkRequests: finalCheckRequests, ...tags });
    } catch (err) {
      logError('index:dmResponse', err);
      to.emit('chat:message', { text: `[DM error: ${(err as Error).message}]`, senderName: 'System', timestamp: Date.now() });
    } finally {
      to.emit('dm:thinking', false);
    }
  });
}
