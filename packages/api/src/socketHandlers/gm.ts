import type { Socket } from 'socket.io';
import { AI_GROUPS, GM_SENDER, type AiGroup, type GmState } from 'shared';
import { activeSessions, campaignRoom, gmRoom, io, playerCharIds, playerSocketIds } from '../state.ts';
import { gmAction, gmAttack, gmAuto, gmEndTurn, gmMove, handAllToEngine } from '../coGm/creatureTurn.ts';
import { endGmFight, giveXp, sendGmFight, startGmFight } from '../coGm/fight.ts';
import { GmRefusal } from '../coGm/refusal.ts';
import { gmCheck, gmGive } from '../coGm/table.ts';
import { getWorldMeta, readChatLog, updateWorldMeta } from '../storage.ts';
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

  socket.on('gm:fight:start', ({ picks } = { picks: [] }) => attempt('fight:start', () => startGmFight(cid, picks)));
  socket.on('gm:fight:end', ({ how } = {} as never) => attempt('fight:end', () => endGmFight(cid, how)));
  socket.on('gm:xp', ({ characterIds, amount } = {} as never) => attempt('xp', () => giveXp(cid, characterIds, amount)));
  socket.on('gm:check', ({ player, skill, type } = {} as never) => attempt('check', () => gmCheck(cid, player, skill, type)));
  socket.on('gm:give', ({ player, item, gold } = {} as never) => attempt('give', () => gmGive(cid, player, item, gold)));
  socket.on('gm:creature:move', ({ id, gx, gy } = {} as never) => attempt('creature:move', () => gmMove(cid, id, gx, gy)));
  socket.on('gm:creature:attack', ({ id, attack, targetId } = {} as never) => attempt('creature:attack', () => gmAttack(cid, id, attack, targetId)));
  socket.on('gm:creature:action', ({ id, actionId, targetId } = {} as never) => attempt('creature:action', () => gmAction(cid, id, actionId, targetId)));
  socket.on('gm:creature:auto', ({ id } = {} as never) => attempt('creature:auto', () => gmAuto(cid, id)));
  socket.on('gm:turn:end', () => attempt('turn:end', () => gmEndTurn(cid)));

  socket.on('gm:ai', ({ group, on } = { group: 'narration', on: false }) => {
    if (!(AI_GROUPS as readonly string[]).includes(group) || typeof on !== 'boolean') return;
    void changeGm(cid, gm => { gm.ai[group as AiGroup] = on; });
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
