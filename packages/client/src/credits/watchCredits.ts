import type { Socket } from 'socket.io-client';
import { dispatch } from '../events.ts';

/**
 * SaaS credits: remembers the last thing sent on each socket event, so when the api refuses one because the game
 * owner's credits ran out (`credits:exhausted`, api requestScope.ts) the out-of-credits modal can send it again.
 */
export function watchCredits(socket: Socket): void {
  const lastSent = new Map<string, unknown[]>();
  const emit = socket.emit.bind(socket);
  socket.emit = ((event: string, ...args: unknown[]) => {
    lastSent.set(event, args);
    return emit(event, ...args);
  }) as typeof socket.emit;
  socket.on('credits:exhausted', ({ event }: { event: string }) => {
    const args = lastSent.get(event);
    dispatch('vtt:credits:exhausted', { resend: () => { if (args) emit(event, ...args); } });
  });
}
