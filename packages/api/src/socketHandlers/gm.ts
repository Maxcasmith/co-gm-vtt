import { tableScene } from '../coGm/scenes.ts';
import { linkScene } from '../coGm/sceneOffer.ts';
import { showScenes } from '../coGm/sceneBoard.ts';
import type { Socket } from 'socket.io';
import { AI_GROUPS, GM_SENDER, isAiArea, type AiGroup, type Dungeon, type GmState } from 'shared';
import { activeSessions, campaignRoom, gmRoom, io, playerCharIds, playerSocketIds } from '../state.ts';
import { gmAction, gmAttack, gmAuto, gmEndTurn, gmMove, gmReadySetPiece, handAllToEngine } from '../coGm/creatureTurn.ts';
import { endGmFight, giveXp, sendGmFight, startGmFight } from '../coGm/fight.ts';
import { GmRefusal } from '../coGm/refusal.ts';
import { gmCheck, gmGive } from '../coGm/table.ts';
import { deleteArena, editArena, newArena, openLibraryArena, saveArenaCopy, undoArena } from '../coGm/arenaEdit.ts';
import { listLibraryArenas } from '../storageArenas.ts';
import { buildArena, dressMap, drawProp } from '../coGm/arenaAi.ts';
import { gmFireSetback, gmQueueLegendary } from '../coGm/bossControls.ts';
import { revealCodex } from '../coGm/codex.ts';
import { editWorldMap } from '../coGm/worldMapEdit.ts';
import { syncNpc } from '../coGm/npcTokens.ts';
import { moveParty } from '../coGm/partyMove.ts';
import { townResident } from '../coGm/townResidents.ts';
import { editTown, gmTown, undoTown } from '../coGm/townEdit.ts';
import { broadcastWorldMap } from './worldMap.ts';
import { getWorldMeta, readChatLog, readWorldMap, updateWorldMeta } from '../storage.ts';
import { isDmContext, postChat } from '../partyGroups.ts';
import { logError } from '../logger.ts';

// The GM's seat in a co-GM game (docs/CO-GM.md): a socket with no character. It hears everything the table hears by
// sitting in the campaign room and in every player socket's own room — so split-track lines, fight events and
// private messages all reach it with no change where they're sent. Socket.IO delivers a message once per socket
// however many of its rooms it was sent to.
const gmSockets = new Map<string, Set<Socket>>();

/** Longest GM line kept — about a page of narration. */
const MAX_SAY = 4000;

const playerSids = (cid: string): string[] =>
  [...(playerCharIds.get(cid)?.values() ?? [])].map(id => playerSocketIds.get(id)).filter((sid): sid is string => !!sid);

