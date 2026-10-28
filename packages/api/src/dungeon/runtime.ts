import type { Character, Dungeon, DungeonEntity, DungeonRoom, EnemyStatBlock, RollBreakdown, RollModifier } from 'shared';
import { hasLineOfSight, closedDoorCells, toolProficient } from 'shared';
import { randomUUID } from 'crypto';
import { saveDungeon, saveEncounter, getConfig, listCharacters, updateCharacter, getCharacter, readNemeses, readManifest, getWorldMeta, saveLocationArena } from '../storage.ts';
import { rollD20, withModifiers, dexLine, exhaustionLine } from '../combat/dice.ts';
import { conditionModeSources } from '../combat/conditions/rollModeFor.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { generateEncounterEnemies, assignCombatTeams, sideNamed, DEFAULT_ENEMY_SIDE, type CombatSide } from '../session-processor/imagePrompts.ts';
import { generateEncounterDungeon, placeArenaEnemies, applyArenaTerrain, furnishArena, roomAt, chainClosure } from './index.ts';
import { generateCreaturePortraits } from './creaturePortraits.ts';
import { pendingOf, fallbackRoomText, addRoomDetail, onPartySide, creatureStance, spotlightOf, capWords, roomLayout, VDM_WORDS, type SearchFind } from './narrateEvents.ts';
import { dungeonEvents, reacting } from './events.ts';
import { Encounter, Participant, PLAYERS_TEAM_ID } from '../domain/encounter.ts';
import { Creature } from '../domain/creature.ts';
import { logDebug, logError, timed } from '../logger.ts';
import { io, campaignRoom, positionsOf, dungeonOf, occupantsOf, fightDungeon, registerDungeon, toDungeon, PLAYER_SIGHT_RADIUS, ENEMY_AGGRO_RADIUS, COMBAT_CHAIN_RADIUS, campaignPlayers, connected, fightOf, registerFight, toFight, toDungeonOf, markFightGenerating, availableNemeses, playerSocketIds } from '../state.ts';
import { addToTurnOrder, rollPlayerInitiatives, rollEnemyInitiatives, resolveFightChains, syncFight } from '../combat/runtime/lifecycle.ts';
import { checkTrapAt } from '../combat/runtime/traps.ts';
import { recordFact, sameItem } from './facts.ts';
import { claimTurnTime, newClockTurn } from '../effects.ts';
import { noteFightOver } from './pacing.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { audienceTracks, postChat, readChatContext, sceneFor, toTracks, updateScene } from '../partyGroups.ts';
import { clampHostility, holdingTalker, hostilityOf, household, judgeHostility, talkerContext, HOSTILITY_LEAVE_MAX, HOSTILITY_MAX, type HostilityJudgement } from './hostility.ts';
import type { StoryProviderAdapter } from '../providers/index.ts';
import type { GroupColor } from 'shared';
import { broadcastDungeon } from '../dungeon/index.ts';
import { bossClueFound, bossesReady, buildBossesNear } from './bossBuild.ts';

// Live cell positions of every participant currently in the fight — players keyed by name,
// everyone else (creatures, allies) keyed by id, matching Dungeon.positions' own convention.
function combatantPositions(cid: string, encounter: Encounter): { gx: number; gy: number }[] {
  const positions = fightDungeon(cid, encounter)?.positions ?? {};
  return encounter.turnOrder
    .map(p => positions[p.isPlayer ? p.name : p.id])
    .filter((pos): pos is { gx: number; gy: number } => !!pos);
}

// Runs on every player token move while a dungeon is loaded: reveals creatures within sight,
// fires room_entered when a room with untold details (or a first-time description) is stepped into, merges/joins fights by the chain rule,
// and either starts a new fight (the mover isn't in one — even if another group is fighting
// elsewhere) or pulls newly-aggro'd creatures into the mover's own fight when one comes within
// aggro radius of ANY of its live combatants — not just the player who moved, so a creature lurking
// near an already-engaged ally or enemy still gets pulled in even though it's out of range of
// whoever happened to trigger this check.
export async function checkDungeonProximity(cid: string, gx: number, gy: number, characterName: string): Promise<void> {
  const dungeon = dungeonOf(cid, characterName);
  if (!dungeon) return;
  // Near enough its room, a boss starts being built for this group, in the background (dungeon/bossBuild.ts).
  void buildBossesNear(cid, dungeon, characterName, gx, gy);
  // Chain first: stepping within range of a fight joins it, rather than starting a second one beside it.
  await resolveFightChains(cid);
  const encounter = fightOf(cid, characterName);
  // The entrance room is the placement safe zone (see placer.ts's isEntranceRoom) — nothing hostile
  // spawns inside it, but a creature can still be placed just past its threshold. Without this, that
  // creature's aggro radius could still reach in and ambush a party that hasn't even left the room
  // yet. A position still standing in the entrance can't trigger aggro; once it steps out, normal
  // detection applies immediately, even right at the doorway.
  const aggroSources = (encounter ? combatantPositions(cid, encounter) : [{ gx, gy }])
    .filter(pos => roomAt(dungeon, pos.gx, pos.gy)?.role !== 'entrance');

  let changed = false;
  const aggro: DungeonEntity[] = [];
  // A shut, opaque door blocks discovery/aggro sight the same as a wall — computed once per call
  // rather than per entity, since it doesn't change mid-loop.
  const blocked = closedDoorCells(dungeon);

  const room = roomAt(dungeon, gx, gy);
  // Recorded once per room per player (facts.ts) — a beat or milestone that names this room is met whenever it opens.
  if (room) void recordFact(cid, dungeon, { kind: 'room_entered', roomId: room.id, by: characterName });

  await checkTrapAt(cid, gx, gy, characterName, characterName, true);

  for (const entity of dungeon.entities) {
    if (entity.type !== 'creature') continue;
    if (fightOf(cid, entity.id)) continue; // already in a fight — this one or another group's
    // Discovery (fog of war) stays scoped to what the moving player themself can actually see.
    const dist = Math.max(Math.abs(gx - entity.x), Math.abs(gy - entity.y));
    const seen = dist <= PLAYER_SIGHT_RADIUS && hasLineOfSight(dungeon.cells, gx, gy, entity.x, entity.y, blocked);
    if (!entity.discovered && seen) {
      entity.discovered = true;
      changed = true;
      void recordFact(cid, dungeon, { kind: 'entity_discovered', entityId: entity.id });
    }

    if (startsFights(entity, dungeon) && aggroSources.some(pos => inAggroReach(dungeon, pos, entity, blocked))) aggro.push(entity);
  }

  // Walking out of a talk with one who can turn (Max): any PC of the group stepping out of its room — a doorway counts.
  // Above HOSTILITY_LEAVE_MAX its hostility goes to 20 and the ordinary aggro takes it from there (it and its household
  // attack whoever they can reach); at or below it the talk just ends (session.ts closes it on talk_left).
  const talk = encounter ? undefined : await conversationOf(cid, [characterName]);
  const talker = talk ? holdingTalker(dungeon, talk.npc) : undefined;
  if (talker && !fightOf(cid, talker.id) && roomAt(dungeon, gx, gy)?.id !== roomAt(dungeon, talker.x, talker.y)?.id) {
    const fought = hostilityOf(dungeon, talker) > HOSTILITY_LEAVE_MAX;
    if (fought) {
      for (const e of turnOn(cid, dungeon, talker)) if (!aggro.includes(e) && inAggroReach(dungeon, { gx, gy }, e, blocked)) aggro.push(e);
      changed = true;
    }
    dungeonEvents.emit('talk_left', { cid, by: characterName, npc: talker.name, fought });
  }

  // Room text waits out a fight — the mover's own, or the one this step is about to start — so walking
  // into a room mid-fight doesn't break the fight's flow. It's told once the fight is over (fight_over
  // below), or on the first step after any other ending.
  if (room && !encounter && !aggro.length) {
    // Walking into another room takes a minute of in-world time, once for the party: one stepping in after another
    // already stands there costs nothing more. A fight's rounds count its own time.
    const was = lastRoom.get(`${cid}:${characterName}`);
    const walkedIn = was !== undefined && was !== room.id
      && !Object.entries(dungeon.positions ?? {}).some(([who, p]) => who !== characterName && roomAt(dungeon, p.gx, p.gy)?.id === room.id);
    if (tellRoom(cid, dungeon, characterName, room)) changed = true;
    if (walkedIn) { newClockTurn(cid); await claimTurnTime(cid, ROOM_ENTRY_SECS, 'measured'); }
  }

  // Out of a fight, one who talks first and sees this PC come into its room speaks — once.
  const hailer = !encounter && !aggro.length ? hailing(dungeon, { gx, gy }, blocked) : undefined;
  if (hailer) { hailer.hailedBy = characterName; changed = true; }

  if (changed) {
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }
  if (hailer) dungeonEvents.emit('talker_hails', { cid, dungeon, entity: hailer, by: characterName });
  if (!aggro.length) return;
  if (encounter) joinReinforcements(cid, encounter, aggro);
  else await startDungeonCombat(cid, aggro, characterName);
}

