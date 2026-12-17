import type { DungeonEntity, EnemyStatBlock, RollBreakdown } from 'shared';
import { daylightAt } from 'shared';
import { randomUUID } from 'crypto';
import { saveDungeon, saveEncounter, getConfig, listCharacters, readNemeses, readManifest, getWorldMeta, saveLocationArena } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { generateEncounterEnemies, DEFAULT_ENEMY_SIDE } from '../session-processor/imagePrompts.ts';
import { placeArenaEnemies, applyArenaTerrain, furnishArena, chainClosure } from './index.ts';
import { generateCreaturePortraits } from './creaturePortraits.ts';
import { reacting } from './events.ts';
import { Encounter, Participant } from '../domain/encounter.ts';
import { Creature } from '../domain/creature.ts';
import { logDebug, logError, timed } from '../logger.ts';
import { dungeonOf, fightDungeon, COMBAT_CHAIN_RADIUS, campaignPlayers, connected, fightOf, registerFight, toFight, toDungeonOf, markFightGenerating, availableNemeses } from '../state.ts';
import { addToTurnOrder, rollPlayerInitiatives, rollEnemyInitiatives, syncFight } from '../combat/runtime/lifecycle.ts';
import { postChat, readChatContext } from '../partyGroups.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { bossesReady, groupOf } from './bossBuild.ts';
import { fightEncounters } from './encounterBuild.ts';
import { openArena, assignSides } from './runtime.ts';

export async function appendChatLogAndBroadcast(cid: string, characterName: string, text: string, breakdown?: RollBreakdown): Promise<void> {
  await postChat(cid, { text, senderName: 'System', timestamp: Date.now(), breakdown }, [characterName]);
}

