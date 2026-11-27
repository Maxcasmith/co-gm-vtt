import { RESOLVE_MAX } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { io, playerSocketIds } from '@/state.ts';

/**
 * The Resolve meter's one writer (rules/resolve.ts). Fights charge it a little at a time (ResolveHook); Musician and a
 * Human's Long Rest fill it; a spent Heroic Inspiration empties it. Nothing else lowers it, and it never passes
 * RESOLVE_MAX. The player only ever hears whether Heroic Inspiration is ready — the number is for Dev Tools.
 */

/** Where each character's Resolve came from since the server started, for the Dev Tools panel. */
const tallies = new Map<string, Record<string, number>>();
const tallyKey = (cid: string, charId: string) => `${cid}:${charId}`;

export function resolveTally(cid: string, charId: string): Record<string, number> {
  return tallies.get(tallyKey(cid, charId)) ?? {};
}

function tellReady(charId: string, ready: boolean): void {
  const sid = playerSocketIds.get(charId);
  if (sid) io.to(sid).emit('character:inspiration:update', { heroicInspiration: ready });
}

/** Adds `amount` from `source` (a mode's name), capped at RESOLVE_MAX. Returns what was actually added. */
export async function addResolve(cid: string, charId: string, amount: number, source: string): Promise<number> {
  if (!(amount > 0)) return 0;
  let gained = 0;
  let before = 0;
  await updateCharacter(cid, charId, c => {
    before = c.resolve ?? 0;
    gained = Math.min(RESOLVE_MAX, before + amount) - before;
    return gained > 0 ? { ...c, resolve: before + gained } : c;
  });
  if (gained <= 0) return 0;
  const tally = tallies.get(tallyKey(cid, charId)) ?? {};
  tally[source] = (tally[source] ?? 0) + gained;
  tallies.set(tallyKey(cid, charId), tally);
  if (before + gained >= RESOLVE_MAX) tellReady(charId, true);
  return gained;
}

/** Fills the meter: Heroic Inspiration is ready. */
export async function fillResolve(cid: string, charId: string, source: string): Promise<void> {
  await addResolve(cid, charId, RESOLVE_MAX, source);
}

/** Dev Tools only: a full meter empties, any other fills. Tells the player either way; leaves the tally alone. */
export async function toggleResolve(cid: string, charId: string): Promise<void> {
  let full = false;
  await updateCharacter(cid, charId, c => {
    full = (c.resolve ?? 0) < RESOLVE_MAX;
    return { ...c, resolve: full ? RESOLVE_MAX : 0 };
  });
  tellReady(charId, full);
}

/** Spends Heroic Inspiration: empties a full meter. False (and nothing changes) when it wasn't full. */
export async function spendResolve(cid: string, charId: string): Promise<boolean> {
  let spent = false;
  await updateCharacter(cid, charId, c => {
    spent = (c.resolve ?? 0) >= RESOLVE_MAX; // re-read under the lock: another offer may have spent it
    return spent ? { ...c, resolve: 0 } : c;
  });
  if (spent) tellReady(charId, false);
  return spent;
}
