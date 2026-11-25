import type { AppConfig, Character, Dungeon, EnemyStatBlock, GroupColor } from 'shared';
import { addCurrency, castableSlotLevels, daylightAt, heldWeaponBlocker, castingBlocker, removeCurrency, stampScroll, stampWeaponKind, trackOf, trackTown } from 'shared';
import { randomUUID } from 'crypto';
import { updateCharacter, listCharacters, readEntity, readQuestlines, writeEntityPart, appendEntityNotes, readManifest, writeManifest, emptyManifest, parseEntityLinks, clearDungeon, getConfig, saveDungeon, saveDungeonAscii, readQuests, upsertQuests, VISIBLE_QUEST_STATUSES, loadPartyAllies, savePartyAllies, readNemeses, writeNemeses, getWorldMeta, findVisitedDungeonByName, readCampaignFile, writeCampaignFile, readLocationArena, resolveLocationSlug, updateWorldMap, updateWorldMeta, readWorldMap } from './storage.ts';
import { getFeatureProvider, getFeatureProviderOr, hasFeatureProvider } from './providers/index.ts';
import { directDungeon } from './session-processor/director.ts';
import { generateDungeon, toClientDungeon, broadcastDungeon, roomAt } from './dungeon/index.ts';
import { nemesisPortraitUrl } from './dungeon/creaturePortraits.ts';
import { buildEncounters } from '@/dungeon/encounterBuild.ts';
import { generateDungeonQuests } from './session-processor/index.ts';
import { firstMeeting } from './session-processor/firstMeeting.ts';
import { applyNpcRel, ensureNpc, feelingsOf, itemNamed, npcGains, npcLoses, queueNpcDigest, seedRegard } from './session-processor/npcMemory.ts';
import { holdingTalker, startingHostility } from './dungeon/hostility.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from './domain/encounter.ts';
import { Creature } from './domain/creature.ts';
import type { TagEffect, AcquiredItem } from './tag-processor.ts';
import { logDebug, logError, logTagDebug } from './logger.ts';
import { buildSiteLorePrompt } from './prompts.ts';
import { factionsDigest } from './worldGen.ts';
import { siteLoreFile, stripFence } from './dungeon/lore.ts';
import {
  io, campaignRoom, dungeonById, dungeonOf, getStateEngine, registerDungeon, unregisterDungeon, occupantsOf, locationOf, playerSocketIds, campaignPlayers, connected, fightOf, fightsIn, registerFight, positionsOf, dungeonsIn,
  NEMESIS_COOLDOWN_SESSIONS, NEMESIS_CAP_PER_TARGET, NEMESIS_MAX_DEATHS, ALLY_XP_PER_LEVEL, markDungeonGenerating,
} from './state.ts';
import { rollInitiative, dexLine, toSlug, escalateCr } from './combat/dice.ts';
import { rollPlayerInitiatives, addToTurnOrder, syncFight } from './combat/runtime/lifecycle.ts';
import { sweepGameTimeExpiries } from './combat/runtime/environment.ts';
import { expireConcentration, isConcentratingOn } from './combat/runtime/concentration.ts';
import { expireSpellCreations, summonOf } from './combat/runtime/summons.ts';
import { expirePotions } from './combat/runtime/potions.ts';
import { grantWandCoreCastTempHp } from '@/combat/stateEngine/hooks/WandCoreHook.ts';
import { spellCastBlocker, trySpendSpellCast } from './combat/runtime/resources.ts';
import { resolvePlayerSpellCast } from './socketHandlers/combat.ts';
import { revivifyBlocker, reviveCharacter } from './combat/runtime/deathSaves.ts';
import { generateAndBroadcastEnemies, openArena, unlockDoorNear, addDetailWhereStanding, stampKeys, stampDocuments, takePrepared } from './dungeon/runtime.ts';
import { resolvePlayerItemUse } from './socketHandlers/inventory.ts';
import { leaveDungeon } from './dungeon/toolkit.ts';
import { exitBlockedFor, leaveVote } from './dungeon/exitRoute.ts';
import { endRecruiting } from './recruit.ts';
import { noteItemGone, noteItemsHeld } from './dungeon/facts.ts';
import { broadcastWorldMap } from './socketHandlers/worldMap.ts';
import { leaveTown, placeAtGroup, rumor, settlementOf, trackHex, travelTo } from './worldMap.ts';
import { applyQuestEffects, isQuestEffect, type QuestEffect } from '@/quests/effects.ts';
import { linkedQuestFor, onDungeonEnded, questContextFor, resolverHere } from '@/quests/progress.ts';
import { namePlace } from './establishments/place.ts';
import { clearTownTokens, walkGroupTo } from './townZones.ts';
import { takeMissive } from './missives.ts';
import { onClock } from '@/storyEvents/engine.ts';
import { applyEventTags, isEventTag } from '@/storyEvents/tags.ts';
import { findSpell } from './routes/spells.ts';
import { readScroll } from './combat/runtime/scrolls.ts';
import { emitConversation } from '@/conversationEvent.ts';
import { postChat, audienceTracks, groupTrack, updateScene, sceneFor, readChatContext, getPartyGroups, setTrackLocations, locationsOfTracks, toTracks, type ChatAudience } from './partyGroups.ts';
import { emitQuests } from '@/quests/questLog.ts';

// A player name in a tag comes from the model's narration, not a dropdown — it's never going to
// reproduce a stored name's exact casing/whitespace byte-for-byte (a character sheet with a
// trailing-space name is real data in this app, e.g. "Ken-doll Ride-man "). The ally-name lookups
// below already compare case-insensitively; this brings player-character lookups up to the same
// standard instead of silently dropping the item/currency/spell-slot spend on a whitespace mismatch.
function findCharByName(chars: Character[], name: string): Character | undefined {
  const norm = name.trim().toLowerCase();
  return chars.find(c => c.name.trim().toLowerCase() === norm);
}

/** ITEM_REMOVE: the item leaves a party member's sheet (their screen is told) or an NPC's inventory.md.
 * Given away, it arrives through the receiver's own PICKED_UP_* tag in the same reply. Nothing is held: the
 * player is told, nothing moves. */
async function removeItem(cid: string, holder: string, itemName: string, quantity: number): Promise<void> {
  const char = findCharByName(await listCharacters(cid), holder);
  if (!char) {
    const taken = await npcLoses(cid, await ensureNpc(cid, holder), itemName, quantity);
    if (!taken) logTagDebug(`DROPPED item_remove — ${holder} (NPC) carries no "${itemName}"`);
    return;
  }
  const item = itemNamed(char.inventory ?? [], itemName);
  if (!item) {
    logTagDebug(`DROPPED item_remove — ${char.name} has no "${itemName}"`);
    await postInventoryNote(cid, char.name, `${char.name} has no ${itemName} — nothing was handed over.`);
    return;
  }
  const taken = Math.min(quantity, item.quantity), left = item.quantity - taken;
  await updateCharacter(cid, char.id, c => ({
    ...c,
    inventory: left > 0 ? (c.inventory ?? []).map(i => i.id === item.id ? { ...i, quantity: left } : i) : (c.inventory ?? []).filter(i => i.id !== item.id),
  }));
  const sid = playerSocketIds.get(char.id);
  if (sid) io.to(sid).emit('character:inventory:remove', { itemId: item.id, quantity: left });
  await postInventoryNote(cid, char.name, `${char.name} no longer has ${taken > 1 ? `${item.name} ×${taken}` : item.name}.`);
  await noteItemGone(cid, char.name, item.name);
}

type MissiveEffect = Extract<TagEffect, { type: 'missive_take' }>;
const isMissiveEffect = (e: TagEffect): e is MissiveEffect => e.type === 'missive_take';

/** Confirms an item or coin change in that player's chat: they see it landed without asking the DM,
 * and the DM reads it back as [Inventory] — so "did you send the tag?" stops making it grant twice. */
async function postInventoryNote(cid: string, playerName: string, text: string): Promise<void> {
  await postChat(cid, { text, senderName: 'System', timestamp: Date.now(), inventoryNote: true }, [playerName]);
}

/** Each take becomes the quest_add for its new quest. One at a time — they all rewrite the same board. */
async function applyMissiveEffects(cid: string, effects: MissiveEffect[], tracks: GroupColor[] | null): Promise<QuestEffect[]> {
  const added: QuestEffect[] = [];
  for (const e of effects) {
    const taken = await takeMissive(cid, tracks, e.poster, e.id, e.name);
    if (taken) added.push({ type: 'quest_add', ...taken });
  }
  if (added.length) await broadcastWorldMap(cid);
  return added;
}