/** The talk the group of `players` is in, if any (TrackScene.conversation). */
export async function conversationOf(cid: string, players: string[], tracks?: GroupColor[] | null) {
  const manifest = await readManifest(cid);
  return manifest ? (await sceneFor(cid, manifest, tracks === undefined ? await audienceTracks(cid, players) : tracks)).conversation : undefined;
}

/** The talker turns, and its household with it: everyone who fights at its side now. */
export function turnOn(cid: string, dungeon: Dungeon, talker: DungeonEntity): DungeonEntity[] {
  const fighters = [talker, ...household(dungeon, talker)];
  turnHostile(cid, dungeon, talker);
  return fighters;
}

export interface ConversationTurn extends HostilityJudgement { npc: string; before: number; meter: number; turned: boolean }

/**
 * One line said in a talk with one who can turn: it's judged (always a figure), the meter moves, and at HOSTILITY_MAX
 * the talker and its household start the fight against `speaker` — deterministically, the engine's call not a model's.
 * Null when the group isn't in such a talk (or the judgement call itself failed).
 */
/** How a line moves the hostility of the talker the group is talking with — the judge call (dungeon/hostility.ts), run
 * alongside the action classifier (session.ts; one bundled call cost more and scored calming worse —
 * experiments/talks-first/cost.ts). Null when the group isn't in such a talk, or the call failed. */
export async function scoreTalkLine(cid: string, dungeon: Dungeon, tracks: GroupColor[] | null, speaker: string, said: string, recent: string[], provider: StoryProviderAdapter): Promise<HostilityJudgement | null> {
  const talk = await conversationOf(cid, [speaker], tracks);
  const talker = talk ? holdingTalker(dungeon, talk.npc) : undefined;
  if (!talker || fightOf(cid, talker.id)) return null;
  return judgeHostility(provider, cid, { ...await talkerContext(cid, dungeon, talker), speaker, said, recent });
}

/** Applies a scored line (scoreTalkLine — judged here if it isn't given). */
export async function conversationTurn(cid: string, dungeon: Dungeon, tracks: GroupColor[] | null, speaker: string, said: string, recent: string[], provider: StoryProviderAdapter, scored?: HostilityJudgement | null): Promise<ConversationTurn | null> {
  const talk = await conversationOf(cid, [speaker], tracks);
  const talker = talk ? holdingTalker(dungeon, talk.npc) : undefined;
  if (!talker || fightOf(cid, talker.id)) return null;
  const before = hostilityOf(dungeon, talker);
  const judged = scored ?? await judgeHostility(provider, cid, { ...await talkerContext(cid, dungeon, talker), speaker, said, recent });
  if (!judged) return null;
  const meter = clampHostility(before + judged.delta);
  talker.hostility = meter;
  await saveDungeon(cid, dungeon);
  logDebug(`[hostility] ${talker.name}: ${before} ${judged.delta >= 0 ? '+' : ''}${judged.delta} → ${meter} (${speaker}: "${said.slice(0, 80)}" — ${judged.category ? `${judged.category}: ` : ''}${judged.why})`);
  if (meter < HOSTILITY_MAX) return { ...judged, npc: talker.name, before, meter, turned: false };
  // At 20 it attacks like anything else — the ordinary aggro reach, from the one who pushed it there — and its
  // household with it.
  const fighters = turnOn(cid, dungeon, talker);
  const at = dungeon.positions?.[speaker];
  const reached = at ? fighters.filter(e => inAggroReach(dungeon, at, e, closedDoorCells(dungeon))) : [];
  if (reached.length) await startDungeonCombat(cid, reached, speaker);
  else await checkSpawnAggro(cid, dungeon, fighters);
  return { ...judged, npc: talker.name, before, meter, turned: true };
}

/** The talk is over: its hostility goes to 20 — it attacks on sight from now on, and its household with it. */
export function turnHostile(cid: string, dungeon: Dungeon, e: DungeonEntity): void {
  e.hostility = HOSTILITY_MAX;
  void recordFact(cid, dungeon, { kind: 'creature_stance', entityId: e.id, stance: 'hostile' });
}

/** One that talks first (meets "talks"), not on the party's side and not yet heard from, in the same room as `pos`
 * with a clear line of sight — the boss in his hall when a PC walks in. */
export function hailing(dungeon: Dungeon, pos: { gx: number; gy: number }, blocked: Set<string>, fighting: (id: string) => boolean = () => false): DungeonEntity | undefined {
  const room = roomAt(dungeon, pos.gx, pos.gy);
  if (!room) return undefined;
  return dungeon.entities.find(e => e.type === 'creature' && e.statBlock?.meets === 'talks' && !e.hailedBy && !onPartySide(e) && !fighting(e.id) && hostilityOf(dungeon, e) < HOSTILITY_MAX &&
    roomAt(dungeon, e.x, e.y)?.id === room.id && hasLineOfSight(dungeon.cells, pos.gx, pos.gy, e.x, e.y, blocked));
}

