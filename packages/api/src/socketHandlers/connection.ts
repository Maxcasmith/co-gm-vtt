import { daylightAt, trackOf } from 'shared';
import { gmFollow, gmStateOf } from './gm.ts';
import { historyAsHeard } from '../speech.ts';
import { computeLightSources } from '../combat/runtime/environment.ts';
import { readNotes, readManifest, calendarOf, listCharacters, loadDungeons, loadEncounters, getCharacter } from '../storage.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { io, campaignRoom, DEBUG_LOG_ROOM, connected, playerSocketIds, playerCharIds, campaignPlayers, activeSessions, dungeonsIn, dungeonOf, registerDungeon, fightOf, fightsIn, registerFight, isDungeonGeneratingFor, isFightGenerating, getStateEngine } from '../state.ts';
import { acEffectsOf } from '@/combat/acEffects.ts';
import { recountPolls } from '../polls.ts';
import { declineTrade } from '../trades.ts';
import { turnPayload } from '../combat/runtime/lifecycle.ts';
import { cinematicState } from '../combat/finishHim.ts';
import { broadcastRoster, isFirstSession } from '../session.ts';
import { conditionsHolder } from '../combat/runtime/statusEffects.ts';
import { trackSightCondition } from '../combat/runtime/invisibility.ts';
import { chatHistoryFor, getPartyGroups, setTrackLocations } from '../partyGroups.ts';
import type { JoinContext } from './context.ts';
import { logDebug } from '../logger.ts';
import { finishIfReady } from '../downtime.ts';
import { conversationFor } from '@/conversationEvent.ts';
import { questLogUpdate } from '@/quests/questLog.ts';

// Campaigns whose persisted fights have been reloaded into memory this process — see registerJoin.
const restoredFights = new Set<string>();

