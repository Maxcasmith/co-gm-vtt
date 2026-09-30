import { appendNote } from '../storage.ts';
import { io, campaignRoom } from '../state.ts';
import type { JoinContext } from './context.ts';

export function registerNoteHandlers(ctx: JoinContext): void {
  const { socket, campaignId, player } = ctx;

  // Signed with the socket's own character name — the payload's authorName isn't trusted.
  socket.on('note:add', ({ text, pinnedBy, locationSlug, hex }) => {
    void (async () => {
      const payload = {
        text, authorName: player, timestamp: Date.now(), ...(pinnedBy ? { pinnedBy } : {}),
        ...(typeof locationSlug === 'string' && /^[a-z0-9-]{1,120}$/.test(locationSlug) ? { locationSlug } : {}),
        ...(hex && Number.isInteger(hex.q) && Number.isInteger(hex.r) ? { hex: { q: hex.q, r: hex.r } } : {}),
      };
      await appendNote(campaignId, payload);
      io.to(campaignRoom(campaignId)).emit('note:added', payload);
    })();
  });
}