/** Attacks the party on sight: not on their side, and hostile to the full (20 — dungeon/hostility.ts). A talker below 20
 * and its household (which reads its value) hold. */
export const startsFights = (entity: DungeonEntity, dungeon: Dungeon): boolean =>
  !onPartySide(entity) && hostilityOf(dungeon, entity) >= HOSTILITY_MAX;

/** Within a creature's aggro radius with a clear line of sight — a shut door blocks it like a wall. */
function inAggroReach(dungeon: Dungeon, pos: { gx: number; gy: number }, entity: DungeonEntity, blocked: Set<string>): boolean {
  return Math.max(Math.abs(pos.gx - entity.x), Math.abs(pos.gy - entity.y)) <= ENEMY_AGGRO_RADIUS &&
    hasLineOfSight(dungeon.cells, pos.gx, pos.gy, entity.x, entity.y, blocked);
}

// A creature arriving with a quest stage gets the same checks a player's step runs: anyone who can
// see it discovers it, and anyone in its aggro reach (outside the entrance room) is attacked — joining
// the fight they're already in, or starting one. Without this a boss spawning beside the party stood
// idle until somebody moved.
dungeonEvents.on('creatures_spawned', ({ cid, dungeon, spawned }) => {
  void checkSpawnAggro(cid, dungeon, spawned).catch(err => logError('dungeon/runtime:checkSpawnAggro', err));
});

async function checkSpawnAggro(cid: string, dungeon: Dungeon, spawned: DungeonEntity[]): Promise<void> {
  const blocked = closedDoorCells(dungeon);
  const standing = occupantsOf(cid, dungeon.id)
    .map(name => ({ name, pos: dungeon.positions?.[name] }))
    .filter((o): o is { name: string; pos: { gx: number; gy: number } } => !!o.pos);

  let changed = false;
  for (const entity of spawned) {
    if (entity.discovered) continue;
    const seen = standing.some(({ pos }) =>
      Math.max(Math.abs(pos.gx - entity.x), Math.abs(pos.gy - entity.y)) <= PLAYER_SIGHT_RADIUS &&
      hasLineOfSight(dungeon.cells, pos.gx, pos.gy, entity.x, entity.y, blocked));
    if (!seen) continue;
    entity.discovered = true;
    changed = true;
    void recordFact(cid, dungeon, { kind: 'entity_discovered', entityId: entity.id });
  }
  if (changed) {
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }

  for (const { name, pos } of standing) {
    if (roomAt(dungeon, pos.gx, pos.gy)?.role === 'entrance') continue;
    const aggro = spawned.filter(e => !fightOf(cid, e.id) && startsFights(e, dungeon) && inAggroReach(dungeon, pos, e, blocked));
    // One who talks first, arriving where a PC stands (the Count rising in his hall), speaks.
    const hailer = !aggro.length && !fightOf(cid, name) ? hailing({ ...dungeon, entities: spawned }, pos, blocked, id => !!fightOf(cid, id)) : undefined;
    if (hailer) {
      hailer.hailedBy = name;
      void saveDungeon(cid, dungeon);
      dungeonEvents.emit('talker_hails', { cid, dungeon, entity: hailer, by: name });
    }
    if (!aggro.length) continue;
    const encounter = fightOf(cid, name);
    if (encounter) joinReinforcements(cid, encounter, aggro);
    else await startDungeonCombat(cid, aggro, name);
  }
}

/** Opens an empty combat arena for an open-world fight and puts it on its players' screens right
 * away — the enemies themselves take a model call, and until step 15 the map only appeared once
 * that returned, leaving players in combat mode staring at the map they'd just left. */
export function openArena(cid: string, fight: Encounter, location?: string, saved?: Dungeon | null): Dungeon {
  // A location fought at before reopens its furnished arena (props, floor art) under a fresh id.
  const arena = saved ? { ...structuredClone(saved), id: randomUUID(), positions: {} } : generateEncounterDungeon();
  arena.arena = true;
  if (location) arena.arenaLocation = location;
  // The fight owns its arena — its players stand in it (locationOf) until it's discarded on
  // victory, so two groups can each have their own open-world fight at once.
  fight.arenaId = arena.id;
  registerDungeon(cid, arena);
  void saveDungeon(cid, arena);
  broadcastDungeon(cid, arena);
  return arena;
}

/** Puts creatures joining `fight` on their sides. They joined on the default side; a creature whose
 * generator named its side moves there at once, before the first await, so a newcomer never fights
 * on the wrong side. Only blocks with no side (saved before sides existed) wait on the quick
 * Combat Sides classifier, falling back to the Action Classifier's model, never a reasoning one. */
async function assignSides(cid: string, fight: Encounter, joining: EnemyStatBlock[], contextFor: string[]): Promise<void> {
  const place = (id: string, side: CombatSide) => { const p = fight.findParticipant(id); if (p) fight.moveToTeam(p, side); };
  const sidesIn = () => fight.teams.filter(t => t.id !== PLAYERS_TEAM_ID).map(t => ({ id: t.id, name: t.name }));
  const unsided = joining.filter(sb => !sb.side);
  for (const sb of joining) if (sb.side) place(sb.id, sideNamed(sb.side, sidesIn()));

  if (unsided.length) {
    const waiting = new Set(unsided.map(sb => sb.id));
    const existing = fight.teams
      .filter(t => t.id !== PLAYERS_TEAM_ID)
      .map(t => ({ side: { id: t.id, name: t.name } as CombatSide, members: t.participants.filter(p => !waiting.has(p.id)).map(p => p.name) }))
      .filter(e => e.members.length);
    const [config, recent] = await Promise.all([getConfig(), readChatContext(cid, contextFor)]);
    const adapter = hasFeatureProvider(config, 'combatSides') ? getFeatureProvider(config, 'combatSides')
      : hasFeatureProvider(config, 'actionClassifier') ? getFeatureProvider(config, 'actionClassifier') : undefined;
    const sides = await assignCombatTeams(unsided, existing, recent.slice(-6).map(m => `[${m.senderName}]: ${m.text}`).join('\n'), adapter);
    if (fight.ended) return;
    for (const [id, side] of Object.entries(sides)) place(id, side);
  }
  const sideNames = fight.teams.map(t => t.name);
  if (sideNames.length > 2) console.log(`[combat] sides: ${sideNames.join(' vs ')}`);
  void saveEncounter(cid, fight);
}