/**
 * Puts the party back into a dungeon they've already visited, restored exactly as they left it.
 * Returns false when the name doesn't resolve to a stored map — the model claimed a return visit
 * to somewhere it has never actually been, or to a place from before dungeons were kept — and the
 * caller then generates a new one, which is the pre-existing behaviour.
 */
async function reopenStoredDungeon(cid: string, name: string, tracks: GroupColor[] | null): Promise<boolean> {
  const stored = await findVisitedDungeonByName(cid, name);
  if (!stored) {
    console.log(`[dungeon] reopen requested for "${name}" but no stored map matches — generating instead`);
    return false;
  }
  // Already loaded (another group is in there right now) — registerDungeon would replace the live
  // object and discard whatever they've discovered since it was last written.
  const live = dungeonById(cid, stored.id);
  const dungeon = live ?? stored;
  if (!live) registerDungeon(cid, dungeon);
  // Stored at the hour it was left — the sky has moved on since.
  dungeon.daylight = daylightAt((await readManifest(cid))?.worldTimeSecs ?? 43200);
  await setTrackLocations(cid, tracks, dungeon.id);
  broadcastDungeon(cid, dungeon);
  console.log(`[dungeon] reopened ${dungeon.name} (${dungeon.rooms.length} rooms) — not regenerated`);
  return true;
}

/**
 * The whole dungeon_gen pipeline, detached from applyEffects so the DM's narration reaches the
 * party while it runs (see the call site). Because it's detached, nothing upstream can catch its
 * failures — so every exit path here has to tell the waiting clients something, or the loading
 * screen they're sitting behind never comes down.
 */
async function generateDungeonForTracks(
  cid: string,
  effect: Extract<TagEffect, { type: 'dungeon_gen' }>,
  tracks: GroupColor[] | null,
  audience: ChatAudience,
  config: AppConfig,
): Promise<void> {
  try {
    const [recentChat, characters] = await Promise.all([readChatContext(cid, audience), listCharacters(cid)]);
    let storyContext = recentChat.slice(-10).map(m => `[${m.senderName}]: ${m.text}`).join('\n');
    const partyLevel = characters.length
      ? Math.round(characters.reduce((sum, c) => sum + (c.level ?? 1), 0) / characters.length)
      : 1;
    // Generated first so the floor plan can be designed to actually serve the quest, not the
    // other way around — dungeonId is decided up front so this is tagged and written before
    // the dungeon itself exists, never the untagged/orphaned quest ensureSessionQuests avoids.
    // At most one comes back (see buildDungeonQuestPrompt) — it opens the dungeon's main thread, and the manifest
    // call below decides what completes it and every thread around it.
    const dungeonId = randomUUID();
    // The quest the party came here for, when there is one (quests/progress.ts): it opens the main thread, and the
    // dungeon is built around its truth — no second quest written for the same errand.
    const location = (await sceneFor(cid, await readManifest(cid) ?? emptyManifest(), tracks)).currentLocation;
    const linked = await linkedQuestFor(cid, await resolveLocationSlug(cid, effect.name), location);
    if (linked) storyContext = `${storyContext}\n\n${await questContextFor(cid, linked)}`;
    const predefinedQuests = linked ? [] : await generateDungeonQuests(cid, dungeonId, effect.name, effect.dungeonType, storyContext, config);
    if (predefinedQuests.length) {
      await upsertQuests(cid, predefinedQuests);
      await emitQuests(cid, predefinedQuests.map(q => ({ id: q.id, name: q.name })));
    }
    const opening = (linked ? [linked] : predefinedQuests).map(q => ({ id: q.id, name: q.name, description: q.description }));

    const worldMeta = await getWorldMeta(cid);
    // The site's own lore, from the campaign's (dungeon/lore.ts): what kind of place, who made it, why it's here. Its
    // rooms and story are built from it with the world's digest — before, only the last ten chat lines reached it.
    const digest = [
      (await readCampaignFile(cid, 'world.md'))?.slice(0, 1500),
      (await factionsDigest(cid)).slice(0, 1500),
      location ? (await readEntity(cid, 'location', location, ['profile']))?.slice(0, 800) : undefined,
    ].filter(Boolean).join('\n\n');
    let siteLore = '';
    try {
      siteLore = stripFence(await getFeatureProvider(config, 'dungeonGeneration').stream(buildSiteLorePrompt(effect.name, effect.dungeonType, digest, storyContext), () => {}));
      if (siteLore) await writeCampaignFile(cid, siteLoreFile(dungeonId), siteLore);
    } catch (err) { logError('effects:dungeon_gen:siteLore', err); }
    const lore = [siteLore, digest && `## The wider world\n${digest}`].filter(Boolean).join('\n\n');
    const dungeon = await generateDungeon(effect.name, effect.dungeonType, getFeatureProvider(config, 'dungeonGeneration'), storyContext, { partyLevel, id: dungeonId, campaignId: cid, opening, ...(worldMeta?.puzzleDifficulty ? { puzzleDifficulty: worldMeta.puzzleDifficulty } : {}), ...(worldMeta?.genre ? { genre: worldMeta.genre } : {}), ...(lore ? { lore } : {}), worldTimeSecs: (await readManifest(cid))?.worldTimeSecs ?? 43200 }, undefined, config);
    // The quest that brought the party here is the main strand's opening: the strand points back to it, resolving or
    // failing it when the dungeon ends (quests/progress.ts onDungeonEnded) — and posts no opening quest of its own.
    const main = dungeon.questlines?.find(t => t.opening && opening.some(q => q.id === t.opening!.id));
    if (main?.opening) { main.parentQuestId = main.opening.id; delete main.opening; }
    // Its fights bought for the party now walking in, before anyone sees the place (their kinds' portraits are drawing).
    buildEncounters(dungeon, characters);
    registerDungeon(cid, dungeon);
    // The groups this narration was for are the ones who walked in; everyone else stays put.
    await setTrackLocations(cid, tracks, dungeon.id);
    await saveDungeon(cid, dungeon);
    await saveDungeonAscii(cid, dungeon);
    broadcastDungeon(cid, dungeon);
    console.log(`[dungeon] generated and broadcast: ${dungeon.name} (${dungeon.rooms.length} rooms, ${dungeon.entities.length} entities)`);
  } catch (err) {
    logError('effects:generateDungeonForTracks', err);
    // Releases the loading screen and the input lockout behind it. The party stays where they
    // were — setTrackLocations only runs on the success path above, so a failure leaves them in
    // the world they were already standing in rather than stranded in a dungeon that doesn't exist.
    const waiting = await toTracks(cid, tracks);
    waiting.emit('dungeon:failed');
    waiting.emit('chat:message', { text: `[The way ahead doesn't open — ${effect.name} could not be generated.]`, senderName: 'System', timestamp: Date.now() });
  } finally {
    // finally, not per-branch: a reconnecting player must never be handed a loading screen for a
    // generation that already finished or died.
    markDungeonGenerating(cid, tracks, false);
  }
}

/** `audience` — whose DM turn produced these effects (see ChatAudience): while the party is split,
 * scene changes land on that group's own scene instead of everyone's. 'all' for campaign-wide sources. */
