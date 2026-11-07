// Downtime (Max, 2026-11-07): the rest vote's "Day", only in a town and only when everyone online picks it. The party
// spends the hours from now until 22:00 on their projects — crafting and copying spells (rules/crafting.ts,
// rules/spellScrolls.ts) — with no cap per project. Each player sends how they split the hours; once every one still online
// has, the hours are worked (workOn) and the clock moves to 22:00.
import { trackOf, trackTown } from 'shared';
import { io, campaignRoom, playerSocketIds } from './state.ts';
import { getCharacter, listCharacters, readWorldMap } from './storage.ts';
import { getPartyGroups, postChat } from './partyGroups.ts';
import { advanceClock } from './effects.ts';
import { getWorldTimeSecs } from './combat/runtime/environment.ts';
import { workOn } from './socketHandlers/crafting.ts';

/** Downtime ends at 22:00 the same day. */
export const DOWNTIME_ENDS_HOUR = 22;
const DAY = 86400;

interface Downtime { untilSecs: number; hours: number; eligible: string[]; plans: Map<string, Record<string, number>> }
const open = new Map<string, Downtime>();

/** Whole hours left before 22:00 today, and when that is (worldTimeSecs counts from midnight of day 0). */
export function downtimeWindow(nowSecs: number): { hours: number; untilSecs: number } {
  const untilSecs = Math.floor(nowSecs / DAY) * DAY + DOWNTIME_ENDS_HOUR * 3600;
  return { hours: Math.max(0, Math.floor((untilSecs - nowSecs) / 3600)), untilSecs };
}

/** Why the party can't take a downtime day now, or null: everyone must stand in a town, and it must be before 22:00. */
export async function downtimeBlocker(cid: string): Promise<string | null> {
  const [map, groups, chars] = await Promise.all([readWorldMap(cid), getPartyGroups(cid), listCharacters(cid)]);
  if (!map || !chars.every(c => trackTown(map, trackOf(groups, c.name)))) return 'Downtime needs the whole party in a town';
  if (downtimeWindow(await getWorldTimeSecs(cid)).hours < 1) return 'Too late for downtime — take a Long Rest';
  return null;
}

/** Opens the day for `charIds` (everyone who voted Day): each gets the overlay with the hours to split. */
export async function startDowntime(cid: string, charIds: string[]): Promise<void> {
  const blocked = await downtimeBlocker(cid);
  if (blocked) { void postChat(cid, { text: blocked, senderName: 'System', timestamp: Date.now() }, 'all'); return; }
  await openDowntime(cid, charIds);
}

/** The day itself, past the town and time checks. */
export async function openDowntime(cid: string, charIds: string[]): Promise<void> {
  const { hours, untilSecs } = downtimeWindow(await getWorldTimeSecs(cid));
  open.set(cid, { untilSecs, hours, eligible: charIds, plans: new Map() });
  for (const id of charIds) {
    const sid = playerSocketIds.get(id);
    if (sid) io.to(sid).emit('downtime:open', { hours, untilSecs });
  }
}

/** One player's split: project id → hours, whole and not negative, adding up to no more than the day has. Refusal, or null. */
export async function submitDowntime(cid: string, charId: string, plan: unknown): Promise<string | null> {
  const day = open.get(cid);
  if (!day || !day.eligible.includes(charId)) return 'No downtime is open';
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return 'Malformed plan';
  const char = await getCharacter(cid, charId);
  const mine = new Set((char?.projects ?? []).map(p => p.id));
  const entries = Object.entries(plan as Record<string, unknown>);
  if (!entries.every(([id, h]) => mine.has(id) && Number.isInteger(h) && (h as number) >= 0)) return 'Malformed plan';
  const total = entries.reduce((n, [, h]) => n + (h as number), 0);
  if (total > day.hours) return `Only ${day.hours} hours until ${DOWNTIME_ENDS_HOUR}:00`;
  day.plans.set(charId, Object.fromEntries(entries) as Record<string, number>);
  await finishIfReady(cid);
  return null;
}

/** Ends the day once everyone still online has sent their split — a player who left just does nothing with it. */
export async function finishIfReady(cid: string): Promise<void> {
  const day = open.get(cid);
  if (!day || !day.eligible.every(id => day.plans.has(id) || !playerSocketIds.has(id))) return;
  open.delete(cid);
  for (const [charId, plan] of day.plans) {
    const char = await getCharacter(cid, charId);
    if (!char) continue;
    for (const [projectId, hours] of Object.entries(plan)) if (hours > 0) await workOn(cid, char, projectId, hours, 'downtime');
  }
  await advanceClock(cid, Math.max(0, day.untilSecs - await getWorldTimeSecs(cid)));
  io.to(campaignRoom(cid)).emit('downtime:close');
  void postChat(cid, { text: `The party spends the day at their work until ${DOWNTIME_ENDS_HOUR}:00.`, senderName: 'System', timestamp: Date.now() }, 'all');
}