// Perception/Investigation checks compare against hideDC for undiscovered loot/traps within sight,
// and against hidden dressing in the room the searcher is standing in.
// Returns what this roll resolved so the caller can narrate it deterministically (see
// narrateEvents.templateSearchResult): a non-empty array of finds, an EMPTY array when a hideDC was
// in play but the roll came up short (a real, templatable miss), or null when nothing
// dungeon-related was in range to resolve against at all — that last case means this roll wasn't a
// dungeon search, so the caller should fall through to the narrator instead of templating.
export async function checkDungeonHiddenReveal(cid: string, characterName: string, total: number): Promise<SearchFind[] | null> {
  const dungeon = dungeonOf(cid, characterName);
  const pos = dungeon?.positions?.[characterName];
  if (!dungeon || !pos) return null;

  let changed = false;
  const found: SearchFind[] = [];
  let nearbyUncleared = false;
  // One search tells at most ~70 words (the VDM cap); what's past that stays hidden for the next search, so a room's
  // finds come out over a few looks instead of one wall (get-famous-or-die-trying 2026-10-26: 160-word search replies).
  let told = 0;
  const fits = (words: number) => { if (found.length && told + words > VDM_WORDS) return false; told += words; return true; };
  const wordsOf = (t: string) => t.split(/\s+/).filter(Boolean).length;
  // Scoped to the room the searcher is standing in — not sight radius/LOS across the whole map,
  // which let a search in one room turn up loot sitting in a room two doors down whenever the
  // corridor between them happened to have clear line of sight.
  const playerRoom = roomAt(dungeon, pos.gx, pos.gy);
  const blocked = closedDoorCells(dungeon);
  for (const entity of dungeon.entities) {
    if (entity.type === 'creature' || entity.discovered || entity.hideDC === undefined) continue;
    const inRange = playerRoom
      ? roomAt(dungeon, entity.x, entity.y)?.id === playerRoom.id
      : Math.max(Math.abs(pos.gx - entity.x), Math.abs(pos.gy - entity.y)) <= 2 && hasLineOfSight(dungeon.cells, pos.gx, pos.gy, entity.x, entity.y, blocked);
    if (!inRange) continue;
    if (total < entity.hideDC || !fits(wordsOf([entity.name, ...(entity.contents ?? [])].join(' ')))) { nearbyUncleared = true; continue; }
    entity.discovered = true;
    changed = true;
    found.push(entity);
    console.log(`[dungeon] ${characterName} notices ${entity.name}`);
    void recordFact(cid, dungeon, { kind: 'entity_discovered', entityId: entity.id });
  }

  // Hidden dressing is text-only — no coordinates, no sprite — so it resolves against the room the
  // searcher occupies rather than sight radius/line of sight the way placed entities do.
  for (const hd of playerRoom?.hiddenDressing ?? []) {
    if (hd.discovered) continue;
    if (total < hd.hideDC || !fits(wordsOf(hd.text))) { nearbyUncleared = true; continue; }
    hd.discovered = true;
    changed = true;
    found.push(hd);
    console.log(`[dungeon] ${characterName} notices: ${hd.text}`);
    // A clue to its boss is a milestone: the boss refitted to the group closing in on it (dungeon/bossBuild.ts).
    if (hd.id.includes('-boss-clue-')) void bossClueFound(cid, dungeon, characterName);
  }

  // A lead the room itself shows (the names scratched into the hall's table) is read on any search of it, whatever
  // the roll — recordFact puts it in the quest log; here it's told, like a find.
  // Not told twice: the manifest often writes the same thing as the room's hidden dressing too (Castle Black 2026-10-19,
  // "each place setting is scratched with a different name" twice in one search).
  if (playerRoom) {
    const words = (t: string) => t.toLowerCase().match(/[a-z]{4,}/g) ?? [];
    const seen = (playerRoom.hiddenDressing ?? []).filter(h => h.discovered).map(h => new Set(words(h.text)));
    const alreadyTold = (note: string) => seen.some(s => words(note).filter(w => s.has(w)).length >= words(note).length * 0.4);
    for (const thread of dungeon.threads ?? []) {
      if (thread.status !== 'open') continue;
      for (const l of thread.leads ?? []) {
        if (l.hitAt === undefined && 'fact' in l.condition && l.condition.fact === 'room_searched' && l.condition.roomId === playerRoom.id && !alreadyTold(l.note) && fits(wordsOf(l.note))) found.push({ id: l.id, text: l.note.charAt(0).toLowerCase() + l.note.slice(1), hideDC: 0, discovered: true });
      }
    }
    void recordFact(cid, dungeon, { kind: 'room_searched', roomId: playerRoom.id, by: characterName });
  }

  if (changed) {
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }
  if (!found.length && !nearbyUncleared) return null;
  return found;
}

// Chebyshev distance in feet from a character's cell to the nearest cell a door/stairs/entity
// occupies — shared by toggleDoor's/useStairs' click gate and the narrated door_unlock effect's
// proximity check.
export function feetToEntity(pos: { gx: number; gy: number }, door: { x: number; y: number; width?: number; height?: number }): number {
  const w = door.width ?? 1, h = door.height ?? 1;
  const dx = Math.max(door.x - pos.gx, 0, pos.gx - (door.x + w - 1));
  const dy = Math.max(door.y - pos.gy, 0, pos.gy - (door.y + h - 1));
  return Math.max(dx, dy) * 5;
}

/** Keys (Max, 2026-10-11): a locked door's key is an item someone must carry. Items picked up from a key's loot
 * (a loot some door's `requiresKeyId` names) are marked with it — matched by the loot's own name or a line of its
 * contents, or `from` when the caller knows the loot. Mutates and returns the items. */
export function stampKeys<T extends { name: string; keyFor?: string }>(dungeon: Dungeon, items: T[], from?: DungeonEntity, room?: DungeonRoom): T[] {
  const keyIds = new Set(dungeon.entities.flatMap(e => e.type === 'door' && e.requiresKeyId ? [e.requiresKeyId] : []));
  const inRoom = (e: DungeonEntity) => !room || (e.x >= room.x && e.x < room.x + room.width && e.y >= room.y && e.y < room.y + room.height);
  const keys = dungeon.entities.filter(e => e.type === 'loot' && keyIds.has(e.id) && e.discovered && inRoom(e));
  for (const item of items) {
    const loot = from && keyIds.has(from.id) ? from : keys.find(k => sameItem(item.name, k.name) || (k.contents ?? []).some(line => sameItem(item.name, line)));
    if (loot) item.keyFor = loot.id;
  }
  return items;
}

/**
 * A pickup of something the engine already built (a boss's weapon left on its body): the built item takes the place of
 * the one the item formatter made from its name, and leaves the loot it lay in. Discovered loot in the picker's room
 * only. Mutates the items; true when the dungeon changed (save it).
 */
