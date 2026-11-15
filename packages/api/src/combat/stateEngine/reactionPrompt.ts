import type { ReactionOfferOption } from 'shared';
import { io, playerSocketIds } from '../../state.ts';
import { isVanished } from '@/combat/runtime/vanish.ts';
import { getHouseRules } from '../../storage.ts';

/** Fallback if a campaign somehow has no house rules on record — matches DEFAULT_HOUSE_RULES. */
const DEFAULT_REACTION_WINDOW_MS = 15000;

// requestId → the socket it was offered to + resolver for the in-flight offer. Module-level rather
// than per-engine because the socket handler that answers has no engine reference — it only knows
// the requestId it was sent. Only that socket may answer.
const pending = new Map<string, { socketId: string; resolve: (spellName: string | null) => void }>();

/**
 * Offers one player every reaction spell currently eligible at once (a hit landing might make
 * both a defend-shaped and a retaliate-shaped spell available) and waits for a single pick,
 * suspending the resolution that called it. Resolves null on timeout, on a disconnected player,
 * or on an explicit decline — so a caller can always treat null as "carry on unchanged". The
 * window length is a house rule (Game Settings → Reaction Sidebar), not a fixed constant.
 */
export async function offerReaction(
  cid: string,
  charId: string,
  options: ReactionOfferOption[],
): Promise<string | null> {
  const socketId = playerSocketIds.get(charId);
  if (!socketId || !options.length || isVanished(cid, charId)) return null; // nothing to react to from another plane

  const rules = await getHouseRules(cid);
  const timeoutMs = (rules.reactionTimeoutSecs ?? DEFAULT_REACTION_WINDOW_MS / 1000) * 1000;

  const requestId = crypto.randomUUID();
  io.to(socketId).emit('combat:reaction:offer', { requestId, options, expiresInMs: timeoutMs });
  console.log(`[reaction] offering ${charId}: ${options.map(o => o.spellName).join(', ')}`);

  return new Promise<string | null>(resolve => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      io.to(socketId).emit('combat:reaction:close', { requestId });
      console.log(`[reaction] offer to ${charId} timed out`);
      resolve(null);
    }, timeoutMs);

    pending.set(requestId, {
      socketId,
      resolve: spellName => {
        clearTimeout(timer);
        pending.delete(requestId);
        resolve(spellName);
      },
    });
  });
}

/** Called by the socket handler when a player answers. Unknown ids (already timed out) and answers from any other socket are ignored. */
export function resolveReaction(requestId: string, spellName: string | null, fromSocketId: string): void {
  const offer = pending.get(requestId);
  if (offer?.socketId === fromSocketId) offer.resolve(spellName);
}