export async function applyEffects(cid: string, effects: TagEffect[], audience: ChatAudience): Promise<void> {
  const consolidated = consolidateEffects(effects);
  for (const effect of consolidated) logTagDebug(`apply ${cid} audience=${audience === 'all' ? 'all' : audience.join(',')} ${JSON.stringify(effect)}`);
  // Autoplay plays exploration and talk only (experiments/autoplay/play.ts, Max 2026-11-23): a fight or a dungeon is
  // skipped as won, and the table is told so the story carries on past it. Never set outside that runner.
  if (process.env.AUTOPLAY_NO_FIGHTS === '1') {
    const skipped: TagEffect[] = consolidated.filter(e => e.type === 'combat_init' || e.type === 'dungeon_gen');
    if (skipped.length) {
      consolidated.splice(0, consolidated.length, ...consolidated.filter(e => !skipped.includes(e)));
      for (const e of skipped) logTagDebug(`SKIPPED ${e.type} — autoplay runs without fights or dungeons`);
      // A delve into a quest's site ends that quest the way a real dungeon would (onDungeonEnded), so the checker,
      // hand-in and pay all run their real path after it.
      for (const e of skipped) if (e.type === 'dungeon_gen') {
        const quest = await linkedQuestFor(cid, await resolveLocationSlug(cid, e.name));
        if (!quest) continue;
        const stub = { id: `autoplay-stub-${quest.id}`, name: e.name, questlines: [{ id: 'stub', name: quest.name, status: 'complete', outcome: `Cleared ${e.name}.`, parentQuestId: quest.id }] } as unknown as Dungeon;
        logTagDebug(`SKIPPED dungeon_gen — "${quest.id}" ended through a stand-in dungeon`);
        await onDungeonEnded(cid, quest, stub);
        await emitQuests(cid);
      }
      await postChat(cid, { text: '(Test run: the fight or delve is skipped — the party came through it unhurt. Carry on from just after it.)', senderName: 'System', timestamp: Date.now() }, audience);
    }
  }
  const missiveEffects = consolidated.filter(isMissiveEffect);
  const mapEffects = consolidated.filter(isMapEffect);
  // PLACE_NAME first: a same-turn SCENE_BUILD uses the new name, and racing it below made a second place by that name
  // and moved the group in (test-campaign 2026-11-04: two Brass Kettles, the copy with no Kind, so no shop).
  const naming = consolidated.filter(e => e.type === 'place_name');
  const otherEffects: TagEffect[] = consolidated.filter(e => !isQuestEffect(e) && !isMapEffect(e) && !isMissiveEffect(e) && !isEventTag(e) && e.type !== 'place_name');
  // World events the DM scheduled or cancelled (storyEvents/tags.ts).
  const eventTags = consolidated.filter(isEventTag);
  if (eventTags.length) await applyEventTags(cid, eventTags);
  const tracks = await audienceTracks(cid, audience);

  // Before the map effects: a take needs the group still in the town whose board it's on.
  const questEffects = [...consolidated.filter(isQuestEffect), ...missiveEffects.length ? await applyMissiveEffects(cid, missiveEffects, tracks) : []];
  // Backup for the hand-in (QUEST_HANDIN): coin handed to a hero by the one a finished job is owed by is that job's
  // pay — the narrator paid it as CURRENCY_ADD and the job stayed open to be paid again (autoplay 2026-11-24). The
  // hand-in pays the agreed reward; the narrator's coin is dropped as the same payment (below).
  if (otherEffects.some(e => e.type === 'currency_add') && !questEffects.some(e => e.type === 'quest_handin')) {
    const manifest = await readManifest(cid);
    const scene = manifest ? await sceneFor(cid, manifest, tracks) : null;
    const owed = (await readQuestlines(cid, ['complete'])).filter(l => !l.reward?.paid && l.resolver?.kind === 'npc' && resolverHere(l, scene));
    const coin = otherEffects.filter((e): e is Extract<TagEffect, { type: 'currency_add' }> => e.type === 'currency_add');
    // More than one job owed by them: the one whose agreed pay is the coin given — otherwise it isn't clear which.
    const line = owed.length === 1 ? owed[0] : owed.find(l => coin.some(c => c.denom === l.reward?.coin?.denom && c.amount === l.reward?.coin?.amount));
    if (line) {
      logTagDebug(`quest_handin backup — coin from ${line.resolver!.id} for "${line.name}" is its hand-in`);
      questEffects.push({ type: 'quest_handin', id: line.id });
      for (let i = otherEffects.length - 1; i >= 0; i--) if (otherEffects[i]!.type === 'currency_add') otherEffects.splice(i, 1);
    }
  }
  // Quest effects read-modify-write the same quests — run them as one sequential
  // batch (single read, single write) instead of racing inside the Promise.all below, where
  // two quest tags from the same DM turn could otherwise clobber each other's write.
  // A resolved quest's coin reward comes back as currency_add effects, paid below with the rest.
  if (questEffects.length) {
    const payouts = await applyQuestEffects(cid, questEffects, tracks);
    // The hand-in pays the agreed reward itself; the narrator's CURRENCY_ADD of the same coin in that reply is the same
    // payment, not a second one (veyr-c1 2026-11-21: 14 gold paid twice).
    for (const p of payouts) {
      if (p.type !== 'currency_add') continue;
      const i = otherEffects.findIndex(e => e.type === 'currency_add' && e.player === p.player && e.denom === p.denom && e.amount === p.amount);
      if (i >= 0) { logTagDebug(`DROPPED currency_add ${p.amount} ${p.denom} for ${p.player} — the hand-in pays it`); otherEffects.splice(i, 1); }
    }
    otherEffects.push(...payouts);
  }
  // Same for the world map, and first: a TRAVEL must land before a same-turn SCENE_BUILD places
  // the new scene on the group's hex.
  if (mapEffects.length) await applyMapEffects(cid, mapEffects, tracks);
  // After the map (a TRAVEL then ENTER talks at the new place), before the parallel batch below —
  // updateScene is a read-modify-write.
  await applyConversation(cid, consolidated, tracks, audience);
  for (const e of naming) if (e.type === 'place_name') {
    if (await namePlace(cid, tracks, e.name)) await broadcastWorldMap(cid);
    else logTagDebug(`DROPPED place_name "${e.name}" — the group's place already has a name`);
  }

  await Promise.all(otherEffects.map(async effect => {
    if (effect.type === 'combat_init') {
      // Hard guard, not just a prompt instruction: while a real dungeon is loaded, combat must
      // only ever start through the dungeon's own aggro system (checkDungeonProximity /
      // startDungeonCombat), which spawns creatures already placed in dungeon.entities. The DM
      // is told not to emit COMBAT_INIT here, but that's advisory — a model can still slip and
      // emit it (e.g. right after a combat-flavoured victory narration), and if unguarded this
      // routes into the world-map path (generateAndBroadcastEnemies, a fresh LLM call unrelated
      // to any dungeon entity) — a second, parallel combat system running alongside the real one.
      // Open world has no positions to chain from — the fight is whichever group the DM was
      // narrating for (everyone online, with the party together), minus anyone already fighting.
      const groups = await getPartyGroups(cid);
      const fighters = (campaignPlayers.get(cid) ?? []).filter(name =>
        connected.has(name) && !fightOf(cid, name) && (!tracks || tracks.includes(trackOf(groups, name))));
      if (!fighters.length) return;
      // Hard guard, not just a prompt instruction: inside a dungeon, combat must only ever start
      // through the dungeon's own aggro system (checkDungeonProximity / startDungeonCombat), which
      // spawns creatures already placed in dungeon.entities. Only this group's own location matters
      // — another group being in a dungeon says nothing about where these players are standing.
      if (fighters.some(name => locationOf(cid, name))) {
        logDebug(`combat_init ignored — ${cid}'s acting group is in a dungeon, DM should not have emitted this tag`);
        return;
      }
      const fight = Encounter.empty(cid);
      // A travel event's fight: an ambush nobody saw coming leaves the players Surprised, and the
      // DM's brief moves on from setting the event up.
      const track = await groupTrack(cid, tracks);
      await updateWorldMap(cid, map => {
        const event = map.events?.[track];
        if (!event || event.fought) return;
        fight.surprised = event.outcome === 'ambush';
        map.events = { ...map.events, [track]: { ...event, fought: true } };
      });
      fight.pendingPlayerNames.push(...fighters);
      registerFight(cid, fight);
      await rollPlayerInitiatives(cid, fight, await listCharacters(cid), fighters);
      // Arena first, enemies second: generating them is a model call, and the fight's players
      // should be looking at the battle map while it runs, not at the map they just left.
      // A location they've fought at before reopens that arena rather than building a new one.
      const location = (await sceneFor(cid, await readManifest(cid) ?? emptyManifest(), tracks)).currentLocation ?? undefined;
      openArena(cid, fight, location, location ? await readLocationArena(cid, location) : null);
      syncFight(fight);
      void generateAndBroadcastEnemies(cid, fight, effect.combatants);
    } else if (effect.type === 'inventory_add') {
      const chars = await listCharacters(cid);
      const char = findCharByName(chars, effect.player);
      if (!char) {
        // Not a party member: an NPC being handed something — it goes on their inventory.md.
        await npcGains(cid, await ensureNpc(cid, effect.player), effect.items);
        console.log(`[inventory] ${effect.player} (NPC) now carries ${effect.items.map(i => i.name).join(', ')}`);
        return;
      }
      // A weapon is set to the SRD kind it is (and so its Mastery property) by the engine, not the model; a "Scroll of Sleep"
      // becomes a real Spell Scroll that names its spell (rules/spellScrolls.ts).
      const items = effect.items.map(i => stampScroll(stampWeaponKind(i), findSpell));
      // DM-made ids come from the name (potion-of-healing), so a second one collides with the first:
      // add to that stack's count rather than append a second entry under the same id.
      let merged = false;
      let next: NonNullable<Character['inventory']> = [];
      // A key picked up in a dungeon is marked as its door's — only its carrier can unlock it (runtime.ts toggleDoor).
      // Or, with no location on record (a fight's arena once the fight is over), the loaded map their token stands on.
      const here = dungeonOf(cid, char.name) ?? dungeonsIn(cid).find(d => d.positions?.[char.name]);
      const at = here?.positions?.[char.name];
      if (here && at) stampDocuments(here, stampKeys(here, items, undefined, roomAt(here, at.gx, at.gy)));
      if (here && at && takePrepared(here, items, roomAt(here, at.gx, at.gy))) await saveDungeon(cid, here);
      await updateCharacter(cid, char.id, c => {
        next = [...(c.inventory ?? [])];
        for (const item of items) {
          const at = next.findIndex(i => i.id === item.id);
          if (at < 0) { next.push(item); continue; }
          next[at] = { ...next[at]!, quantity: next[at]!.quantity + item.quantity };
          merged = true;
        }
        return { ...c, inventory: next };
      });
      const sid = playerSocketIds.get(char.id);
      // The client appends what inventory:add sends, so a merge resends the whole inventory instead.
      if (sid) {
        if (merged) io.to(sid).emit('character:inventory:set', { characterId: char.id, inventory: next, received: items.map(i => i.name) });
        else io.to(sid).emit('character:inventory:add', items);
      }
      await postInventoryNote(cid, char.name, `${char.name} takes ${items.map(i => i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name).join(', ')}.`);
      await noteItemsHeld(cid, char.name, items.map(i => i.name));
    } else if (effect.type === 'item_remove') {
      await removeItem(cid, effect.holder, effect.itemName, effect.quantity);
    } else if (effect.type === 'currency_add' || effect.type === 'currency_remove') {
      const chars = await listCharacters(cid);
      const char = findCharByName(chars, effect.player);
      if (!char) { console.warn(`[${effect.type}] no character named "${effect.player}" — ${effect.amount} ${effect.denom} dropped`); logTagDebug(`DROPPED ${effect.type} — no character "${effect.player}"`); return; }
      // From the character as written, not the read above: two coin tags in one reply run in parallel, and the second
      // overwrote the first.
      await updateCharacter(cid, char.id, c => ({ ...c, [effect.denom]: effect.type === 'currency_add'
        ? addCurrency(c, effect.denom, effect.amount)
        : removeCurrency(c, effect.denom, effect.amount) }));
      const sid = playerSocketIds.get(char.id);
      // No piecemeal currency state on the client (gold was never live-updated before this) —
      // same "refetch the whole character" pattern rest/combat-end already use. denom/amount ride
      // along too so the client can toast the change without waiting on the refetch.
      if (sid) io.to(sid).emit('character:currency:update', {
        characterId: char.id, denom: effect.denom, amount: effect.type === 'currency_add' ? effect.amount : -effect.amount,
      });
      await postInventoryNote(cid, char.name, `${char.name} ${effect.type === 'currency_add' ? 'gains' : 'spends'} ${effect.amount} ${effect.denom}.`);
    } else if (effect.type === 'spell_cast') {
      await resolveSpellCast(cid, effect.player, effect.spellName);
    } else if (effect.type === 'revivify') {
      // Narrated counterpart of combat's Revivify cast (socketHandlers/combat.ts) — same checks,
      // then the slot, then the revive. Mid-fight casts go through the combat UI instead.
      const chars = await listCharacters(cid, { includeDead: true });
      const caster = findCharByName(chars, effect.caster);
      const target = findCharByName(chars, effect.target);
      if (!caster || !target || caster.deathState || fightOf(cid, caster.id)) { logTagDebug(`DROPPED revivify — ${effect.caster} → ${effect.target}`); return; }
      const blocker = await revivifyBlocker(cid, caster.id, target.id);
      if (blocker) {
        const sid = playerSocketIds.get(caster.id);
        if (sid) io.to(sid).emit('chat:message', { text: blocker, senderName: 'System', timestamp: Date.now() });
        return;
      }
      if ((await resolveSpellCast(cid, caster.name, 'Revivify')).ok) await reviveCharacter(cid, caster.id, target.id);
    } else if (effect.type === 'scene_build') {
      const locationSlug = await resolveLocationSlug(cid, effect.locationName);
      const existing = await readEntity(cid, 'location', locationSlug);
      const now = (await readManifest(cid))?.worldTimeSecs ?? 43200;
      const track = await groupTrack(cid, tracks);
      await updateWorldMap(cid, map => placeAtGroup(map, track, locationSlug, effect.locationName, now));
      if (!existing) await writeEntityPart(cid, 'location', locationSlug, 'profile', `# ${effect.locationName}\n`);
      await appendEntityNotes(cid, 'location', locationSlug, effect.detail, '## Scene Notes');
      const updated = (await readEntity(cid, 'location', locationSlug)) ?? '';
      console.log(`[scene] updated location notes: ${locationSlug}`);

      // Update the scene (the group's own while split, else the manifest): new current location, parse linked entities from the file
      const links = parseEntityLinks(updated);
      await updateScene(cid, tracks, scene => {
        scene.currentLocation = locationSlug;
        scene.connectedZones = links.locations;
        for (const npc of links.npcs) { if (!scene.npcs.includes(npc)) scene.npcs.push(npc); }
        for (const faction of links.factions) { if (!scene.factions.includes(faction)) scene.factions.push(faction); }
      });
      console.log(`[scene] location → ${locationSlug}${tracks ? ` (tracks ${tracks.join(',')})` : ''}, zones: [${links.locations.join(', ')}]`);
      // After the scene moves, so the town map's marker follows the group (and a new place is shown).
      await broadcastWorldMap(cid);
      // "I go into the house": the tokens walk to its door, as a TRAVEL's do — after the broadcast gives a new place its building.
      await walkGroupTo(cid, track, locationSlug);
    } else if (effect.type === 'scene_state' || effect.type === 'npc_state') {
      const [kind, name] = effect.type === 'scene_state' ? ['location', effect.locationName] as const : ['npc', effect.npcName] as const;
      const slug = kind === 'location' ? await resolveLocationSlug(cid, name) : toSlug(name);
      if (!(await readEntity(cid, kind, slug))) await writeEntityPart(cid, kind, slug, 'profile', `# ${name}\n`);
      await writeEntityPart(cid, kind, slug, 'current-state', `## Current State\n${effect.state.trim()}\n`);
      console.log(`[state] ${kind}/${slug} → ${effect.state}`);
    } else if (effect.type === 'npc_build') {
      const npcSlug = effect.npcName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (!(await readEntity(cid, 'npc', npcSlug))) await writeEntityPart(cid, 'npc', npcSlug, 'profile', `# ${effect.npcName}\n`);
      await appendEntityNotes(cid, 'npc', npcSlug, effect.detail, '## Observed');
      console.log(`[npc] updated npc notes: ${npcSlug}`);

      // Add to the scene so this NPC loads in future prompts
      await updateScene(cid, tracks, scene => { if (!scene.npcs.includes(npcSlug)) scene.npcs.push(npcSlug); });
    } else if (effect.type === 'npc_met') {
      const npcSlug = await ensureNpc(cid, effect.npcName);
      const chars = await listCharacters(cid);
      const present = effect.participants.map(n => findCharByName(chars, n)?.name).filter((n): n is string => !!n);
      await updateScene(cid, tracks, scene => { if (!scene.npcs.includes(npcSlug)) scene.npcs.push(npcSlug); });
      // Detached: the digest is a model call and must never hold the narration back.
      queueNpcDigest(cid, npcSlug, effect.npcName, present, audience);
    } else if (effect.type === 'npc_rel') {
      const character = findCharByName(await listCharacters(cid), effect.character);
      if (!character) { console.warn(`[npc] NPC_REL for unknown character "${effect.character}" — ignored`); return; }
      await applyNpcRel(cid, await ensureNpc(cid, effect.npcName), character.name, effect.delta, effect.note);
      console.log(`[npc] relationship ${effect.npcName} → ${character.name}: ${effect.delta}`);
    } else if (effect.type === 'dungeon_gen') {
      const config = await getConfig();
      if (!hasFeatureProvider(config, 'dungeonGeneration')) { console.warn('[dungeon] no models configured — skipping dungeon generation'); return; }
      // A place they've been before: its map is still on disk with everything they explored,
      // killed and looted intact, so re-open it instead of building a different dungeon behind the
      // same name. No generation, no loading screen — it's already there.
      if (effect.reopen && await reopenStoredDungeon(cid, effect.name, tracks)) return;
      console.log(`[dungeon] generating: ${effect.name}`);
      (await toTracks(cid, tracks)).emit('dungeon:generating');
      markDungeonGenerating(cid, tracks, true);
      // Deliberately NOT awaited. applyEffects runs before the DM's narration is emitted
      // (session.ts), so awaiting a full dungeon generation here held the narration back until the
      // map was already built — the party saw nothing at all for the whole generation, then the
      // announcement and the finished dungeon at once. Detaching it lets the announcement land
      // immediately after the tag fires, which is what the loading screen is shown over.
      void generateDungeonForTracks(cid, effect, tracks, audience, config);
    } else if (effect.type === 'dungeon_exit') {
      if (!effect.voted) { leaveVote(cid, audience, () => applyEffects(cid, [{ type: 'dungeon_exit', voted: true }], audience)); return; }
      // Only the group this narration was for leaves. Never mid-fight.
      const leaving = await toTracks(cid, tracks);
      // A dungeon crawl has nowhere to leave TO — the dungeon is the whole game. The last group walking out ends
      // the story (endStory below → the Congrats screen and its epilogue); a group leaving while another is still
      // inside quits, as the menu's Leave does.
      const crawl = (await getWorldMeta(cid))?.type === 'dungeon-crawl';
      const groups = await getPartyGroups(cid);
      for (const dungeonId of await locationsOfTracks(cid, tracks)) {
        const dungeon = dungeonById(cid, dungeonId);
        if (!dungeon || fightsIn(cid).some(f => f.arenaId === dungeonId)) continue;
        const inside = occupantsOf(cid, dungeonId);
        const leavers = inside.filter(name => !tracks || tracks.includes(trackOf(groups, name)));
        // The narrator's tag can come on a line the classifier didn't call leaving: the way out is checked here too.
        const blocked = exitBlockedFor(dungeon, leavers);
        if (blocked) {
          leaving.emit('chat:message', { text: `[The way out is barred — ${blocked}.]`, senderName: 'System', timestamp: Date.now() });
          continue;
        }
        const last = leavers.length === inside.length;
        // Must run before the dungeon is dropped below — the facts and threads live on it.
        const judge = async () => {
          const config = await getConfig();
          return directDungeon(cid, dungeon, leavers, await readChatContext(cid, audience),
            getFeatureProviderOr(config, 'dungeonDirector', getFeatureProvider(config, 'dmChatResponse')), true);
        };
        await leaveDungeon(cid, dungeon, leavers, last, judge);
        if (crawl) { if (!last || !dungeon.questlines?.length) leaving.emit('game:left'); continue; }
        await setTrackLocations(cid, tracks, undefined);
        leaving.emit('dungeon:cleared');
        // Kept loaded while another group is still inside it; unloaded once the last one leaves.
        if (occupantsOf(cid, dungeonId).length) { console.log(`[dungeon] a group left ${dungeon.name} — others still inside`); continue; }
        unregisterDungeon(cid, dungeonId);
        // Dropped from memory but deliberately NOT from disk. dungeons/<id>.json is written
        // continuously during play, so it's already a complete record of what the party explored,
        // killed and looted — deleting it was throwing that away and forcing a brand new dungeon
        // on the next visit. Kept so returning re-opens the same place (see reopenStoredDungeon).
        // Arenas are exempt: they're transient, and are deleted by the victory path instead.
        if (dungeon.arena) await clearDungeon(cid, dungeonId);
        console.log(`[dungeon] last group left ${dungeon.name} — unloaded${dungeon.arena ? ' and cleared' : ', kept for re-entry'}`);
      }
    } else if (effect.type === 'door_unlock') {
      await unlockDoorNear(cid, effect.characterName, effect.doorName);
    } else if (effect.type === 'room_detail') {
      await addDetailWhereStanding(cid, effect.characterName, effect.detail);
    } else if (effect.type === 'item_used') {
      // Narrated equivalent of InventoryTab's click — same resolver (cost, consume, effect).
      const chars = await listCharacters(cid);
      const char = findCharByName(chars, effect.characterName);
      const item = char?.inventory?.find(i => i.name.toLowerCase() === effect.itemName.toLowerCase());
      if (!char || !item) { console.warn(`[item_used] no "${effect.itemName}" in ${effect.characterName}'s inventory`); logTagDebug(`DROPPED item_used — no "${effect.itemName}" in ${effect.characterName}'s inventory`); return; }
      await resolvePlayerItemUse(cid, { characterId: char.id, characterName: char.name, itemId: item.id });
    } else if (effect.type === 'party_join') {
      const currentAllies = await loadPartyAllies(cid);
      const alreadyPresent = currentAllies.some(a => a.name === effect.ally.name);
      if (alreadyPresent) return;
      await savePartyAllies(cid, [...currentAllies, effect.ally]);

      // Joins its owner's fight, if they're in one — not some other group's.
      const encounter = effect.ally.ownerId ? fightOf(cid, effect.ally.ownerId) : undefined;
      if (encounter) {
        const playerTeam = encounter.team(PLAYERS_TEAM_ID, 'Players');
        const creature = Creature.from(effect.ally);
        const p = new Participant({
          id: creature.id,
          name: creature.name,
          initiativeRoll: rollInitiative(creature, [dexLine(creature.stats)]),
          isPlayer: false,
          teamId: PLAYERS_TEAM_ID,
          creature,
          ownerId: effect.ally.ownerId,
          summon: summonOf(effect.ally),
        });
        playerTeam.addParticipant(p);
        encounter.expectedParticipantCount += 1;
        addToTurnOrder(cid, encounter, [p]);
        const joinMsg = { text: `${creature.name} joins the fight!`, senderName: 'Combat', timestamp: Date.now(), voiceAs: 'combatVoice' as const };
        void postChat(cid, joinMsg, [creature.id]);
      }
    } else if (effect.type === 'clock') {
      await claimTurnTime(cid, effect.secs, 'told');
    } else if (effect.type === 'nemesis_create') {
      const slug = toSlug(effect.name);
      const manifest = await readManifest(cid) ?? emptyManifest();
      const records = await readNemeses(cid);
      const existingIdx = records.findIndex(r => r.id === slug);

      if (existingIdx >= 0) {
        const record = records[existingIdx]!;
        if (record.status === 'retired') return;
        record.deathCount += 1;
        record.statBlock = {
          ...record.statBlock,
          hp: Math.round(record.statBlock.hp * 1.3),
          ac: record.statBlock.ac + 1,
          cr: escalateCr(record.statBlock.cr),
        };
        record.cooldownUntilSession = manifest.sessionsPlayed + NEMESIS_COOLDOWN_SESSIONS;
        record.status = record.deathCount >= NEMESIS_MAX_DEATHS ? 'retired' : 'active';
        records[existingIdx] = record;
        console.log(`[nemesis] ${effect.name} returns — death #${record.deathCount}${record.status === 'retired' ? ', retired' : ''}`);
      } else {
        const activeForTarget = records.filter(r => r.boundTo === effect.boundTo && r.status === 'active').length;
        if (activeForTarget >= NEMESIS_CAP_PER_TARGET) {
          console.log(`[nemesis] cap reached for ${effect.boundTo}, skipping ${effect.name}`);
          return;
        }
        // The nemesis leaves the catalogue here: its template link is dropped and its portrait is its
        // own, stored against it in this campaign (drawn on its first return, then reused).
        const { templateKey: _template, portraitSrc: _templatePortrait, ...own } = effect.statBlock ?? {} as Partial<EnemyStatBlock>;
        const statBlock: EnemyStatBlock = effect.statBlock
          ? { ...own as EnemyStatBlock, id: randomUUID(), name: effect.name, portraitSrc: nemesisPortraitUrl(cid, slug) }
          : { id: randomUUID(), name: effect.name, cr: 0.25, hp: 11, ac: 12, speed: 30, stats: { str: 11, dex: 11, con: 11, int: 8, wis: 8, cha: 8 }, attacks: [{ name: 'Attack', bonus: 3, damage: '1d6+1' }], creatureType: 'Humanoid', size: 'Medium' };

        records.push({
          id: slug,
          name: effect.name,
          boundTo: effect.boundTo,
          status: 'active',
          deathCount: 0,
          cooldownUntilSession: manifest.sessionsPlayed + NEMESIS_COOLDOWN_SESSIONS,
          statBlock,
          createdAtSession: manifest.sessionsPlayed,
        });

        const today = new Date().toISOString().slice(0, 10);
        const stub = `---\ntype: nemesis\nname: ${effect.name}\nboundTo: ${effect.boundTo}\nstatus: active\ndeathCount: 0\nlast_updated: ${today}\n---\n\n${effect.detail}\n`;
        await writeEntityPart(cid, 'nemesis', slug, 'profile', stub);
        await appendEntityNotes(cid, 'nemesis', slug, `${today}: ${effect.detail}`, '## Session Notes');
        console.log(`[nemesis] created: ${effect.name} (bound to ${effect.boundTo})`);
      }
      await writeNemeses(cid, records);
    } else if (effect.type === 'nemesis_retire') {
      const records = await readNemeses(cid);
      const record = records.find(r => r.id === toSlug(effect.name));
      if (!record) return;
      record.status = 'retired';
      await writeNemeses(cid, records);
      console.log(`[nemesis] retired: ${effect.name}`);
    } else if (effect.type === 'party_leave') {
      const allies = await loadPartyAllies(cid);
      const ally = allies.find(a => a.name.trim().toLowerCase() === effect.allyName.toLowerCase());
      if (!ally) { logTagDebug(`DROPPED party_leave — no ally named "${effect.allyName}"`); return; }
      await savePartyAllies(cid, allies.filter(a => a !== ally));
      console.log(`[allies] ${ally.name} left the party`);
    } else if (effect.type === 'ally_xp') {
      const allies = await loadPartyAllies(cid);
      const idx = allies.findIndex(a => a.name.toLowerCase() === effect.allyName.toLowerCase());
      if (idx === -1) return;
      const ally = allies[idx]!;
      const xp = (ally.xp ?? 0) + effect.amount;
      const level = ally.level ?? 1;
      if (xp >= ALLY_XP_PER_LEVEL) {
        allies[idx] = { ...ally, xp: xp - ALLY_XP_PER_LEVEL, level: level + 1, hp: ally.hp + 5, ac: ally.ac + 1 };
        console.log(`[ally] ${ally.name} leveled up to ${level + 1}`);
      } else {
        allies[idx] = { ...ally, xp };
      }
      await savePartyAllies(cid, allies);
    } else if (effect.type === 'ally_learn') {
      const allies = await loadPartyAllies(cid);
      const idx = allies.findIndex(a => a.name.toLowerCase() === effect.allyName.toLowerCase());
      if (idx === -1) return;
      const ally = allies[idx]!;
      allies[idx] = { ...ally, attacks: [...ally.attacks, { name: effect.attackName, bonus: effect.bonus, damage: effect.damageFormula }] };
      await savePartyAllies(cid, allies);
      console.log(`[ally] ${ally.name} learned ${effect.attackName}`);
    }
  }));
}