export function takePrepared<T extends { name: string }>(dungeon: Dungeon, items: T[], room?: DungeonRoom): boolean {
  // Punctuation aside: the formatter hands back "Hydras Sapblade" or a curly ’ as readily as the name it was given.
  const plain = (n: string) => n.replace(/[-_]+/g, ' ').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ');
  const same = (a: string, b: string) => sameItem(plain(a), plain(b));
  let changed = false;
  items.forEach((item, n) => {
    const loot = dungeon.entities.find(e => e.type === 'loot' && e.discovered && e.prepared?.some(p => same(item.name, p.name)) && (!room || roomAt(dungeon, e.x, e.y)?.id === room.id));
    if (!loot) return;
    const built = loot.prepared!.splice(loot.prepared!.findIndex(p => same(item.name, p.name)), 1)[0]!;
    loot.contents = (loot.contents ?? []).filter(line => !same(built.name, line));
    items[n] = { ...built, quantity: 1 } as unknown as T;
    changed = true;
  });
  return changed;
}

/** The key to `door` that `characterName` carries, if any: marked for it, or (a pickup from before keys were marked)
 * named like its loot. */
async function carriedKey(cid: string, dungeon: Dungeon, door: DungeonEntity, characterName: string) {
  if (!door.requiresKeyId) return undefined;
  const char = (await listCharacters(cid)).find(c => c.name === characterName);
  const loot = dungeon.entities.find(e => e.id === door.requiresKeyId);
  const item = char?.inventory?.find(i => i.keyFor === door.requiresKeyId) ?? char?.inventory?.find(i => !!loot && /\bkey\b/i.test(i.name) && sameItem(i.name, loot.name));
  return char && item ? { char, item } : undefined;
}

/** A key turned in its lock stays there: out of the carrier's inventory. */
async function useUpKey(cid: string, dungeon: Dungeon, key: NonNullable<Awaited<ReturnType<typeof carriedKey>>>): Promise<void> {
  await updateCharacter(cid, key.char.id, c => ({ ...c, inventory: (c.inventory ?? []).filter(i => i.id !== key.item.id) }));
  const sid = playerSocketIds.get(key.char.id);
  if (sid) io.to(sid).emit('character:inventory:remove', { itemId: key.item.id, quantity: 0 });
  void postChat(cid, { text: `${key.char.name} unlocks the door with ${key.item.name} and leaves it in the lock.`, senderName: 'System', timestamp: Date.now() }, [key.char.name]);
  await recordFact(cid, dungeon, { kind: 'item_gone', item: key.item.name, from: key.char.name });
}

// Player-clicked open/closed toggle. A no-op (not an error) if the door doesn't exist or the
// requester isn't within 5ft of any cell the door occupies. For a 'locked' door specifically, a
// click also requires its key (requiresKeyId) to already be discovered — no key found yet means
// this is still a dead end; the door unlocks AND opens in this one click once it is (see
// DungeonEntity.doorState's doc — narrating the key/a successful lockpick instead goes through
// [[DOOR_UNLOCK]], see effects.ts). Authority lives here, not on the client: the click only sends
// intent, this decides whether it actually happens. Returns why it didn't (for the clicker), or null.
export async function toggleDoor(cid: string, doorId: string, characterName: string): Promise<string | null> {
  const dungeon = dungeonOf(cid, characterName);
  const door = dungeon?.entities.find(e => e.id === doorId && e.type === 'door');
  if (!dungeon || !door) return 'That door isn\'t there.';

  const pos = dungeon.positions?.[characterName];
  if (!pos || feetToEntity(pos, door) > 5) return 'You need to be next to the door to open it.';

  if (door.doorState === 'sealed') return 'It won\'t budge — something holds it shut from the other side. It would take real force.';
  if (door.doorState === 'locked') {
    // Only whoever carries its key — anyone else picks the lock (a Lockpick).
    const key = await carriedKey(cid, dungeon, door, characterName);
    if (!key) return 'It\'s locked, and you don\'t carry its key. A lockpick might do it.';
    door.doorState = 'open';
    console.log(`[dungeon] ${characterName} unlocks and opens a door with ${key.item.name}`);
    await useUpKey(cid, dungeon, key);
  } else {
    door.doorState = door.doorState === 'open' ? 'closed' : 'open';
    console.log(`[dungeon] ${characterName} ${door.doorState === 'open' ? 'opens' : 'closes'} a door`);
  }
  void recordFact(cid, dungeon, { kind: 'door_state', doorId: door.id, state: door.doorState });
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  // Opening a door can put a creature on the other side within sight/aggro range for the first
  // time — without this, it stayed hidden until the opener's next token:move re-ran this scan,
  // reading as the creature "spawning" a beat late rather than being revealed the instant the
  // door swings open.
  if (door.doorState === 'open') await checkDungeonProximity(cid, pos.gx, pos.gy, characterName);
  return null;
}

/**
 * Snaps every object following tokenId to catch up whenever token:move puts them past its leash — or despawns it
 * on a jump so large it "can't keep up" (100ft, RAW's cutoff for Tenser's Floating Disk). Called from the
 * token:move handler for every mover, not just spellcasters — cheap no-op scan when nothing is following anyone.
 */
export function updateFollowers(cid: string, tokenId: string, gx: number, gy: number): void {
  const dungeon = dungeonOf(cid, tokenId);
  if (!dungeon?.entities.some(e => e.type === 'object' && e.followsId === tokenId)) return;

  let changed = false;
  const kept = dungeon.entities.filter(e => {
    if (e.type !== 'object' || e.followsId !== tokenId) return true;
    const distFt = Math.max(Math.abs(e.x - gx), Math.abs(e.y - gy)) * 5;
    if (distFt > 100) {
      changed = true;
      const msg = { text: `${e.name} can't keep up and fades away.`, senderName: 'System', timestamp: Date.now() };
      void postChat(cid, msg, [tokenId]);
      return false;
    }
    if (distFt > (e.leashFt ?? 20)) {
      changed = true;
      e.x = gx;
      e.y = gy;
    }
    return true;
  });

  if (changed) {
    dungeon.entities = kept;
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }
}

// Player-clicked stairs — warps the clicker straight to the paired stairs entity's coordinates.
// No lock/key concept (unlike toggleDoor), no state to persist on the dungeon itself (unlike a
// door's open/closed) — this only moves the dungeon's own positions, same shape as a normal token:move, not a
// dungeon mutation. Works regardless of turn/combat state, same precedent as toggleDoor (an
// environment interaction, not an action-economy one) — not gated by canMove. Returns why it didn't
// happen (for the clicker), or null.
export async function useStairs(cid: string, stairsId: string, characterName: string): Promise<string | null> {
  const dungeon = dungeonOf(cid, characterName);
  const stairs = dungeon?.entities.find(e => e.id === stairsId && e.type === 'stairs');
  const target = stairs?.linkTo ? dungeon?.entities.find(e => e.id === stairs.linkTo && e.type === 'stairs') : undefined;
  if (!dungeon || !stairs || !target) return 'Those stairs don\'t lead anywhere.';

  const pos = dungeon.positions?.[characterName];
  if (!pos || feetToEntity(pos, stairs) > 5) return 'You need to be next to the stairs to take them.';

  const positions = dungeon.positions ??= {};
  positions[characterName] = { gx: target.x, gy: target.y };
  toDungeonOf(cid, characterName).emit('token:moved', { tokenId: characterName, gx: target.x, gy: target.y, teleport: true });
  console.log(`[dungeon] ${characterName} takes the stairs`);
  // Handles room-visited/quest-trigger/trap-check/aggro on landing — same post-move checks a
  // normal token:move gets (see socketHandlers/combat.ts), just triggered by a teleport instead.
  await checkDungeonProximity(cid, target.x, target.y, characterName);
  return null;
}

