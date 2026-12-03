import type { Dungeon, EnemyStatBlock, TestBattleTeam } from 'shared';
import { Encounter, Participant } from '../domain/encounter.ts';
import { Creature } from '../domain/creature.ts';
import { listCharacters, saveDungeon, saveEncounter } from '../storage.ts';
import { campaignPlayers, connected, fightOf, registerFight, toDungeonOf } from '../state.ts';
import { rollPlayerInitiatives, rollEnemyInitiatives, syncFight } from '../combat/runtime/lifecycle.ts';
import { openArena } from '../dungeon/runtime.ts';
import { placeArenaEnemies, broadcastDungeon } from '../dungeon/index.ts';
import { readTestArena } from './arena.ts';
import { buildTeams } from './enemies.ts';
import { readBoss } from './bosses.ts';

/**
 * Starts the fight in the saved test arena — generateAndBroadcastEnemies' shape (runtime.ts) minus
 * every model call: enemies come from buildTeams, sides are the teams themselves, and the arena is
 * the saved one (props already placed). Whoever is connected fights; the rest of the party joins as
 * AI-controlled members (rollPlayerInitiatives). A chosen boss (bosses.ts) fights with Team 1, or on its own side.
 */
export async function startTestFight(cid: string, teams: TestBattleTeam[], bossId?: string): Promise<void> {
  if (bossId && !teams.length) teams = [{ id: 'boss', counts: {} }];
  const built = [...(bossId ? [{ teamId: teams[0]!.id, statBlock: await readBoss(bossId) }] : []), ...buildTeams(teams)];
  const sideNames = new Map(teams.map((t, i) => [t.id, `Team ${i + 1}`]));
  await startPickedFight(cid, built, sideNames, await readTestArena());
}

/**
 * A fight with these creatures for every connected player not already fighting, in `saved` (or a fresh battle room),
 * with no model call: the Test Battle's and a co-GM game's GM's (coGm/fight.ts). Throws a reason to show when it can't.
 */
export async function startPickedFight(cid: string, built: { teamId: string; statBlock: EnemyStatBlock }[], sideNames: Map<string, string>, saved?: Dungeon | null): Promise<void> {
  const fighters = (campaignPlayers.get(cid) ?? []).filter(name => connected.has(name) && !fightOf(cid, name));
  if (!fighters.length) throw new Error('Nobody is connected');
  if (!built.length) throw new Error('Add at least one enemy');

  const fight = Encounter.empty(cid);
  fight.pendingPlayerNames.push(...fighters);
  registerFight(cid, fight);
  const arena = openArena(cid, fight, undefined, saved);
  // Spawned here rather than left to the client's entrance placement: the AI-controlled party members
  // anchor their own spawn on a fighter's token (rollPlayerInitiatives), so it has to exist first.
  const room = arena.rooms[0]!;
  const positions = arena.positions ??= {};
  const taken = new Set(arena.entities.map(e => `${e.x},${e.y}`));
  fighters.forEach((name, i) => {
    const gx = room.x + Math.floor(room.width / 2) + 1;
    let gy = room.y + Math.floor(room.height / 2) + i;
    while (taken.has(`${gx},${gy}`)) gy++;
    taken.add(`${gx},${gy}`);
    positions[name] = { gx, gy };
    toDungeonOf(cid, name).emit('token:moved', { tokenId: name, gx, gy });
  });
  await rollPlayerInitiatives(cid, fight, await listCharacters(cid), fighters);

  for (const { teamId, statBlock } of built) {
    const creature = Creature.from(statBlock);
    fight.team(teamId, sideNames.get(teamId) ?? teamId).addParticipant(new Participant({
      id: creature.id, name: creature.name, initiative: 0, isPlayer: false, teamId, creature,
    }));
  }
  fight.expectedParticipantCount += built.length;

  for (const entity of placeArenaEnemies(arena, built.map(b => b.statBlock))) {
    toDungeonOf(cid, entity.id).emit('token:moved', { tokenId: entity.id, gx: entity.x, gy: entity.y });
  }
  await saveEncounter(cid, fight);
  await saveDungeon(cid, arena);
  broadcastDungeon(cid, arena);
  syncFight(fight);
  rollEnemyInitiatives(cid, fight);
}
