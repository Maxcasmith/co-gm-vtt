import { getConfig, getWorldMeta, readWorldStatus, writeWorldMeta } from '../storage.ts';
import { healBoards } from '@/missives.ts';
import { postChat } from '../partyGroups.ts';
import { ensureSessionQuests } from '../session-processor/index.ts';
import { randomUUID } from 'node:crypto';
import { io, campaignRoom, activeSessions, dungeonsIn } from '../state.ts';
import { prepareEncounters } from '@/dungeon/encounterBuild.ts';
import { runRecap, endSession, isFirstSession, announceGatesOpen } from '../session.ts';
import { getStoryboardQueue } from '../dungeon/storyboard.ts';
import { confirmSealNote } from '../worldGen.ts';
import { logError } from '../logger.ts';
import type { JoinContext } from './context.ts';
import { emitQuests } from '@/quests/questLog.ts';
import { backfillStoryEvents } from '@/storyEvents/write.ts';
import { imageFeatureOn } from '@/providers/index.ts';

export function registerSessionHandlers(ctx: JoinContext): void {
  const { socket } = ctx;

  socket.on('session:start', async ({ campaignId: cid }) => {
    if (cid !== ctx.campaignId) return;
    if (activeSessions.has(cid)) return; // already running — keep its id
    // Not playable until its generation gets that far (the lobby's Join is disabled too).
    if ((await getWorldMeta(cid))?.generating) return;
    if (activeSessions.has(cid)) return; // started while that was read
    const sessionId = randomUUID();
    activeSessions.set(cid, sessionId);
    console.log(`[session] ${cid} started session ${sessionId}`);
    io.to(campaignRoom(cid)).emit('session:state', true);
    io.to(campaignRoom(cid)).emit('dm:thinking', true);
    void backfillStoryEvents(cid);
    // First session since the world finished generating: the tile's green dot has done its job.
    void (async () => {
      try {
        const meta = await getWorldMeta(cid);
        if (meta && (await readWorldStatus(cid, meta)) === 'ready') await writeWorldMeta(cid, { ...meta, worldGenSeen: true });
      } catch (err) {
        logError('socketHandlers/session:worldGenSeen', err);
      }
    })();
    void (async () => {
      try {
        if (!(await isFirstSession(cid))) return;
        const config = await getConfig();
        const queue = imageFeatureOn(config, 'storyboardImages') ? await getStoryboardQueue(cid) : null;
        // No cold open to play: the intro screen lifts now (the storyboard's end lifts it otherwise).
        if (queue?.entries.length) io.to(campaignRoom(cid)).emit('storyboard:queue', queue);
        else io.to(campaignRoom(cid)).emit('session:ready');
      } catch (err) {
        logError('socketHandlers/session:storyboardQueue', err);
        io.to(campaignRoom(cid)).emit('session:ready'); // never leave the intro screen stuck black
      }
    })();
    void (async () => {
      // Before the DM's first word: every fight left in the place bought for the party as it now stands.
      await prepareEncounters(cid, dungeonsIn(cid)).catch(err => logError('socketHandlers/session:encounters', err));
      try {
        await ensureSessionQuests(cid);
        // Before the DM's first word: the starting town's seal note is there and current.
        await confirmSealNote(cid);
        // Boards stored in an older shape read as bare to the recap (missives.ts healBoards).
        await healBoards(cid);
        await emitQuests(cid);

        const { text } = await runRecap(cid);
        await postChat(cid, { text, senderName: 'Virtual DM', timestamp: Date.now() }, 'all',
          to => to.emit('session:recap', { text, senderName: 'Virtual DM' }));
        // The gates opened between sessions after the party tried to leave.
        await announceGatesOpen(cid);
      } catch (err) {
        logError('index:sessionStartRecap', err);
        io.to(campaignRoom(cid)).emit('session:recap', { text: 'The story begins...', senderName: 'Virtual DM' });
      } finally {
        io.to(campaignRoom(cid)).emit('dm:thinking', false);
      }
    })();
  });

  socket.on('session:end', ({ campaignId: cid }) => { if (cid === ctx.campaignId) endSession(cid); });
}