// Narrated unlock ("I use the key", "I pick the lock") — the DM tags [[DOOR_UNLOCK:PlayerName]]
// once its narration establishes the door opened, whether via the key or a successful Thieves'
// Tools check against the door's (DM-eyes-only) lockpickDC. Unlike toggleDoor's click path, this
// doesn't re-check key discovery or compare a roll against lockpickDC itself — same trust model
// already used for a seal trap's escapeDC (resolved by the DM's own judgment, never re-verified in
// code) — proximity is the only thing enforced server-side. No-op if nothing locked is in range.
/** Is a locked door within 5ft of this character? For session.ts's lockpick backstop. */
export function lockedDoorNear(cid: string, characterName: string): boolean {
  const dungeon = dungeonOf(cid, characterName);
  const pos = dungeon?.positions?.[characterName];
  return !!dungeon && !!pos && dungeon.entities.some(e => e.type === 'door' && e.doorState === 'locked' && feetToEntity(pos, e) <= 5);
}

/** [[ROOM_DETAIL]]: a lasting change the DM narrated in the room this character stands in. No-op outside a room. */
export async function addDetailWhereStanding(cid: string, characterName: string, detail: string): Promise<void> {
  const dungeon = dungeonOf(cid, characterName);
  const pos = dungeon?.positions?.[characterName];
  const room = dungeon && pos ? roomAt(dungeon, pos.gx, pos.gy) : undefined;
  if (!dungeon || !room) return;
  addRoomDetail(room, detail, true); // the narration carrying the tag just told it
  void recordFact(cid, dungeon, { kind: 'room_changed', roomId: room.id, detail });
  await saveDungeon(cid, dungeon);
}

export async function unlockDoorNear(cid: string, characterName: string, doorName?: string): Promise<void> {
  const dungeon = dungeonOf(cid, characterName);
  const pos = dungeon?.positions?.[characterName];
  if (!dungeon || !pos) return;

  // Named: that door, anywhere, sealed too — a setback's way through is the fiction's, not a 5ft key turn.
  const name = doorName?.trim().toLowerCase();
  const door = name
    ? dungeon.entities.find(e => e.type === 'door' && (e.doorState === 'locked' || e.doorState === 'sealed') && e.name.toLowerCase() === name)
    : dungeon.entities.find(e => e.type === 'door' && e.doorState === 'locked' && feetToEntity(pos, e) <= 5);
  if (!door) return;
  // The key, if they carry it, is used up; without it it opened by a means that needs no roll (a spell) — forcing is
  // the game's roll (dungeon/obstacle.ts).
  const key = await carriedKey(cid, dungeon, door, characterName);
  if (key) await useUpKey(cid, dungeon, key);

  door.doorState = 'open';
  console.log(`[dungeon] ${characterName} narrates a door unlocked`);
  void recordFact(cid, dungeon, { kind: 'door_state', doorId: door.id, state: 'open' });
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  await checkDungeonProximity(cid, pos.gx, pos.gy, characterName);
}

/** Every term of a Dexterity (Thieves' Tools) check — Proficiency only when proficient with the tools. */
function thievesToolsModifiers(char: Character): RollModifier[] {
  return [
    dexLine(char.stats),
    ...(toolProficient(char, "Thieves' Tools") ? [{ label: 'Proficiency', value: char.proficiencyBonus ?? 2 }] : []),
    ...exhaustionLine(char),
  ];
}

// A consumable Lockpick's whole job — unlike unlockDoorNear (the key/narration path, AI-trusted,
// no roll), this always rolls a real Dexterity (Thieves' Tools) check against the
// nearest locked door's lockpickDC. Called from resolvePlayerItemUse (socketHandlers/inventory.ts),
// which every consumable use routes through — the item is already spent and consumed there,
// this only resolves what the roll does.
export async function resolveLockpickAttempt(cid: string, characterId: string, characterName: string): Promise<void> {
  const char = await getCharacter(cid, characterId);
  const dungeon = dungeonOf(cid, characterName);
  const pos = dungeon?.positions?.[characterName];
  if (!char || !dungeon || !pos) return;

  // Thieves' Tools is a DEX check — conditions affecting checks (Poisoned) apply.
  const breakdown = withModifiers(rollD20(conditionModeSources(char, 'check', 'dex'), char), thievesToolsModifiers(char));
  const { total } = breakdown;
  await appendChatLogAndBroadcast(cid, characterName, `${characterName} rolls Thieves' Tools (DEX) to pick a lock: ${total}.`, breakdown);

  const door = dungeon.entities.find(e => e.type === 'door' && e.doorState === 'locked' && feetToEntity(pos, e) <= 5);
  if (!door) {
    // A sealed door has no lock to work — it's forced (dungeon/obstacle.ts), and the line says so.
    const sealed = dungeon.entities.find(e => e.type === 'door' && e.doorState === 'sealed' && feetToEntity(pos, e) <= 5);
    await appendChatLogAndBroadcast(cid, characterName, sealed ? `${characterName} finds no lock to pick — ${sealed.name === 'Door' ? 'the door' : sealed.name} is held from the other side.` : `${characterName} has no locked door within reach.`);
    return;
  }
  if (total < (door.lockpickDC ?? 15)) {
    await appendChatLogAndBroadcast(cid, characterName, `${characterName} fails to pick the lock.`);
    return;
  }
  door.doorState = 'open';
  void recordFact(cid, dungeon, { kind: 'door_state', doorId: door.id, state: 'open' });
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  await checkDungeonProximity(cid, pos.gx, pos.gy, characterName);
  await appendChatLogAndBroadcast(cid, characterName, `${characterName} picks the lock — the door swings open.`);
}