/**
 * The one place a cast outside the sheet resolves — the DM's [[CAST_SPELL:...]] tag and the classifier's `cast`
 * command (actions.ts) both route here. A spell the sheet can cast out of a fight (combat.explorationCastable:
 * False Life, Detect Magic, Snare, ...) goes through that same path, resolvePlayerSpellCast, so it applies its effect
 * as well as its cost (Castle Black 2026-10-19: a typed False Life spent Magic Initiate and gave no temp HP).
 * Anything else only pays: cantrips are free, a leveled spell goes through trySpendSpellCast (components, then a
 * slot). A refusal goes to the caster privately and comes back as `reason`, for the narrator.
 */
export async function resolveSpellCast(cid: string, playerName: string, spellName: string, targetName?: string, scrollId?: string): Promise<{ ok: boolean; charId?: string; reason?: string; alreadyActive?: true }> {
  const chars = await listCharacters(cid);
  const char = findCharByName(chars, playerName);
  if (!char) { console.warn(`[spell_cast] no character named "${playerName}"`); return { ok: false }; }
  if ((char.currentHp ?? 1) <= 0) {
    const reason = `${char.name} is unconscious.`;
    const sid = playerSocketIds.get(char.id);
    if (sid) io.to(sid).emit('chat:message', { text: reason, senderName: 'System', timestamp: Date.now() });
    return { ok: false, charId: char.id, reason };
  }
  const spell = findSpell(spellName);
  // Still running on whoever it was cast on (its hooks are live, or the caster still holds its concentration): talking
  // about it again isn't a new cast and spends nothing. Get Famous 2026-10-26: "Marty under the effects of disguise
  // self sneaks in" came back as a second CAST_SPELL and took a second slot.
  const onId = (targetName ? findCharByName(chars, targetName) : undefined)?.id ?? char.id;
  if (spell && spell.level > 0 && (getStateEngine(cid).hasHookFromSource(onId, spell.name) || await isConcentratingOn(cid, char.id, spell.name))) {
    console.log(`[spell_cast] ${char.name}'s ${spell.name} is already active — not cast again`);
    return { ok: true, charId: char.id, alreadyActive: true };
  }
  const caster = char;
  // Private to the caster, not persisted — matches checkTrapAt's alert-only message, the
  // one other "blocked" style notice outside combat's own combat:attack:blocked convention.
  const refuse = (reason: string) => {
    const sid = playerSocketIds.get(char.id);
    if (sid) io.to(sid).emit('chat:message', { text: reason, senderName: 'System', timestamp: Date.now() });
    return { ok: false, charId: char.id, reason };
  };
  // Read off a Spell Scroll (combat/runtime/scrolls.ts): the same cast, at the spell's own level, paid by the scroll.
  if (scrollId) {
    if (!spell) return refuse(`No spell called ${spellName}`);
    let result: Awaited<ReturnType<typeof resolveSpellCast>> = { ok: false, charId: char.id };
    const refused = await readScroll(cid, char.id, scrollId, spell, async () => { result = await castPaid(spell.level); });
    return refused ? refuse(refused) : result;
  }
  // Unknown spell name — treat as free rather than blocking a real cast over a lookup miss. A
  // leveled spell goes in the lowest free slot that fits (no upcast picker out of combat); with
  // none free it asks at its own level so trySpendSpellCast refuses or spends Magic Initiate.
  return castPaid(!spell || spell.level === 0 ? 0 : castableSlotLevels(char, spell.level)[0] ?? spell.level);

  async function castPaid(slotLevel: number): Promise<{ ok: boolean; charId?: string; reason?: string }> {
    const applies = !!spell?.combat?.explorationCastable && !fightOf(cid, caster.id);
    // Checked without paying when the sheet's path pays below. A scroll's cantrip still goes through the paying gate.
    const castRefusal = applies ? spellCastBlocker(caster, slotLevel, spell!.name) ?? heldWeaponBlocker(caster, spell!)
      : slotLevel === 0 && !scrollId ? castingBlocker(caster) : await trySpendSpellCast(cid, caster.id, caster, slotLevel, spell?.name ?? spellName);
    if (castRefusal) return refuse(castRefusal === 'No spell slots left' ? `No spell slots left to cast ${spellName}.` : castRefusal);
    // The sheet's path grants the wand core's cast perk itself; a cast that only pays gets it here.
    if (!applies) await grantWandCoreCastTempHp(cid, caster, spell?.school);
    if (applies) {
      const target = targetName ? findCharByName(chars, targetName) : undefined;
      const at = positionsOf(cid, caster.name)[caster.name];
      await resolvePlayerSpellCast(cid, {
        casterId: caster.id, casterName: caster.name, spell: spell!, slotLevel, targetIds: [target?.id ?? caster.id],
        ...(at ? { originGx: at.gx, originGy: at.gy } : {}),
      });
    }
    return { ok: true, charId: caster.id };
  }
}

