import type { TestBattleTeam } from 'shared';
import { Encounter, Participant } from '../domain/encounter.ts';
import { Creature } from '../domain/creature.ts';
import { readFileSync } from 'fs';
import type { Dungeon, EnemyStatBlock } from 'shared';
import { getWorldMeta, listCharacters, saveDungeon, saveEncounter } from '../storage.ts';
import { campaignPlayers, connected, fightOf, registerFight, toDungeonOf } from '../state.ts';
import { rollPlayerInitiatives, rollEnemyInitiatives, syncFight } from '../combat/runtime/lifecycle.ts';
import { openArena } from '../dungeon/runtime.ts';
import { placeArenaEnemies, broadcastDungeon } from '../dungeon/index.ts';
import { readTestArena } from './arena.ts';
import { buildTeams } from './enemies.ts';

// The boss test's opponent: Castle Black's Count exactly as the saved adventure holds him — the boss plan's full fixture.
const CASTLE_BLACK = new URL('../../storage/saved-adventures/castle-black/dungeons/3afd2268-6fc7-46c1-bd9d-776b04bcd6d6.json', import.meta.url);

async function readTheCount(): Promise<EnemyStatBlock> {
  const d = JSON.parse(readFileSync(CASTLE_BLACK, 'utf-8')) as Dungeon;
  const count = d.pendingSpawns?.find(p => p.statBlock.isBoss)?.statBlock;
  if (!count) throw new Error('Castle Black has no boss held back');
  // He talks first in his hall; here he comes to fight.
  const { meets: _meets, regard: _regard, ...fighting } = count;
  return fighting;
}

/**
 * Starts the fight in the saved test arena — generateAndBroadcastEnemies' shape (runtime.ts) minus
 * every model call: enemies come from buildTeams, sides are the teams themselves, and the arena is
 * the saved one (props already placed). Whoever is connected fights; the rest of the party joins as
 * AI-controlled members (rollPlayerInitiatives).
 */
export async function startTestFight(cid: string, teams: TestBattleTeam[]): Promise<void> {
  const fighters = (campaignPlayers.get(cid) ?? []).filter(name => connected.has(name) && !fightOf(cid, name));
  if (!fighters.length) throw new Error('Nobody is connected');
  const bossTest = (await getWorldMeta(cid))?.bossTest === true;
  if (bossTest) teams = [{ id: 'boss', counts: {} }];
  const built = bossTest ? [{ teamId: 'boss', statBlock: await readTheCount() }] : buildTeams(teams);
  if (!built.length) throw new Error('Add at least one enemy');

  const fight = Encounter.empty(cid);
  fight.pendingPlayerNames.push(...fighters);
  registerFight(cid, fight);
  const arena = openArena(cid, fight, undefined, await readTestArena());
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

  const sideNames = new Map(teams.map((t, i) => [t.id, `Team ${i + 1}`]));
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