// A consumable Trap Disarm Kit's whole job — same DEX-check convention as resolveLockpickAttempt,
// rolled against the nearest DISCOVERED trap's disarmDC (an undiscovered trap can't be targeted —
// you have to have found it first). Success removes the trap entity outright, same end state as
// it triggering, just without the consequence. Shared by the click and narrated paths.
export async function resolveTrapDisarmAttempt(cid: string, characterId: string, characterName: string): Promise<void> {
  const char = await getCharacter(cid, characterId);
  const dungeon = dungeonOf(cid, characterName);
  const pos = dungeon?.positions?.[characterName];
  if (!char || !dungeon || !pos) return;

  const breakdown = withModifiers(rollD20(conditionModeSources(char, 'check', 'dex'), char), thievesToolsModifiers(char));
  const { total } = breakdown;
  await appendChatLogAndBroadcast(cid, characterName, `${characterName} rolls Thieves' Tools (DEX) to disarm a trap: ${total}.`, breakdown);

  const trap = dungeon.entities.find(e => e.type === 'trap' && e.discovered && feetToEntity(pos, e) <= 5);
  if (!trap) {
    await appendChatLogAndBroadcast(cid, characterName, `${characterName} has no discovered trap within reach.`);
    return;
  }
  if (total < (trap.trap?.disarmDC ?? 13)) {
    await appendChatLogAndBroadcast(cid, characterName, `${characterName} fails to disarm the trap.`);
    return;
  }
  dungeon.entities = dungeon.entities.filter(e => e.id !== trap.id);
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  await appendChatLogAndBroadcast(cid, characterName, `${characterName} disarms the trap safely.`);
}