function buildAdminEffect(tagType: string, name: string, detail: string, player: string): TagEffect | null {
  const id = randomUUID();
  switch (tagType) {
    case 'ADD_INVENTORY_CONSUMABLE':
      return { type: 'inventory_add', player, items: [{ id, type: 'consumable', name, description: detail, quantity: 1, effect: detail, actionCost: 'action' } as AcquiredItem] };
    case 'ADD_INVENTORY_ITEM':
      return { type: 'inventory_add', player, items: [{ id, type: 'item', name, description: detail, quantity: 1 } as AcquiredItem] };
    case 'ADD_INVENTORY_WEAPON':
      return { type: 'inventory_add', player, items: [{ id, type: 'weapon', name, description: detail, quantity: 1, damage: '1d4', damageType: 'bludgeoning', attackBonus: 0, range: 5, properties: [], isFinesse: false } as AcquiredItem] };
    case 'ADD_INVENTORY_AMMO':
      return { type: 'inventory_add', player, items: [{ id, type: 'ammunition', name, description: detail, quantity: parseInt(detail) || 20 } as AcquiredItem] };
    default:
      return null;
  }
}

const ADMIN_HELP = `Admin commands:
• /admin help — show this list
• /admin say "text" — force the Virtual DM to say exactly that text
• /admin [[ADD_INVENTORY_CONSUMABLE:name|description]] — add a consumable to your inventory
• /admin [[ADD_INVENTORY_ITEM:name|description]] — add a generic item to your inventory
• /admin [[ADD_INVENTORY_WEAPON:name|description]] — add a weapon (1d4 bludgeoning, range 5) to your inventory
• /admin [[ADD_INVENTORY_AMMO:name|quantity]] — add ammunition to your inventory

World-building (written to entity files, injected into future DM context):
• [[SCENE_BUILD:Location Name:physical details]] — add spatial facts to a location
• [[NPC_BUILD:NPC Name:observed detail]] — add observed facts to an NPC
• [[SCENE_STATE:Location Name:current state]] / [[NPC_STATE:NPC Name:current state]] — replace its ## Current State
• [[RUMOR:Place Name:hint]] — light a place on the world map (new places placed along the hint)
• [[TRAVEL:Place Name]] — move your group to a place already on the world map
• [[LEAVE:Town Name]] — walk your group out of its town into open country (hex travel works again)
• [[ROOM_DETAIL:PlayerName|detail]] — dungeon only: a lasting change to the room that player stands in, told on the next walk-in`;