export function registerJoin(ctx: JoinContext): void {
  const { socket, player, charId, campaignId } = ctx;

  connected.add(player);
  const replaced = playerSocketIds.get(charId);
  playerSocketIds.set(charId, socket.id);
  gmFollow(campaignId, socket.id);
  void gmStateOf(campaignId).then(state => { if (state) socket.emit('gm:state', state); });
  logDebug(`[socket] ${player} connected${replaced ? ' (replacing an older socket)' : ''}`);
  const names = playerCharIds.get(campaignId) ?? new Map<string, string>();
  names.set(player, charId);
  playerCharIds.set(campaignId, names);
  void socket.join([campaignRoom(campaignId), DEBUG_LOG_ROOM]);
  io.to(campaignRoom(campaignId)).emit('players:update', [...connected]);
  const cpl = campaignPlayers.get(campaignId) ?? [];
  if (!cpl.includes(player)) { cpl.push(player); campaignPlayers.set(campaignId, cpl); }

  // As this character heard it: NPC lines in a tongue they don't share stay foreign (speech.ts).
  void chatHistoryFor(campaignId, player).then(async history => {
    const me = await getCharacter(campaignId, charId);
    socket.emit('chat:history', me ? await historyAsHeard(campaignId, me, history) : history);
  });
  void readNotes(campaignId).then(notes => socket.emit('note:history', notes));
  socket.emit('session:state', activeSessions.has(campaignId));
  // The campaign's first session not yet started: the client holds its opening splash screen until it is.
  if (!activeSessions.has(campaignId)) void isFirstSession(campaignId).then(first => socket.emit('session:first', first));
  // An open poll now counts them, and they see it (the client treats poll:update as open-or-refresh).
  void recountPolls(campaignId);
  socket.emit('combat:state', !!fightOf(campaignId, player));
  // Spells holding their AC up from before they (re)joined — a Mage Armor cast an hour ago.
  socket.emit('character:acEffects', { characterId: charId, effects: acEffectsOf(getStateEngine(campaignId), charId) });
  void Promise.all([questLogUpdate(campaignId), readManifest(campaignId)]).then(([log, manifest]) => {
    socket.emit('quest:update', log);
    socket.emit('clock:update', { worldTimeSecs: manifest?.worldTimeSecs ?? 43200, calendar: calendarOf(campaignId, manifest) });
  });

  void broadcastRoster(campaignId);
  // Permadead (or buried) — an old tab can't sneak a finished character back into play. The
  // disconnect handler cleans up the join above as for any other leaver.
  void getCharacter(campaignId, charId).then(char => {
    if (char?.deathState !== 'permadead' && char?.deathState !== 'buried') return;
    socket.emit('session:kicked');
    socket.disconnect();
  });

  // Restores dungeon + combat state for a reconnecting player. Prefers in-memory state (may
  // have reveals/moves not yet flushed to disk) but falls back to disk — needed because a
  // server restart (e.g. resuming a session a week later) wipes combatState/encounters/dungeons,
  // even though everything relevant was persisted via saveEncounter/saveDungeon as it happened.
  void (async () => {
    // A server restart wipes the in-memory registries — everything was persisted as it happened
    // (saveDungeon/saveEncounter), so reload the campaign's maps once, the first time anyone rejoins.
    if (!dungeonsIn(campaignId).length) {
      const loaded = await loadDungeons(campaignId);
      const groups = await getPartyGroups(campaignId);
      const real = loaded.filter(d => !d.arena);
      // A save from before per-group locations (or a dungeon-crawl campaign) has exactly one
      // dungeon and the whole party inside it.
      if (!groups.locations && real.length === 1) {
        registerDungeon(campaignId, real[0]!);
        await setTrackLocations(campaignId, null, real[0]!.id);
      } else {
        // Only what's actually in play: the maps groups are currently standing in, plus arenas for
        // any live fight. The rest stay on disk — dungeons are kept after the party leaves so they
        // can be re-entered, so loading every one would grow this with visit history rather than
        // with what's active. reopenStoredDungeon (effects.ts) registers one on demand.
        const occupied = new Set(Object.values(groups.locations ?? {}));
        for (const d of loaded) if (d.arena || occupied.has(d.id)) registerDungeon(campaignId, d);
      }
    }

    // Only the map this player is standing on — another group's dungeon isn't theirs to see.
    const dungeon = dungeonOf(campaignId, player);
    if (dungeon) {
      // Rebuild lightSources from scratch on (re)connect — the in-memory dungeon may be freshly
      // loaded from disk (server restart) with no idea who's holding a lit torch or glowing from a spell.
      dungeon.lightSources = await computeLightSources(campaignId);
      // Same for the sky: a dungeon saved before daylight existed (a saved adventure) or at another hour
      // would sit at its enclosed light until the clock next moved (Castle Black 2026-10-19).
      dungeon.daylight = daylightAt((await readManifest(campaignId))?.worldTimeSecs ?? 43200);
      broadcastDungeon(campaignId, dungeon, socket);
      Object.entries(dungeon.positions ?? {}).forEach(([tokenId, pos]) => socket.emit('token:moved', { tokenId, ...pos, teleport: true }));
    }
    // After the dungeon is registered: the conversation portrait reads the NPC's face off it.
    const conversation = await conversationFor(campaignId, player);
    if (conversation) socket.emit('npc:conversation', conversation);

    // Reloading mid-generation would otherwise drop this player onto a live, fully interactive map
    // for the rest of the wait — dungeon:generating was emitted before they disconnected and is
    // never repeated. Replayed after the dungeon broadcast above so it wins: the loading screen is
    // the last word until dungeon:loaded (or dungeon:failed) arrives for real.
    if (isDungeonGeneratingFor(campaignId, trackOf(await getPartyGroups(campaignId), player))) {
      socket.emit('dungeon:generating');
    }

    // A server restart wipes the in-memory fight registry — every fight was persisted as it
    // happened (saveEncounter), so reload them all once, the first time anyone rejoins.
    if (!restoredFights.has(campaignId)) {
      restoredFights.add(campaignId);
      if (!fightsIn(campaignId).length) {
        const everyone = (await listCharacters(campaignId)).map(c => c.name);
        for (const saved of await loadEncounters(campaignId)) {
          if (!saved.enemies.length || saved.allEnemiesOut()) continue;
          // A legacy single-fight save doesn't record who was in it — back then, everyone was.
          if (!saved.pendingPlayerNames.length) saved.pendingPlayerNames = everyone;
          saved.enemiesReady = true;
          registerFight(campaignId, saved);
        }
      }
    }

    // Only this player's own fight — another group's battle elsewhere isn't theirs to see.
    const encounter = fightOf(campaignId, player);
    const active = !!encounter;
    if (active) socket.emit('combat:state', true); // corrects the optimistic `false` sent above

    if (active && encounter) {
      // Enemies are still being generated — emitting encounter:ready here with the (empty) roster
      // would dismiss this player's loading screen and leave them in an arena with nothing in it
      // until generation lands. Send the generating signal instead; the real encounter:ready is
      // broadcast to the whole fight when it completes.
      if (isFightGenerating(encounter.id)) socket.emit('encounter:generating');
      else socket.emit('encounter:ready', encounter.enemies
        .filter(p => p.creature)
        .map(p => p.creature!.toStatBlock()));


      // Down/dead flags are otherwise only set by live events, so a refresh would show them upright.
      socket.emit('combat:downed:sync', {
        downNames: encounter.teams.flatMap(t => t.participants).filter(p => p.isPlayer && p.currentHp <= 0 && !p.isDead()).map(p => p.name),
        deadNames: encounter.teams.flatMap(t => t.participants).filter(p => p.isPlayer && p.isDead()).map(p => p.name),
        deadCreatureIds: encounter.teams.flatMap(t => t.participants).filter(p => !p.isPlayer && p.isDead() && p.id !== encounter.cinematic?.bossId).map(p => p.id), // a boss mid-finale isn't shown dead yet
        players: encounter.teams.flatMap(t => t.participants).filter(p => p.isPlayer).map(p => ({ id: p.id, name: p.name, currentHp: p.currentHp, maxHp: p.maxHp, tempHp: p.tempHp })),
      });

      const me = encounter.findParticipant(charId);
      if (me) socket.emit('combat:player:resources', { characterId: me.id, actionsRemaining: me.actionsRemaining, bonusActionsRemaining: me.bonusActionsRemaining, reactionsRemaining: me.reactionsRemaining, activeEffects: me.activeEffects });

      if (encounter.turnOrder.length) {
        socket.emit('combat:turn:order', encounter.turnOrder.map(p => p.toTurnOrderEntry()));
        const actor = encounter.currentActor;
        // resync: client keeps its own movement/buffs state instead of refilling as for a fresh turn.
        if (encounter.cinematic) {
          // Rejoining mid boss finale: still nobody's turn, and the journal knows who's being asked.
          socket.emit('combat:turn', { actorId: '', actorName: '', resync: true });
          socket.emit('combat:cinematic', cinematicState(encounter));
        } else if (actor) socket.emit('combat:turn', { ...turnPayload(campaignId, actor), resync: true, ...(actor.movementRemainingFt !== undefined ? { movementRemainingFt: actor.movementRemainingFt } : {}) });
        for (const p of encounter.turnOrder) if (p.elevationFt) socket.emit('combat:elevation:update', { targetId: p.id, elevationFt: p.elevationFt });

        // Re-sync any concentration badges a reconnecting client would otherwise have missed
        // (combat:concentration only fires at the moment it starts/breaks).
        for (const p of encounter.turnOrder) {
          const holder = await conditionsHolder(campaignId, p.id);
          const link = holder?.conditions?.find(c => c.name === 'Concentrating')?.concentration;
          if (link) socket.emit('combat:concentration', { targetId: p.id, targetName: p.name, spellName: link.spellName });
        }
      }
    }

    // combat:invisible only fires when the condition changes: tell a (re)joining client who is invisible already.
    for (const c of await listCharacters(campaignId)) {
      for (const name of ['Invisible', 'Blinded']) trackSightCondition(campaignId, c.id, name, !!c.conditions?.some(x => x.name === name));
      if (c.conditions?.some(x => x.name === 'Invisible')) socket.emit('combat:invisible', { targetId: c.id, targetName: c.name, active: true });
      // Concentration started out of a fight too (combat:concentration only fires when it starts or breaks).
      const link = c.conditions?.find(x => x.name === 'Concentrating')?.concentration;
      if (link) socket.emit('combat:concentration', { targetId: c.id, targetName: c.name, spellName: link.spellName });
    }
    for (const p of encounter?.enemies ?? []) {
      if (p.creature?.conditions.some(x => x.name === 'Invisible')) socket.emit('combat:invisible', { targetId: p.id, targetName: p.name, active: true });
    }
  })();
}

export function registerDisconnectHandler(ctx: JoinContext): void {
  const { socket, player, charId, campaignId } = ctx;
  socket.on('disconnect', reason => {
    // A reconnect registers the new socket before the old one's disconnect lands — only the socket
    // the map still points at may clear it, or every later toast/inventory emit goes to nobody.
    const current = playerSocketIds.get(charId) === socket.id;
    logDebug(`[socket] ${player} disconnected (${reason})${current ? '' : ' — stale socket, newer one kept'}`);
    if (!current) return;
    connected.delete(player);
    playerSocketIds.delete(charId);
    io.to(campaignRoom(campaignId)).emit('players:update', [...connected]);
    // Removing this player may have been the last thing an open poll (the rest vote among them) was waiting on.
    void recountPolls(campaignId);
    void declineTrade(campaignId, charId, 'left');
    void finishIfReady(campaignId); // an open downtime day may have been waiting only on them
  });
}
