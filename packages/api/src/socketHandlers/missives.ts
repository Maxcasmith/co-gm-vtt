// The missive board overlay's ask (client missives/MissiveBoardOverlay.tsx): take a notice down. It is the same take as
// saying so in chat (actions.ts `accept` of a notice): the quest, poster and address come into being (missives.ts
// takeMissive), and the reader's board is sent again without it.
import { toSlug } from '@/combat/dice.ts';
import { applyEffects } from '@/effects.ts';
import { atBoard, pinnedBoard, readBoard } from '@/missives.ts';
import { audienceTracks, postChat, sceneFor } from '@/partyGroups.ts';
import { getCharacter, readManifest } from '@/storage.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';

export function registerBoardHandlers(ctx: JoinContext): void {
  const { socket, campaignId } = ctx;
  // The board's icon on the town map: the same read as saying so in chat (actions.ts `read` of a board), from inside
  // the board's place only.
  socket.on('board:read', ({ characterId }: { characterId: string }) => {
    if (characterId !== ctx.charId || !inSession(ctx)) return;
    void (async () => {
      const [me, manifest] = await Promise.all([getCharacter(campaignId, characterId), readManifest(campaignId)]);
      if (!me || !manifest) return;
      const tracks = await audienceTracks(campaignId, [me.name]);
      if (!await atBoard(campaignId, tracks, (await sceneFor(campaignId, manifest, tracks)).currentLocation ?? null)) return;
      const board = await readBoard(campaignId, tracks, manifest.worldTimeSecs ?? 43200);
      if (board) socket.emit('board:open', board);
    })();
  });
  socket.on('board:take', ({ characterId, poster }: { characterId: string; poster: string }) => {
    if (characterId !== ctx.charId || !inSession(ctx)) return; // only your own character (the socket's bound identity)
    void (async () => {
      const me = await getCharacter(campaignId, characterId);
      if (!me) return;
      const audience = [me.name];
      const tracks = await audienceTracks(campaignId, audience);
      const before = await pinnedBoard(campaignId, tracks);
      if (!before?.missives.some(m => m.poster === poster)) { if (before) socket.emit('board:open', before); return; }
      await applyEffects(campaignId, [{ type: 'missive_take', poster, id: `${toSlug(poster)}-notice`, name: `${poster}'s notice` }], audience);
      await postChat(campaignId, { text: `${me.name} takes down ${poster}'s notice.`, senderName: 'System', timestamp: Date.now() }, audience);
      const after = await pinnedBoard(campaignId, tracks);
      if (after) socket.emit('board:open', after);
    })();
  });
}