export async function handleAdminCommand(cid: string, senderId: string, senderName: string, command: string): Promise<void> {
  if (command === 'help') {
    const sid = playerSocketIds.get(senderId);
    if (sid) io.to(sid).emit('chat:message', { text: ADMIN_HELP, senderName: 'System', timestamp: Date.now() });
    return;
  }

  const sayMatch = command.match(/^say\s+"([^"]+)"/);
  if (sayMatch) {
    const payload = { text: sayMatch[1]!, senderName: 'Virtual DM', timestamp: Date.now() };
    await postChat(cid, payload, [senderName]);
    console.log(`[admin] say: "${sayMatch[1]}"`);
    return;
  }

  const ADMIN_TAG_RE = /\[\[([A-Z_]+):([^|[\]]+)\|([^\]]*)\]\]/g;
  const matches = [...command.matchAll(ADMIN_TAG_RE)];
  if (!matches.length) {
    console.log(`[admin] unrecognised command from ${senderName}: ${command}`);
    return;
  }

  const effects: TagEffect[] = [];
  for (const match of matches) {
    const tagType = match[1]!;
    const name = match[2]!.trim();
    const detail = match[3]!.trim();
    const effect = buildAdminEffect(tagType, name, detail, senderName);
    if (effect) effects.push(effect);
    else console.log(`[admin] unknown tag type: ${tagType}`);
  }

  if (effects.length) {
    await applyEffects(cid, effects, [senderName]);
    console.log(`[admin] applied ${effects.length} effect(s) for ${senderName}`);
  }
}

