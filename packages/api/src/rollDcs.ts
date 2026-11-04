import type { CheckRequest, Character } from 'shared';
import { STAT_FULL, dungeonOf } from './state.ts';
import { pendingRecruitDc } from './recruit.ts';
import { pendingObstacleDc } from './dungeon/obstacle.ts';
import { hiddenInReach } from './dungeon/runtime.ts';

/**
 * The DCs a player's roll is measured against, gathered before it's rolled so the roll stages (rollPipeline.ts) can
 * weigh it — Tactical Mind offers its d10 only while the roll is below the highest. A check's come from the DM's
 * request (`[[REQUEST_CHECK:Name|Skill|16,13]]`) and from what the game settles itself: a recruiting pitch, a barred
 * way, and every hidden thing a search could turn up. Empty when nothing is known.
 * ponytail: a requested DC waits for that player's next roll of that skill, however long; expire it if stale DCs bite.
 */
const requested = new Map<string, number[]>();
const key = (cid: string, player: string, type: CheckRequest['type'], skill: string) => `${cid}:${player.toLowerCase()}:${type}:${skill.toLowerCase()}`;

/** A save's stat as the tag names it ("Dexterity", "DEX", "dex") → "dexterity". */
const saveName = (stat: string) => (STAT_FULL[stat.slice(0, 3).toUpperCase()] ?? stat).toLowerCase();

/** The DM's turn asked for these rolls: remember the DCs it set. */
export function rememberCheckRequests(cid: string, requests: CheckRequest[]): void {
  for (const r of requests) {
    if (r.dcs?.length) requested.set(key(cid, r.player, r.type, r.type === 'save' ? saveName(r.skill) : r.skill), r.dcs);
  }
}

function takeRequested(cid: string, player: string, type: CheckRequest['type'], skill: string): number[] {
  const k = key(cid, player, type, skill);
  const dcs = requested.get(k) ?? [];
  requested.delete(k);
  return dcs;
}

/** The DCs a check is measured against: `all` for the roll stages, `requested` the DM's own (the log tells how it did against those). */
export async function checkDcs(cid: string, char: Character, skill: string | undefined): Promise<{ all: number[]; requested: number[] }> {
  if (!skill) return { all: [], requested: [] };
  const dungeon = dungeonOf(cid, char.name);
  const pos = dungeon?.positions?.[char.name];
  const searched = dungeon && pos && /^(perception|investigation)$/i.test(skill) ? hiddenInReach(dungeon, pos).flatMap(e => (e.hideDC === undefined ? [] : [e.hideDC])) : [];
  const requested = takeRequested(cid, char.name, 'check', skill);
  const found = [
    ...requested,
    pendingRecruitDc(cid, char.name, skill),
    await pendingObstacleDc(cid, char.name, skill, dungeon, char),
    ...searched,
  ].filter((n): n is number => n !== undefined);
  return { all: [...new Set(found)].sort((a, b) => a - b), requested };
}

/** How a total did against the DM's DCs, for the result line: "success"/"failure", or how many of several it reached. */
export function dcOutcome(total: number, dcs: readonly number[]): string | undefined {
  if (!dcs.length) return undefined;
  const reached = dcs.filter(dc => total >= dc).length;
  return dcs.length === 1 ? (reached ? 'success' : 'failure') : `reaches ${reached} of ${dcs.length}`;
}

export async function saveDcs(cid: string, char: Character, stat: string): Promise<number[]> {
  return takeRequested(cid, char.name, 'save', saveName(stat));
}
