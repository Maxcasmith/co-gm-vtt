import { codexFor } from '../coGm/codex.ts';
import { logError } from '../logger.ts';
import type { JoinContext } from './context.ts';

/** A co-GM player's codex (docs/CO-GM.md, chunk 3): what the GM revealed to this socket's own character. */
export function registerCodexHandlers(ctx: JoinContext): void {
  const { socket, campaignId, player } = ctx;
  socket.on('codex:get', () => {
    void codexFor(campaignId, player).then(entries => socket.emit('codex:entries', entries)).catch(err => logError('socketHandlers/codex:get', err));
  });
}