function consolidateEffects(effects: TagEffect[]): TagEffect[] {
  const result: TagEffect[] = [];
  const inventoryByPlayer = new Map<string, AcquiredItem[]>();
  const sceneByLocation = new Map<string, string[]>();
  const npcByName = new Map<string, string[]>();
  let hasCombatInit = false;
  const combatInitCombatants: string[] = [];

  for (const effect of effects) {
    if (effect.type === 'combat_init') {
      hasCombatInit = true;
      combatInitCombatants.push(...effect.combatants);
    } else if (effect.type === 'inventory_add') {
      const existing = inventoryByPlayer.get(effect.player) ?? [];
      inventoryByPlayer.set(effect.player, [...existing, ...effect.items]);
    } else if (effect.type === 'scene_build') {
      const existing = sceneByLocation.get(effect.locationName) ?? [];
      sceneByLocation.set(effect.locationName, [...existing, effect.detail]);
    } else if (effect.type === 'npc_build') {
      const existing = npcByName.get(effect.npcName) ?? [];
      npcByName.set(effect.npcName, [...existing, effect.detail]);
    } else {
      result.push(effect);
    }
  }

  if (hasCombatInit) result.unshift({ type: 'combat_init', combatants: [...new Set(combatInitCombatants)] });
  for (const [player, items] of inventoryByPlayer) result.push({ type: 'inventory_add', player, items });
  for (const [locationName, details] of sceneByLocation) result.push({ type: 'scene_build', locationName, detail: details.join('\n- ') });
  for (const [npcName, details] of npcByName) result.push({ type: 'npc_build', npcName, detail: details.join('\n- ') });

  return result;
}

/** The in-world time each campaign's current player turn has claimed: what the game measured (a room walked into, a
 * search) and what the narrator told ([[CLOCK]]). The two describe the same minutes, so the turn costs the larger. */
const turnClock = new Map<string, { measured: number; told: number }>();

/** A player spoke — a new turn starts claiming time (socketHandlers/chat.ts). */
export function newClockTurn(cid: string): void {
  turnClock.delete(cid);
}

/** Time a turn took, as the game measured it or the narrator told it: the clock moves only by what this adds beyond
 * the other — "search the cellar" measured at 10 minutes and told at 3 is 10 minutes, not 13 (dungeon/pacing.ts
 * reads this clock). */
export async function claimTurnTime(cid: string, secs: number, by: 'measured' | 'told'): Promise<void> {
  const turn = turnClock.get(cid) ?? { measured: 0, told: 0 };
  const before = Math.max(turn.measured, turn.told);
  turn[by] += secs;
  turnClock.set(cid, turn);
  const extra = Math.max(turn.measured, turn.told) - before;
  if (extra > 0) await advanceClock(cid, extra);
}

/** Moves the campaign clock forward (one clock for the whole party, split or not) and runs
 * everything keyed to it — world events due by then included (storyEvents/engine.ts). Returns the new worldTimeSecs. */
export async function advanceClock(cid: string, secs: number): Promise<number> {
  const manifest = await readManifest(cid) ?? emptyManifest();
  const before = manifest.worldTimeSecs ?? 43200;
  manifest.worldTimeSecs = before + secs;
  manifest.updatedAt = new Date().toISOString();
  await writeManifest(cid, manifest);
  io.to(campaignRoom(cid)).emit('clock:update', { worldTimeSecs: manifest.worldTimeSecs });
  sweepGameTimeExpiries(cid, manifest.worldTimeSecs);
  // Open-air and windowed rooms follow the sky (shared lights.ts illuminationAt).
  const daylight = daylightAt(manifest.worldTimeSecs);
  for (const d of dungeonsIn(cid)) {
    if (d.daylight === daylight) continue;
    d.daylight = daylight;
    broadcastDungeon(cid, d);
    void saveDungeon(cid, d);
  }
  await expireConcentration(cid, manifest.worldTimeSecs);
  await expireSpellCreations(cid, manifest.worldTimeSecs);
  await expirePotions(cid, manifest.worldTimeSecs);
  await onClock(cid, before, manifest.worldTimeSecs);
  return manifest.worldTimeSecs;
}

