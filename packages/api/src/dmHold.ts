import { AsyncLocalStorage } from 'node:async_hooks';
import { stripDmTags, type CheckRequest } from 'shared';
import type { StoryProviderAdapter } from './providers/index.ts';

/**
 * DM replies held per queue key (session.ts dmQueueKey) while more turns wait behind them. Players posting outside
 * the batch window used to get a burst of separate replies; now every reply waits until its queue drains, then one
 * goes out — the held ones blended into one by a cheap call when they share a voice, in order otherwise. Each reply
 * is written to the chat log as it lands, so the next turn still reads it (and alreadyAnswered still works).
 */

/** Player turns waiting at once before the table's input locks. */
export const MAX_PLAYER_TURNS = 3;

export interface HeldReply {
  /** Its chat-log entry's timestamp — the blend replaces these entries. */
  postedAt: number;
  text: string;
  senderName: string;
  checkRequests: CheckRequest[];
  /** Sends `text` to the table as this reply would have been sent (speech view, split tags, its audience). */
  send: (text: string, checkRequests: CheckRequest[]) => Promise<void>;
}

export interface Turn { player: boolean; done: boolean }
interface Hold { turns: Turn[]; replies: HeldReply[]; lines: (() => void)[] }

const holds = new Map<string, Hold>();

/** The queue key of the DM turn running here — postChat holds its System lines until the reply is out. */
export const heldTurn = new AsyncLocalStorage<string>();

function holdOf(key: string): Hold {
  let hold = holds.get(key);
  if (!hold) holds.set(key, hold = { turns: [], replies: [], lines: [] });
  return hold;
}

/** A turn joins its queue. `player`: started by a player's line or roll (a world or victory turn isn't). */
export function beginTurn(key: string, player: boolean): Turn {
  const turn = { player, done: false };
  holdOf(key).turns.push(turn);
  return turn;
}

/** The turn finished (replied, skipped or failed). True when it was the last one waiting — time to flush. */
export function endTurn(key: string, turn: Turn): boolean {
  turn.done = true;
  return !!holds.get(key)?.turns.every(t => t.done);
}

/** What the table sees: one pip per turn (true once done), and whether input is locked. */
export function turnsView(key: string): { turns: boolean[]; locked: boolean } {
  const turns = holds.get(key)?.turns ?? [];
  return { turns: turns.map(t => t.done), locked: turns.filter(t => t.player && !t.done).length >= MAX_PLAYER_TURNS };
}

export function holdReply(key: string, reply: HeldReply): void {
  holdOf(key).replies.push(reply);
}

/** Inside a DM turn whose hold is still open: keeps `emit` for after the reply and returns true. Otherwise false — send it now. */
export function holdLine(emit: () => void): boolean {
  const key = heldTurn.getStore();
  const hold = key ? holds.get(key) : undefined;
  if (!hold) return false;
  hold.lines.push(emit);
  return true;
}

const sameCheck = (a: CheckRequest, b: CheckRequest) => a.player === b.player && a.skill === b.skill && a.type === b.type;

/**
 * Sends what the key's queue held: one reply as it was; several from one voice blended into one (`blend`, its log
 * entries swapped for the result by `replaceLog`); several voices, or a failed blend, each in order. Then its held
 * System lines. Returns the blended entry's timestamp, when there is one.
 */
export async function flushHold(
  key: string,
  blend: (texts: string[]) => Promise<string | null>,
  replaceLog: (postedAts: number[], text: string) => Promise<number | undefined>,
): Promise<number | undefined> {
  const hold = holds.get(key);
  if (!hold) return undefined;
  holds.delete(key);
  const { replies, lines } = hold;
  let postedAt: number | undefined;
  try {
    const last = replies.at(-1);
    const oneVoice = replies.length > 1 && replies.every(r => r.senderName === last!.senderName);
    const blended = oneVoice ? await blend(replies.map(r => stripDmTags(r.text).trim()).filter(Boolean)).catch(() => null) : null;
    if (last && blended) {
      postedAt = await replaceLog(replies.map(r => r.postedAt), blended);
      const checks = replies.flatMap(r => r.checkRequests).filter((c, i, all) => all.findIndex(d => sameCheck(c, d)) === i);
      await last.send(blended, checks);
    } else {
      for (const r of replies) await r.send(r.text, r.checkRequests);
    }
  } finally {
    for (const line of lines) line();
  }
  return postedAt;
}

/** Session over or campaign deleted: drop its holds unsent. */
export function clearHolds(cid: string): void {
  for (const key of holds.keys()) if (key === cid || key.startsWith(`${cid}:`)) holds.delete(key);
}

/** One reply from several held ones — the visible text only; their tags were applied already. */
export async function blendReplies(texts: string[], provider: StoryProviderAdapter): Promise<string | null> {
  if (texts.length < 2) return texts[0] ?? null;
  const prompt = `These are consecutive replies from a tabletop game's narrator, each answering the players' latest lines. `
    + `Merge them, in order, into one reply that reads as a single clear answer to the table. Keep every event, fact, `
    + `name, number, request for a roll and line of dialogue; drop only repetition. Add nothing new. Write only the merged reply.\n\n`
    + texts.map((t, i) => `Reply ${i + 1}:\n${t}`).join('\n\n');
  const out = stripDmTags(await provider.complete(prompt)).trim();
  return out || null;
}