/** World-map combat (DM's COMBAT_INIT): generates the enemies for `encounter`, whose players are already in it. */
export async function generateAndBroadcastEnemies(campaignId: string, encounter: Encounter, combatants: string[] = []): Promise<void> {
  try {
    // cid passed deliberately: at this point players are still pending (initiative hasn't rolled),
    // and without it this event — the one the loading screen waits on — reaches nobody.
    toFight(encounter, campaignId).emit('encounter:generating');
    markFightGenerating(encounter.id, true);
    const config = await getConfig();
    if (!hasFeatureProvider(config, 'encounterGeneration')) console.warn('[encounter] no combat models configured, using fallback');
    const adapter = getFeatureProvider(config, 'encounterGeneration');

    const [messages, characters, nemeses, manifest] = await Promise.all([
      readChatContext(campaignId, encounter.players.map(p => p.id)),
      listCharacters(campaignId),
      readNemeses(campaignId),
      readManifest(campaignId),
    ]);

    const sessionsPlayed = manifest?.sessionsPlayed ?? 0;
    const characterNames = characters.map(c => c.name);
    const freeNemeses = availableNemeses(nemeses, sessionsPlayed, characterNames);

    const worldMeta = await getWorldMeta(campaignId);
    const started = Date.now();
    const { enemies: statBlocks, terrain } = await timed('encounter: enemies + terrain call', generateEncounterEnemies(messages, characters, adapter, freeNemeses, combatants, worldMeta?.genre));

    // The fight was resolved while the model was still thinking. endCombat's own combat:state:false
    // normally brings the loading screen down, but emit the explicit release too rather than
    // depending on that ordering — this is the one path where nobody is left to send anything else.
    if (encounter.ended) { toFight(encounter, campaignId).emit('encounter:failed'); return; }

    // Assign a fresh UUID per combat slot so duplicate-name enemies have unique IDs
    const uniqueStatBlocks = statBlocks.map(sb => ({ ...sb, id: randomUUID() }));

    const enemyTeam = encounter.team(DEFAULT_ENEMY_SIDE.id, DEFAULT_ENEMY_SIDE.name);
    for (const sb of uniqueStatBlocks) {
      const creature = Creature.from(sb);
      enemyTeam.addParticipant(new Participant({
        id: creature.id,
        name: creature.name,
        initiative: 0,
        isPlayer: false,
        teamId: DEFAULT_ENEMY_SIDE.id,
        creature,
      }));
    }

    // The arena was put on screen the moment the fight started (see openArena) — the enemies just
    // took a model call to arrive. Place them on it now. A fight with no arena at all (shouldn't
    // happen) gets one here rather than being left mapless.
    const arena = fightDungeon(campaignId, encounter) ?? openArena(campaignId, encounter);
    // A reopened location arena already has its floor art and props (only applyArenaTerrain sets
    // tilesetSlug on a fresh one), so it skips both and keeps the layout the party saw last time.
    const reused = !!arena.tilesetSlug;
    if (arena.arena) {
      for (const entity of placeArenaEnemies(arena, uniqueStatBlocks)) {
        toDungeonOf(campaignId, entity.id).emit('token:moved', { tokenId: entity.id, gx: entity.x, gy: entity.y });
      }
    }

    // Everything the fight needs, all at once and all awaited: sides, portraits, floor art and
    // furniture. The loading screen comes down on encounter:ready below, so nothing may still be
    // generating when it fires — the party enters a finished arena, never one that fills in around
    // them. Furnishing is the dungeon pipeline (furnishArena): its Prop Selection / Room Layout models,
    // falling back to the dungeon model.
    const furnishAdapter = hasFeatureProvider(config, 'dungeonGeneration', 'encounters') ? getFeatureProvider(config, 'dungeonGeneration', 'encounters') : adapter;
    await Promise.all([
      timed('encounter: side assignment', assignSides(campaignId, encounter, uniqueStatBlocks, encounter.players.map(p => p.id))),
      ...(arena.arena ? [
        timed('encounter: portraits', generateCreaturePortraits(arena.entities, config, worldMeta?.genre)),
        terrain && !reused ? timed('encounter: floor tiles', applyArenaTerrain(arena, terrain, config, worldMeta?.genre)) : Promise.resolve(),
        // A furnishing failure costs the arena its props, never the fight.
        terrain && !reused ? timed('encounter: furnishing (total)', furnishArena(arena, terrain, encounter.players.length, config, furnishAdapter, 'encounters', worldMeta?.genre)).catch(err => logError('dungeon/runtime:furnishArena', err)) : Promise.resolve(),
      ] : []),
    ]);

    encounter.expectedParticipantCount += uniqueStatBlocks.length;
    await saveEncounter(campaignId, encounter);
    if (arena.arena) {
      // Open and windowed arenas follow the sky like a dungeon's rooms (applyArenaTerrain set the exposure).
      arena.daylight = daylightAt(manifest?.worldTimeSecs ?? 43200);
      await saveDungeon(campaignId, arena);
      if (!reused && arena.arenaLocation && arena.tilesetSlug) await saveLocationArena(campaignId, arena.arenaLocation, arena);
      broadcastDungeon(campaignId, arena);
    }

    // Emitted LAST, after the arena has its enemies, portraits, floor art and props and has been
    // rebroadcast — this is the event the loading screen comes down on, so anything still missing
    // when it fires is something the party watches pop in on a bare map. It used to fire straight
    // after the stat blocks came back, i.e. before placeArenaEnemies and before applyArenaTerrain
    // had even been called.
    toFight(encounter).emit('encounter:ready', uniqueStatBlocks);
    logDebug(`encounter: ready — ${((Date.now() - started) / 1000).toFixed(1)}s from the enemies call to the loading screen coming down`);
    console.log('[encounter] ready:', statBlocks.map(e => `${e.name} (CR ${e.cr})`).join(', '));

    if (!encounter.ended) rollEnemyInitiatives(campaignId, encounter);
  } catch (err) {
    logError('index:generateAndBroadcastEnemies', err);
    // Releases the loading screen and the input lockout behind it — encounter:ready is never
    // coming. The fight itself stays open (players are already in it); it just has no generated
    // enemies, which the DM can still resolve narratively.
    toFight(encounter, campaignId).emit('encounter:failed');
  } finally {
    // finally, not per-branch: covers the success path, the throw, and the ended-early return, so a
    // reconnecting player is never shown a loading screen for a generation that is already over.
    markFightGenerating(encounter.id, false);
  }
}