type MapEffect = Extract<TagEffect, { type: 'rumor' | 'travel' | 'leave' }>;
const isMapEffect = (e: TagEffect): e is MapEffect => e.type === 'rumor' || e.type === 'travel' || e.type === 'leave';

/** The map effects that would take the group out of the starting town while it's sealed — until
 * pass 1.5 has built the world map (worldGen.ts) there's nowhere to go. None once it's open. */
async function sealBlocks(cid: string, effects: MapEffect[], track: GroupColor): Promise<MapEffect[]> {
  const seal = (await getWorldMeta(cid))?.seal;
  const map = seal && !seal.open ? await readWorldMap(cid) : null;
  if (!map) return [];
  const blocked: MapEffect[] = [];
  for (const effect of effects) {
    if (effect.type === 'leave') blocked.push(effect);
    else if (effect.type === 'travel' && settlementOf(map, await resolveLocationSlug(cid, effect.locationName)) !== trackTown(map, track)) blocked.push(effect);
  }
  return blocked;
}

/** The attempt is remembered, so the DM announces the gates opening (worldGen.ts openGates). */
const markAsked = (cid: string) => updateWorldMeta(cid, meta => { if (meta.seal) meta.seal.asked = true; });

/** Whether this DM turn's tags try to take the group out of the sealed starting town — checked
 * before anything is applied, so session.ts can throw the reply away and ask for one that keeps the
 * party inside. */
export async function triesToLeaveSealedTown(cid: string, effects: TagEffect[], audience: ChatAudience): Promise<boolean> {
  const tracks = await audienceTracks(cid, audience);
  const blocked = await sealBlocks(cid, consolidateEffects(effects).filter(isMapEffect), await groupTrack(cid, tracks));
  if (blocked.length) await markAsked(cid);
  return blocked.length > 0;
}

/** Ends that close a conversation besides [[CONVERSATION:LEAVE]]: the group goes somewhere else or a fight starts. */
const ENDS_CONVERSATION = new Set<TagEffect['type']>(['conversation_leave', 'travel', 'leave', 'dungeon_gen', 'dungeon_exit', 'combat_init']);

/** Starts or ends the group's conversation (TrackScene.conversation). Ending one writes the NPC's
 * memory of it — what NPC_MET used to ask the DM for — with this group's players as who was there. */
async function applyConversation(cid: string, effects: TagEffect[], tracks: GroupColor[] | null, audience: ChatAudience): Promise<void> {
  const ends = effects.some(e => ENDS_CONVERSATION.has(e.type));
  const enter = effects.find(e => e.type === 'conversation_enter');
  if (!ends && !enter) return;
  const manifest = await readManifest(cid) ?? emptyManifest();
  const current = (await sceneFor(cid, manifest, tracks)).conversation;
  if (ends && current) {
    const groups = await getPartyGroups(cid);
    const present = (campaignPlayers.get(cid) ?? []).filter(name =>
      connected.has(name) && (!tracks || tracks.includes(trackOf(groups, name))));
    queueNpcDigest(cid, await ensureNpc(cid, current.npc), current.npc, present, audience);
    endRecruiting(cid, current.npc);
    console.log(`[talk] conversation with ${current.npc} ended`);
  }
  // Someone new the world's notes describe (the DM's own ENTER tag): filed under the notes' name, with a profile.
  if (enter) enter.npcName = await firstMeeting(cid, enter.npcName, tracks, audience);
  const npcSlug = enter && await ensureNpc(cid, enter.npcName);
  // Talking with a missive's poster means the party found them: their address lights even if nobody's RUMOR did.
  const home = npcSlug && (await readEntity(cid, 'npc', npcSlug, ['profile']))?.match(/\*\*Found at:\*\* \[\[([^\]]+)\]\]/)?.[1];
  if (home && await updateWorldMap(cid, map => { const l = map.locations[home]; if (!l?.concealed || l.revealed) return false; l.revealed = true; return true; })) await broadcastWorldMap(cid);
  // A dungeon creature the builder gave a first impression of the party (the Pale Count: 0) starts the talk feeling it;
  // one that can turn on the party and hasn't met them yet gets its hostility (dungeon/hostility.ts) from the feelings
  // of those here and its nature — kept on the creature from then on, across talks.
  if (enter && npcSlug) {
    const dungeon = (campaignPlayers.get(cid) ?? []).map(n => dungeonOf(cid, n)).find(Boolean);
    const creature = dungeon?.entities.find(e => e.type === 'creature' && e.name.toLowerCase() === enter.npcName.trim().toLowerCase());
    const regard = creature?.statBlock?.regard;
    if (regard !== undefined) await seedRegard(cid, npcSlug, regard, (await listCharacters(cid)).map(c => c.name));
    if (dungeon && creature && creature.hostility === undefined && holdingTalker(dungeon, enter.npcName)) {
      const groups = await getPartyGroups(cid);
      const here = (campaignPlayers.get(cid) ?? []).filter(n => !tracks || tracks.includes(trackOf(groups, n))).map(n => n.toLowerCase());
      const feelings = Object.entries(await feelingsOf(cid, npcSlug)).filter(([n]) => !here.length || here.includes(n.toLowerCase())).map(([, s]) => s);
      creature.hostility = startingHostility(creature.statBlock!.temperament, feelings);
      await saveDungeon(cid, dungeon);
    }
  }
  await updateScene(cid, tracks, scene => {
    if (ends) delete scene.conversation;
    if (enter && npcSlug) {
      scene.conversation = { npc: enter.npcName };
      if (!scene.npcs.includes(npcSlug)) scene.npcs.push(npcSlug);
    }
  });
  if ((ends && current) || (enter && npcSlug)) emitConversation(cid, tracks, enter && npcSlug ? enter.npcName : null);
  if (enter) console.log(`[talk] conversation with ${enter.npcName} started`);
}

async function applyMapEffects(cid: string, effects: MapEffect[], tracks: GroupColor[] | null): Promise<void> {
  const track = await groupTrack(cid, tracks);
  const now = (await readManifest(cid))?.worldTimeSecs ?? 43200;
  const before = await readWorldMap(cid);
  const wasIn = before && trackTown(before, track);
  let walkTo: string | null = null;
  // Backstop for a turn that got past triesToLeaveSealedTown: the way out is dropped.
  const blocked = new Set(await sealBlocks(cid, effects, track));
  for (const effect of effects) {
    if (blocked.has(effect)) {
      logTagDebug(`DROPPED ${effect.type === 'leave' ? 'leave' : `travel to "${effect.locationName}"`} — the starting town is sealed`);
      await markAsked(cid);
      continue;
    }
    if (effect.type === 'leave') {
      // Out through the gates: on the town's hex, but in open country — no place, nobody around.
      if (await updateWorldMap(cid, map => leaveTown(map, track))) {
        await updateScene(cid, tracks, scene => { scene.currentLocation = null; scene.npcs = []; scene.factions = []; scene.connectedZones = []; });
      } else {
        logTagDebug(`DROPPED leave — the group isn't in a town`);
      }
      continue;
    }
    const slug = await resolveLocationSlug(cid, effect.locationName);
    if (effect.type === 'rumor') {
      const isNew = await updateWorldMap(cid, map => rumor(map, slug, effect.locationName, effect.hint, trackHex(map, track)));
      if (isNew && !(await readEntity(cid, 'location', slug))) {
        await writeEntityPart(cid, 'location', slug, 'profile', `# ${effect.locationName}\n`);
        await appendEntityNotes(cid, 'location', slug, `Heard of${effect.hint ? `: ${effect.hint}` : ''}.`, '## Scene Notes');
      }
    } else if (await updateWorldMap(cid, map => travelTo(map, track, slug, now))) {
      await updateScene(cid, tracks, scene => { scene.currentLocation = slug; scene.npcs = []; scene.factions = []; scene.connectedZones = []; });
      walkTo = slug;
    } else {
      logTagDebug(`DROPPED travel — "${effect.locationName}" isn't on the map`);
    }
  }
  // The town's grid follows: out of a town, the group's tokens come off it; to a place in the same town, they walk to
  // its door — after the broadcast, which gives a place new to the town its building.
  const map = await readWorldMap(cid);
  const nowIn = map && trackTown(map, track);
  if (wasIn && wasIn !== nowIn) await clearTownTokens(cid, wasIn, track);
  await broadcastWorldMap(cid);
  if (walkTo && nowIn && wasIn === nowIn) await walkGroupTo(cid, track, walkTo);
}
