import { listCharacters, readWorldMap, updateWorldMap } from '../storage.ts';
import { io, campaignRoom, fightOf, locationOf, activeSessions, type Audience } from '../state.ts';
import { trackOf, locationOfTrack, hexEquals, marchUsed, type GroupColor, type PartyGroups } from 'shared';
import type { SplitTransition } from '../partyGroups.ts';
import { getPartyGroups, savePartyGroups, moveMember, addTrack, removeTrack, chatHistoryFor, summarizeClosedSplit, foldScenesOnReunion } from '../partyGroups.ts';
import { logError } from '../logger.ts';
import { trackHex } from '../worldMap.ts';
import { broadcastWorldMap } from './worldMap.ts';
import type { JoinContext } from './context.ts';

async function rosterNames(cid: string): Promise<string[]> {
  return (await listCharacters(cid, { includeDead: true })).map(c => c.name);
}

/** After `player` moved onto `track`: the groups saved and shown to everyone, and the chat each now reads — the whole
 * story once a split closes, else the mover's new branch. `toMover` is the mover's own socket. */
export async function settleMove(cid: string, groups: PartyGroups, track: GroupColor, transition: SplitTransition, player: string, toMover: Pick<Audience, 'emit'>): Promise<void> {
  if (transition.ended) await foldScenesOnReunion(cid, groups, track);
  await savePartyGroups(cid, groups);
  io.to(campaignRoom(cid)).emit('groups:update', groups);
  if (transition.ended) {
    void summarizeClosedSplit(cid, transition.ended).catch(err => logError('groups:summarizeClosedSplit', err));
    // Reunited — every closed branch is now visible to everyone, and history is identical for all.
    io.to(campaignRoom(cid)).emit('chat:history', await chatHistoryFor(cid, player));
  } else if (!transition.started) {
    // Switched tracks mid-split — the mover now sees their new track's branch so far.
    toMover.emit('chat:history', await chatHistoryFor(cid, player));
  }
}

/** A new track starts wherever its creator's track is on the world map: its hex, its march so far, its town. */
export async function inheritWorldSpot(cid: string, added: GroupColor, from: GroupColor): Promise<void> {
  await updateWorldMap(cid, map => {
    map.groupHexes[added] = trackHex(map, from);
    map.marchHours = { ...map.marchHours, [added]: marchUsed(map, from) };
    const town = map.towns?.[from];
    if (town) map.towns = { ...map.towns, [added]: town };
  });
  await broadcastWorldMap(cid);
}

export function registerGroupHandlers(ctx: JoinContext): void {
  const { socket, player, charId, campaignId } = ctx;

  void getPartyGroups(campaignId).then(groups => socket.emit('groups:update', groups));

  // Splitting and rejoining is something the party does in play — outside a running session there's
  // no narration, no DM turns and nothing to keep apart, so every group change is refused. A solo
  // party has nothing to split either (the client hides the control entirely); refused here too,
  // so the rule doesn't live only in the UI.
  const sessionRunning = () => activeSessions.has(campaignId);
  const canSplit = async () => sessionRunning() && (await rosterNames(campaignId)).length > 1;

  // Only ever moves the requester's own character — the payload carries no "who".
  socket.on('groups:move', ({ track }) => {
    void (async () => {
      if (!(await canSplit())) return;
      // Changing track mid-fight would pull a combatant's chat out from under the fight they're in.
      if (fightOf(campaignId, charId)) return;
      const groups = await getPartyGroups(campaignId);
      const from = trackOf(groups, player);
      if (from === track) return;
      // A track belongs to the place its group is in — you can only switch between tracks where
      // you're standing. Joining a group inside a dungeon you're not in would teleport you there.
      if (locationOfTrack(groups, track) !== locationOfTrack(groups, from)) return;
      // Same on the world map: only a group standing on your hex.
      const map = await readWorldMap(campaignId);
      if (map && !hexEquals(trackHex(map, track), trackHex(map, from))) return;
      const transition = moveMember(groups, player, track, await rosterNames(campaignId));
      if (!transition) return;
      await settleMove(campaignId, groups, track, transition, player, socket);
    })().catch(err => logError('groups:move', err));
  });

  socket.on('groups:track:add', () => {
    void (async () => {
      if (!(await canSplit())) return;
      const groups = await getPartyGroups(campaignId);
      const creatorTrack = trackOf(groups, player);
      const added = addTrack(groups, locationOf(campaignId, player));
      if (!added) return;
      await savePartyGroups(campaignId, groups);
      io.to(campaignRoom(campaignId)).emit('groups:update', groups);
      // A new track starts wherever its creator is — on the world map too.
      await inheritWorldSpot(campaignId, added, creatorTrack);
    })().catch(err => logError('groups:track:add', err));
  });

  socket.on('groups:track:remove', ({ track }) => {
    void (async () => {
      if (!(await canSplit())) return;
      const groups = await getPartyGroups(campaignId);
      if (!removeTrack(groups, track, await rosterNames(campaignId))) return;
      await savePartyGroups(campaignId, groups);
      io.to(campaignRoom(campaignId)).emit('groups:update', groups);
    })().catch(err => logError('groups:track:remove', err));
  });
}