export function registerGmSeat(socket: Socket, cid: string): void {
  const seats = gmSockets.get(cid) ?? new Set<Socket>();
  seats.add(socket);
  gmSockets.set(cid, seats);
  void socket.join([campaignRoom(cid), gmRoom(cid), ...playerSids(cid)]);
  socket.on('disconnect', () => { seats.delete(socket); });
  void gmStateOf(cid).then(state => { if (state) socket.emit('gm:state', state); });
  // Everything said so far, every split track included — the GM sees the whole table, minus the narrator's own notes.
  void readChatLog(cid).then(history => socket.emit('chat:history', history.filter(m => !isDmContext(m)))).catch(err => logError('socketHandlers/gm:history', err));
  socket.emit('session:state', activeSessions.has(cid));
  sendGmFight(cid, socket);
  showScenes(cid);

  socket.on('gm:say', ({ text } = { text: '' }) => {
    const line = typeof text === 'string' ? text.trim().slice(0, MAX_SAY) : '';
    if (!line) return;
    void postChat(cid, { text: line, senderName: GM_SENDER, timestamp: Date.now() }, 'all',
      (to, tags) => to.emit('session:recap', { text: line, senderName: GM_SENDER, checkRequests: [], ...tags }))
      .catch(err => logError('socketHandlers/gm:say', err));
  });

  socket.on('gm:tag', ({ vdmTagged } = { vdmTagged: false }) => {
    if (typeof vdmTagged !== 'boolean') return;
    // Tagged in: any creature turn waiting on the GM is the engine's now.
    void changeGm(cid, gm => { gm.vdmTagged = vdmTagged; }).then(() => { if (vdmTagged) handAllToEngine(cid); });
  });

  /** Runs one GM request; what it can't do goes back to this seat as the reason. */
  const attempt = (what: string, job: () => Promise<void> | void) => {
    void (async () => { await job(); })().catch((err: unknown) => {
      if (err instanceof GmRefusal) { socket.emit('gm:refused', { reason: err.message }); return; }
      logError(`socketHandlers/gm:${what}`, err);
      socket.emit('gm:refused', { reason: "That didn't work — see the API log." });
    });
  };

  socket.on('gm:fight:start', ({ picks, arenaId } = { picks: [] }) => attempt('fight:start', () => startGmFight(cid, picks, arenaId)));
  socket.on('gm:fight:end', ({ how } = {} as never) => attempt('fight:end', () => endGmFight(cid, how)));
  socket.on('gm:xp', ({ characterIds, amount } = {} as never) => attempt('xp', () => giveXp(cid, characterIds, amount)));
  socket.on('gm:check', ({ player, skill, type } = {} as never) => attempt('check', () => gmCheck(cid, player, skill, type)));
  socket.on('gm:give', ({ player, item, coins, magicItemId } = {} as never) => attempt('give', () => gmGive(cid, player, item, coins, magicItemId)));
  // The arena editor (chunk 2b): a live map's edits reach the table through dungeon:loaded; a library arena's only this seat.
  const showArena = (arena: Dungeon | null) => socket.emit('gm:arena', arena);
  // Stairs paired or unpaired change which scenes connect (chunk 4c).
  const pairs = (ops: unknown) => Array.isArray(ops) && ops.some((o: { op?: string }) => o?.op === 'linkStairs' || o?.op === 'unlinkStairs' || o?.op === 'remove');
  const showList = async () => { socket.emit('gm:arenas', await listLibraryArenas(cid)); showScenes(cid); };
  // A rename alone (the folder tree's) doesn't put that arena in the editor, and the library's names change with it.
  const renameOnly = (ops: unknown) => Array.isArray(ops) && ops.length > 0 && ops.every((o: { op?: string }) => o?.op === 'rename');
  socket.on('gm:arena:edit', ({ mapId, ops } = {} as never) => attempt('arena:edit', async () => {
    await editArena(cid, mapId, ops, renameOnly(ops) ? () => {} : showArena);
    if (renameOnly(ops)) await showList(); else if (pairs(ops)) showScenes(cid);
  }));
  socket.on('gm:arena:undo', ({ mapId } = {} as never) => attempt('arena:undo', () => undoArena(cid, mapId, showArena)));
  socket.on('gm:arena:new', ({ name } = {} as never) => attempt('arena:new', async () => { showArena(await newArena(cid, name)); await showList(); }));
  socket.on('gm:arena:open', ({ arenaId } = {} as never) => attempt('arena:open', async () => { showArena(await openLibraryArena(cid, arenaId)); }));
  socket.on('gm:arena:save', ({ mapId, name } = {} as never) => attempt('arena:save', async () => { await saveArenaCopy(cid, mapId, name); await showList(); }));
  socket.on('gm:arena:delete', ({ arenaId } = {} as never) => attempt('arena:delete', async () => { await deleteArena(cid, arenaId); await showList(); }));
  // AI helpers (coGm/arenaAi.ts), each behind the GM's own switches.
  socket.on('gm:arena:ai:build', ({ brief, width, height } = {} as never) => attempt('arena:ai:build', async () => { showArena(await buildArena(cid, brief, width, height)); await showList(); }));
  socket.on('gm:arena:ai:dress', ({ mapId, brief } = {} as never) => attempt('arena:ai:dress', () => dressMap(cid, mapId, brief, showArena)));
  socket.on('gm:arena:ai:prop', (spec = {} as never) => attempt('arena:ai:prop', async () => { socket.emit('gm:prop', await drawProp(cid, spec)); }));
  socket.on('gm:creature:move', ({ id, gx, gy } = {} as never) => attempt('creature:move', () => gmMove(cid, id, gx, gy)));
  socket.on('gm:creature:attack', ({ id, attack, targetId } = {} as never) => attempt('creature:attack', () => gmAttack(cid, id, attack, targetId)));
  socket.on('gm:creature:action', ({ id, actionId, targetId } = {} as never) => attempt('creature:action', () => gmAction(cid, id, actionId, targetId)));
  socket.on('gm:creature:setpiece', ({ id, name } = {} as never) => attempt('creature:setpiece', () => gmReadySetPiece(cid, id, name)));
  socket.on('gm:creature:auto', ({ id } = {} as never) => attempt('creature:auto', () => gmAuto(cid, id)));
  socket.on('gm:turn:end', () => attempt('turn:end', () => gmEndTurn(cid)));
  // A boss's controls (chunk 2c), any time in its fight.
  socket.on('gm:boss:setback', ({ id } = {} as never) => attempt('boss:setback', () => gmFireSetback(cid, id)));
  // The world map (chunk 4a): the GM gets the whole map, players their own view of it.
  socket.on('gm:world:get', () => attempt('world:get', async () => { socket.emit('gm:world', await readWorldMap(cid)); }));
  socket.on('gm:world:edit', ({ ops } = {} as never) => attempt('world:edit', async () => {
    await editWorldMap(cid, ops);
    await broadcastWorldMap(cid);
  }));
  // A town (chunk 4b): the GM gets all of it; an edit goes to the GM's seat and, with the map, to every group in town.
  socket.on('gm:town:get', ({ slug } = {} as never) => attempt('town:get', async () => { socket.emit('gm:town', { slug, town: await gmTown(cid, slug) }); }));
  socket.on('gm:town:edit', ({ slug, ops } = {} as never) => attempt('town:edit', async () => {
    io.to(gmRoom(cid)).emit('gm:town', { slug, town: await editTown(cid, slug, ops) });
    await broadcastWorldMap(cid);
  }));
  socket.on('gm:town:undo', ({ slug } = {} as never) => attempt('town:undo', async () => {
    io.to(gmRoom(cid)).emit('gm:town', { slug, town: await undoTown(cid, slug) });
    await broadcastWorldMap(cid);
  }));
  // Always sent back, changed or not: the editor reads the town's people again on it.
  socket.on('gm:town:resident', ({ slug, at, npc, here } = {} as never) => attempt('town:resident', async () => {
    io.to(gmRoom(cid)).emit('gm:town', { slug, town: await townResident(cid, slug, at, npc, here) });
    await broadcastWorldMap(cid);
  }));
  socket.on('gm:party:move', ({ track, to } = {} as never) => attempt('party:move', async () => {
    await moveParty(cid, track, to);
    await broadcastWorldMap(cid);
  }));
  // Scenes (chunk 4c): a group onto a scene, on to another, or off the table.
  socket.on('gm:scene:table', ({ track, sceneId } = {} as never) => attempt('scene:table', () => tableScene(cid, track, sceneId)));
  socket.on('gm:scene:link', ({ place, sceneId } = {} as never) => attempt('scene:link', async () => {
    await linkScene(cid, place, sceneId);
    await broadcastWorldMap(cid);
  }));
  socket.on('gm:codex:reveal', ({ key, players } = {} as never) => attempt('codex:reveal', async () => {
    await revealCodex(cid, key, players);
    if (key.startsWith('npc/')) await syncNpc(cid, key.slice('npc/'.length)); // their token's name
  }));
  socket.on('gm:creature:legendary', ({ id, option, targetId } = {} as never) => attempt('creature:legendary', () => gmQueueLegendary(cid, id, option, targetId)));

  socket.on('gm:ai', ({ group, on } = { group: 'narration', on: false }) => {
    if (!(AI_GROUPS as readonly string[]).includes(group) || typeof on !== 'boolean') return;
    void changeGm(cid, gm => { gm.ai[group as AiGroup] = on; });
  });
  // An area inside a section: only its own switch, so a section turned off and on again comes back as it was.
  socket.on('gm:ai:area', ({ area, on } = {} as never) => {
    if (!isAiArea(area) || typeof on !== 'boolean') return;
    void changeGm(cid, gm => {
      const off = (gm.aiOff ?? []).filter(a => a !== area);
      gm.aiOff = on ? off : [...off, area];
    });
  });
}

/** A player socket just joined `cid`: every GM there sits in its room too. */
export function gmFollow(cid: string, playerSid: string): void {
  for (const gm of gmSockets.get(cid) ?? []) void gm.join(playerSid);
}

/** The co-GM state players and the GM are shown; null for a full-AI game. */
export async function gmStateOf(cid: string): Promise<GmState | null> {
  const meta = await getWorldMeta(cid);
  return meta?.mode === 'co-gm' && meta.gm ? meta.gm : null;
}

/** Writes the GM's change (world.json — the AI gate follows it), then tells the whole table. */
async function changeGm(cid: string, change: (gm: GmState) => void): Promise<void> {
  try {
    await updateWorldMeta(cid, meta => { if (meta.mode === 'co-gm' && meta.gm) change(meta.gm); });
    const state = await gmStateOf(cid);
    if (state) io.to(campaignRoom(cid)).emit('gm:state', state);
  } catch (err) {
    logError('socketHandlers/gm:change', err);
  }
}