// Starts combat straight from dungeon-placed creatures (their stat blocks generated at dungeon-gen time, or bought for
// the party at session start) — same shape as combat_init/generateAndBroadcastEnemies, minus the LLM calls
// and map regeneration, since the dungeon map stays as-is.
export async function startDungeonCombat(cid: string, triggerEntities: DungeonEntity[], triggeredBy: string): Promise<void> {
  // A boss in it still being built for them is finished first (dungeon/bossBuild.ts); whoever set the same fight off
  // meanwhile stands down once it has begun without them needing to.
  const dungeon = dungeonOf(cid, triggeredBy);
  if (dungeon && await bossesReady(cid, dungeon, triggerEntities, triggeredBy) && triggerEntities.every(e => fightOf(cid, e.id))) return;
  // Its room's fight refitted for the group that walked into it, then marked fought for good (dungeon/encounterBuild.ts).
  if (dungeon && fightEncounters(dungeon, triggerEntities, (await groupOf(cid, triggeredBy)).party)) await saveDungeon(cid, dungeon);
  // Started from a Director run or a turn's tags, the fight's own facts (a boss down) still wake the Director.
  return reacting.exit(() => beginDungeonCombat(cid, triggerEntities, triggeredBy));
}
async function beginDungeonCombat(cid: string, triggerEntities: DungeonEntity[], triggeredBy: string): Promise<void> {
  if (fightOf(cid, triggeredBy)) return;
  const fight = Encounter.empty(cid);
  registerFight(cid, fight);

  // Everyone in it is claimed synchronously, before the first await, so a second move racing this
  // one can't start a parallel fight over the same creatures or players.
  // id = the originating DungeonEntity's id, not a fresh one — keeps the combat participant and the
  // dungeon entity as the same row, so a post-combat victory can trace kills back to remove them.
  const triggered = triggerEntities.filter((e): e is DungeonEntity & { statBlock: EnemyStatBlock } => !!e.statBlock && !fightOf(cid, e.id));
  const uniqueStatBlocks = triggered.map(e => ({ ...e.statBlock, id: e.id }));
  const enemyTeam = fight.team(DEFAULT_ENEMY_SIDE.id, DEFAULT_ENEMY_SIDE.name);
  for (const sb of uniqueStatBlocks) {
    const creature = Creature.from(sb);
    enemyTeam.addParticipant(new Participant({
      id: creature.id,
      name: creature.name,
      initiative: 0,
      isPlayer: false,
      teamId: DEFAULT_ENEMY_SIDE.id,
      creature,
    }));
  }
  fight.expectedParticipantCount += uniqueStatBlocks.length;

  // Not everyone online — whoever triggered it, plus anyone not already fighting who's chained to
  // them or to the creatures they aggroed (COMBAT_CHAIN_RADIUS + sight). Everyone else joins later
  // if they close the chain.
  const dungeon = dungeonOf(cid, triggeredBy);
  const livePositions = dungeon?.positions ?? {};
  const seeds = [livePositions[triggeredBy], ...triggered.map(e => ({ gx: e.x, gy: e.y }))].filter((p): p is { gx: number; gy: number } => !!p);
  const candidates = Object.fromEntries((campaignPlayers.get(cid) ?? []).flatMap(name => {
    const pos = livePositions[name];
    return pos && name !== triggeredBy && connected.has(name) && !fightOf(cid, name) ? [[name, pos] as const] : [];
  }));
  const fighters = [triggeredBy, ...(dungeon ? chainClosure(dungeon, seeds, candidates, COMBAT_CHAIN_RADIUS) : Object.keys(candidates))];
  fight.pendingPlayerNames.push(...fighters);

  for (const e of triggered) {
    livePositions[e.id] = { gx: e.x, gy: e.y };
    toDungeonOf(cid, e.id).emit('token:moved', { tokenId: e.id, gx: e.x, gy: e.y });
  }
  console.log('[dungeon] combat triggered:', uniqueStatBlocks.map(e => `${e.name} (CR ${e.cr})`).join(', '), '— fighters:', fighters.join(', '));
  // Loading screen up NOW, not once sides and initiative are settled — assignSides can still be a model
  // call for creatures saved before sides existed, and until combat:state arrived the fighters could keep walking,
  // only to be snapped back when the fight opened. The overlay covers the map, and token:move
  // refuses moves until the turn order exists (socketHandlers/combat.ts).
  toFight(fight, cid).emit('combat:state', true);

  const [chars] = await Promise.all([listCharacters(cid), assignSides(cid, fight, uniqueStatBlocks, fighters)]);
  if (fight.ended) return;
  await rollPlayerInitiatives(cid, fight, chars, fighters);
  syncFight(fight);
  await saveEncounter(cid, fight);
  rollEnemyInitiatives(cid, fight);
}

// Mid-fight version of startDungeonCombat: splices newly-aggro'd creatures into the running
// encounter — rolls initiative, doesn't touch whose turn it currently is (addToTurnOrder re-anchors
// the current actor), and re-broadcasts the full enemy list so their tokens render.
export function joinReinforcements(cid: string, encounter: Encounter, triggerEntities: DungeonEntity[]): void {
  const joined = triggerEntities.filter((e): e is DungeonEntity & { statBlock: EnemyStatBlock } => !!e.statBlock && !fightOf(cid, e.id));
  const statBlocks = joined.map(e => ({ ...e.statBlock, id: e.id }));
  const entries = statBlocks.map(sb => encounter.spawnEnemy(sb));

  addToTurnOrder(cid, encounter, entries);
  // A newcomer with a generated side is on it before this returns; an older block settles a beat later.
  void assignSides(cid, encounter, statBlocks, encounter.players.map(p => p.id));

  toFight(encounter).emit('encounter:ready', encounter.enemies.filter(p => p.creature).map(p => p.creature!.toStatBlock()));

  const positions = fightDungeon(cid, encounter)?.positions ?? {};
  for (const e of joined) {
    positions[e.id] = { gx: e.x, gy: e.y };
    toDungeonOf(cid, e.id).emit('token:moved', { tokenId: e.id, gx: e.x, gy: e.y });
  }

  for (const e of joined) {
    void postChat(cid, { text: `${e.name} joins the fight!`, senderName: 'Combat', timestamp: Date.now(), voiceAs: 'combatVoice' }, [e.id]);
  }
}
