import type { CheckRequest, Character } from 'shared';
import { STAT_FULL, dungeonOf } from './state.ts';
import { pendingRecruitDc } from './recruit.ts';
import { pendingObstacleDc, lightFor, OBSTACLE_VALUES } from './dungeon/obstacle.ts';
import { inferDc } from './inferDifficulty.ts';
import { hiddenInReach } from './dungeon/runtime.ts';
import { humanGmAtTable } from './coGm/gateCache.ts';

/**
 * The DCs a player's roll is measured against, gathered before it's rolled so the roll stages (rollPipeline.ts) can
 * weigh it — Tactical Mind and Heroic Inspiration offer only on a roll that falls short. A check's come from the DM's
 * request (`[[REQUEST_CHECK:Name|Skill|medium]]`, a DC_TIERS difficulty plus the light where the roller stands) and
 * from what the game settles itself: a recruiting pitch, a barred way, and every hidden thing a search could turn up.
 * Never empty: a roll nothing set a DC for gets one inferred from what the player is attempting (inferDc).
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
export async function checkDcs(cid: string, char: Character, skill: string | undefined, label = skill ?? 'ability'): Promise<{ all: number[]; requested: number[] }> {
  const dungeon = dungeonOf(cid, char.name);
  const pos = dungeon?.positions?.[char.name];
  const sight = !!skill && /^(perception|investigation)$/i.test(skill);
  const searched = dungeon && pos && sight ? hiddenInReach(dungeon, pos).flatMap(e => (e.hideDC === undefined ? [] : [e.hideDC])) : [];
  // Dim light or darkness where they stand raises the task's DC (the obstacle values). Not for a look or a search:
  // those already take Disadvantage in dim light and fail in the dark (socketHandlers/rolls.ts).
  const light = dungeon && pos && !sight ? lightFor(dungeon, { x: pos.gx, y: pos.gy }, char) : 'bright';
  const lightTerm = light === 'bright' ? 0 : OBSTACLE_VALUES[light];
  let requested = (skill ? takeRequested(cid, char.name, 'check', skill) : []).map(dc => dc + lightTerm);
  const found = [
    ...requested,
    skill ? pendingRecruitDc(cid, char.name, skill) : undefined,
    skill ? await pendingObstacleDc(cid, char.name, skill, dungeon, char) : undefined,
    ...searched,
  ].filter((n): n is number => n !== undefined);
  // With a human GM at the table, nothing set means the GM says how it went (docs/CO-GM.md): no DC is guessed.
  if (!found.length && !humanGmAtTable(cid)) found.push(...(requested = [await inferDc(cid, char, `${label} check`) + lightTerm]));
  return { all: [...new Set(found)].sort((a, b) => a - b), requested };
}

/** How a total did against the DM's DCs, for the result line: "success"/"failure", or how many of several it reached. */
export function dcOutcome(total: number, dcs: readonly number[]): string | undefined {
  if (!dcs.length) return undefined;
  const reached = dcs.filter(dc => total >= dc).length;
  return dcs.length === 1 ? (reached ? 'success' : 'failure') : `reaches ${reached} of ${dcs.length}`;
}

/** A save's DCs: the DM's request, or — nothing set one — inferred from what threatens them (inferDc). Empty only with
 * a human GM at the table, who says how it went. */
export async function saveDcs(cid: string, char: Character, stat: string): Promise<number[]> {
  const requested = takeRequested(cid, char.name, 'save', saveName(stat));
  if (requested.length || humanGmAtTable(cid)) return requested;
  return [await inferDc(cid, char, `${STAT_FULL[stat.slice(0, 3).toUpperCase()] ?? stat} save`)];
}