async function appendChatLogAndBroadcast(cid: string, characterName: string, text: string, breakdown?: RollBreakdown): Promise<void> {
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
    const furnishAdapter = hasFeatureProvider(config, 'dungeonGeneration') ? getFeatureProvider(config, 'dungeonGeneration') : adapter;
    await Promise.all([
      timed('encounter: side assignment', assignSides(campaignId, encounter, uniqueStatBlocks, encounter.players.map(p => p.id))),
      ...(arena.arena ? [
        timed('encounter: portraits', generateCreaturePortraits(arena.entities, config, worldMeta?.genre)),
        terrain && !reused ? timed('encounter: floor tiles', applyArenaTerrain(arena, terrain, config, worldMeta?.genre)) : Promise.resolve(),
        // A furnishing failure costs the arena its props, never the fight.
        terrain && !reused ? timed('encounter: furnishing (total)', furnishArena(arena, terrain, encounter.players.length, config, furnishAdapter, worldMeta?.genre)).catch(err => logError('dungeon/runtime:furnishArena', err)) : Promise.resolve(),
      ] : []),
    ]);

    encounter.expectedParticipantCount += uniqueStatBlocks.length;
    await saveEncounter(campaignId, encounter);
    if (arena.arena) {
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

// Starts combat straight from dungeon-placed creatures (their stat blocks were already generated
// at dungeon-gen time) — same shape as combat_init/generateAndBroadcastEnemies, minus the LLM calls
// and map regeneration, since the dungeon map stays as-is.
export async function startDungeonCombat(cid: string, triggerEntities: DungeonEntity[], triggeredBy: string): Promise<void> {
  // A boss in it still being built for them is finished first (dungeon/bossBuild.ts); whoever set the same fight off
  // meanwhile stands down once it has begun without them needing to.
  const dungeon = dungeonOf(cid, triggeredBy);
  if (dungeon && await bossesReady(cid, dungeon, triggerEntities, triggeredBy) && triggerEntities.every(e => fightOf(cid, e.id))) return;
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

// ponytail: in-memory "which room is each character in", so room text fires on walking in, not on
// every step inside. Lost on restart — the first step after one re-checks the room (only posts if
// it still has untold details). Persist on Dungeon.positions' side if that ever reads as a glitch.
const lastRoom = new Map<string, string>();
const ROOM_ENTRY_SECS = 60;

/** The room the mover just walked into, told once per walk-in: its untold details (the description too on
 * a first visit) and who's in it. True when the room changed and needs saving. */
function tellRoom(cid: string, dungeon: Dungeon, characterName: string, room: DungeonRoom): boolean {
  const told = takeRoom(cid, dungeon, characterName, room);
  if (told?.tell) dungeonEvents.emit('room_entered', { cid, room, characterName, ...told.tell });
  return !!told?.changed;
}

export type HeldRoom = { room: DungeonRoom; items: string[]; firstEntry: boolean; creatures: string[]; things: string[] };

/** The room a fight ended in, if it waited out the fight — taken by the aftermath (damage.ts) to tell in the same
 * breath, so fight_over has nothing left to post. Only when every fighter stands in it untold. */
export function takeFightRoom(cid: string, dungeon: Dungeon, players: string[]): HeldRoom | undefined {
  const rooms = players.map(name => { const p = dungeon.positions?.[name]; return p && roomAt(dungeon, p.gx, p.gy); });
  const room = rooms[0];
  if (!room || rooms.some(r => r?.id !== room.id) || players.some(name => lastRoom.get(`${cid}:${name}`) === room.id)) return undefined;
  let held: HeldRoom | undefined;
  for (const name of players) {
    const told = takeRoom(cid, dungeon, name, room);
    if (told?.tell) held ??= { room, ...told.tell };
  }
  return held;
}

/** Marks the room told for this mover; what there is to tell (nothing on arrival or with nothing new). */
function takeRoom(cid: string, dungeon: Dungeon, characterName: string, room: DungeonRoom): { changed: boolean; tell?: Omit<HeldRoom, 'room'> } | undefined {
  const moverKey = `${cid}:${characterName}`;
  if (lastRoom.get(moverKey) === room.id) return undefined;
  lastRoom.set(moverKey, room.id);
  const firstEntry = !room.visited;
  const items = pendingOf(room);
  const creatures = dungeon.entities
    .filter(e => e.type === 'creature' && e.discovered && !fightOf(cid, e.id) && roomAt(dungeon, e.x, e.y)?.id === room.id)
    // Its size when it isn't human-sized, so the DM tells it at its scale.
    .map(e => `${e.name} (${e.statBlock?.size && e.statBlock.size !== 'Medium' ? `${e.statBlock.size}, ` : ''}${creatureStance(e)})`);
  // What a player could search or use here, named on the way in — Castle Black test 4's library text never mentioned
  // the study desk the ledger lay on (the brief had it, but only the details are told). Only what can be used: found
  // loot, or a prop with loot on or beside it — the rest of the furniture is scenery, and listing it all buried the room.
  const here = dungeon.entities.filter(e => roomAt(dungeon, e.x, e.y)?.id === room.id);
  const loot = here.filter(e => e.type === 'loot');
  const holds = (o: DungeonEntity) => loot.some(l => l.x >= o.x - 1 && l.x <= o.x + (o.width ?? 1) && l.y >= o.y - 1 && l.y <= o.y + (o.height ?? 1));
  const things = firstEntry ? [...new Set(here
    .filter(e => e.discovered && (e.type === 'loot' || (e.type === 'object' && holds(e))))
    .map(e => e.name.replace(/-/g, ' ')))].slice(0, 3) : [];
  // The first room is where the party is placed on arrival — the DM's own opening already sets
  // that scene, and posting it too landed in the Adventure Log before play had begun.
  const arriving = !dungeon.rooms.some(r => r.visited);
  const changed = firstEntry || items.length > 0;
  if (changed) {
    room.visited = true;
    // Emptied before the model call, not after, so two quick steps can't tell the same thing twice.
    room.pending = [];
  }
  const tell = !arriving && (items.length || creatures.length || (firstEntry && room.description)) ? { items, firstEntry, creatures, things, ...(firstEntry ? { layout: roomLayout(room, dungeon.cells) } : {}) } : undefined;
  return { changed, ...(tell ? { tell } : {}) };
}

// A fight just ended (damage.ts, after its aftermath line): everyone in it hears the room they ended up
// in, which waited out the fight.
dungeonEvents.on('fight_over', ({ cid, players }) => {
  // The breather after it (dungeon/pacing.ts) — once per dungeon the fight touched.
  void (async () => {
    const now = await getWorldTimeSecs(cid);
    for (const dungeon of new Set(players.flatMap(name => dungeonOf(cid, name) ?? []))) { noteFightOver(dungeon, now); await saveDungeon(cid, dungeon); }
  })().catch(err => logError('dungeon/runtime:fight_over:pacing', err));
  for (const name of players) {
    const dungeon = dungeonOf(cid, name);
    const pos = dungeon?.positions?.[name];
    const room = dungeon && pos && roomAt(dungeon, pos.gx, pos.gy);
    if (!dungeon || !room || fightOf(cid, name)) continue;
    if (tellRoom(cid, dungeon, name, room)) {
      void saveDungeon(cid, dungeon);
      broadcastDungeon(cid, dungeon);
    }
  }
});

// Posts a room's untold details the moment someone walks in — written up by the roomDescription
// model, or the plain stored lines when none is configured. senderName is 'Virtual DM' so the line
// lands as an assistant turn in the LLM's chat history rather than being replayed back to it as if
// a player had said it.
// The DM "..." shows while the model writes it, to the walker's own track only.
// The room text being written for each mover: a talker's hail waits on it (session.ts talker_hails), so its words
// never land before the room they're spoken in.
const roomTelling = new Map<string, Promise<void>>();
export const roomTold = (cid: string, characterName: string): Promise<void> => roomTelling.get(`${cid}:${characterName}`) ?? Promise.resolve();
dungeonEvents.on('room_entered', ({ cid, room, characterName, items, firstEntry, creatures, things, layout }) => {
  const key = `${cid}:${characterName}`;
  const telling: Promise<void> = (async () => {
    const to = await toTracks(cid, await audienceTracks(cid, [characterName]));
    to.emit('dm:thinking', true);
    try {
      const genre = (await getWorldMeta(cid))?.genre;
      const text = await describeRoom(room, items, firstEntry, genre && `${genre.setting}, ${genre.tone} tone`, creatures, things, layout);
      if (text) await postChat(cid, { text, senderName: 'Virtual DM', timestamp: Date.now(), voiceAs: 'dungeonRoomVoice' }, [characterName]);
    } finally {
      to.emit('dm:thinking', false);
    }
  })().catch(err => logError('dungeon/runtime:room_entered', err))
    .finally(() => { if (roomTelling.get(key) === telling) roomTelling.delete(key); });
  roomTelling.set(key, telling);
});

// Stances are shown, never stated: "Elsbeth Hale, a captive and not hostile, is inside" read as the game talking
// (Castle Black, 2026-10-19).
export async function describeRoom(room: DungeonRoom, items: string[], firstEntry: boolean, genre?: string, creatures: string[] = [], things: string[] = [], layout?: string): Promise<string | null> {
  const fallback = fallbackRoomText(room, [...items, ...creatures], firstEntry);
  const config = await getConfig();
  if (!fallback || !hasFeatureProvider(config, 'roomDescription')) return fallback;
  const told = (room.dressing ?? []).filter(d => !items.includes(d));
  const { spot, hasWho, rest, others } = spotlightOf(room.spotlight, items, creatures);
  try {
    const out = await getFeatureProvider(config, 'roomDescription').complete(`You render the moment a tabletop RPG party ${firstEntry ? 'first steps into' : 'walks back into'} a room, the way a scene is lit: the spotlight gets the detail, everything else only enough to place it. Clear beats clever.

Room: ${room.name}${genre ? `\nSetting: ${genre}` : ''}
${layout ? `Layout — the room's plan, part of the fill, never the spotlight. It adds no words of its own: fold its shape and size into that one clause of where they are, the shape word exactly as given: ${layout}\n` : ''}${firstEntry && room.description ? `Fill — where they are (background only — one short clause in your own words that says what kind of place this is; never its wording, never a list of what it holds): ${room.description}\n` : ''}${told.length ? `Already told to the party — do not mention again: ${told.join('; ')}\n` : ''}${spot.length ? `Spotlight — where their eyes should go. Give these the most detail, about 40% of the words${hasWho ? '; name each one here plainly, where they are' : ''}:
${spot.map(x => `- ${x}`).join('\n')}
` : firstEntry ? 'No spotlight here — let the fill, the atmosphere and the things to use carry it.\n' : ''}${others.length ? `Also here — name each plainly where they are, a few words: ${others.join('; ')}\n` : ''}${rest.length ? firstEntry ? `Edge — atmosphere for depth. Pick the one that best gives the room its mood (two at most) and leave the rest out:
${rest.map(i => `- ${i}`).join('\n')}
` : `Details to get across — every one:\n${rest.map(i => `- ${i}`).join('\n')}\n` : ''}${things.length ? `Practicals — things here a player could use or search. Work each into a sentence of the paragraph, where it stands — never spotlit, never what is or could be in it, never a closing list of names:\n${things.map(t => `- ${t}`).join('\n')}\n` : ''}
How to write it:
- ${firstEntry ? `One short paragraph, at most ${VDM_WORDS} words — fewer is better` : '1-2 sentences, at most 40 words'}, second person, present tense.
- ${spot.length ? 'The spotlight leads, straight after one clause of where they are; atmosphere follows, with the practicals woven into those same sentences.' : 'Open on where they are, then the atmosphere, with the practicals woven into those same sentences.'}
- A later detail about the same thing replaces an earlier one.
- The party is "you". Never name a party member or call one he or she.
- Plain, concrete words. At most one comparison; no stacked metaphors, no "as if" chains, no telling the players how to feel.
- Use nothing beyond what is listed above. Never invent a person, creature, event, sound, or clue.
- Never write the stance in brackets out as words of game state ("not hostile", "has surrendered", "hasn't noticed the party") — show it (she sits waiting by the gate, it has thrown down its blade, it's turned away).
- A body, corpse, or remains in the details means that creature is dead — nothing in the brief about it moving, humming, or watching still holds.
- No questions, no prompts to act, no game terms or numbers.

Return only the prose.`);
    return capWords(out.trim(), VDM_WORDS) || fallback;
  } catch (err) {
    logError('dungeon/runtime:describeRoom', err);
    return fallback;
  }
}
