import type { DirectorCommand, Dungeon, DungeonPacing } from 'shared';
import { listCharacters } from '../storage.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { roomAt } from './index.ts';

/**
 * The Director's pacing (Max, 2026-10-14) — the engine, never the prompt, decides what the dungeon may do right now.
 * Castle Black test 2 spawned nine times in 45 minutes, a new Pale Attendant each time, CR climbing 1 → 3, while the
 * prompt said "SPAWN only when the story calls for it". Three layers, all in in-world time (the campaign clock):
 * - Left 4 Dead's AI director: intensity rises as the party is hurt and decays as time passes; after a fight the
 *   party gets a relax window, longer the harder it was. Relaxing or at peak, nothing new comes at them.
 * - RimWorld's storyteller: a threat budget, the party's total level, refilling slowly; a SPAWN spends its CR.
 * - A cooldown per tool.
 * Story bookkeeping (DETAIL, LOOT, RECORD, BEAT, the thread commands) is never gated — it isn't pressure.
 */

/** In-world minutes before a tool can be used again (STANCE: a hostile turn only). */
export const COOLDOWN_MINS: Partial<Record<DirectorCommand['cmd'], number>> = { SPAWN: 25, MOVE: 10, STANCE: 10, TRAP: 25, BLOCK: 15, ROOM: 10, HINT: 10 };
const RELAX_MINS = 10;
/** Intensity at or above this is the peak: the party is already at its limit. */
export const PEAK_INTENSITY = 60;
const DOWN_INTENSITY = 30;
const REFILL_MINS = 10;

export interface GateContext {
  /** The campaign clock (worldTimeSecs). */
  now: number;
  /** The party's total level — the threat budget's start, half its cap. */
  partyLevel: number;
  /** A run with no new facts: nothing happened that anything could answer. */
  quiet?: boolean;
  /** Rooms a party member stands in — nothing is moved into them. */
  partyRooms?: ReadonlySet<string>;
}

/** The dungeon's pacing at `now`: intensity decayed a point per in-world minute since it was last read. */
function pacingAt(d: Dungeon, now: number): DungeonPacing {
  const p = d.pacing ??= { intensity: 0, intensityAt: now, used: {} };
  const mins = Math.floor((now - p.intensityAt) / 60);
  if (mins > 0) { p.intensity = Math.max(0, p.intensity - mins); p.intensityAt += mins * 60; }
  return p;
}

/** The threat budget at `now`: a point per REFILL_MINS since it was last read, capped at twice the party's level. */
function budgetAt(p: DungeonPacing, now: number, partyLevel: number): number {
  if (p.budget === undefined || p.budgetAt === undefined) { p.budget = partyLevel; p.budgetAt = now; }
  const refills = Math.floor((now - p.budgetAt) / (REFILL_MINS * 60));
  if (refills > 0) { p.budget = Math.min(partyLevel * 2, p.budget + refills); p.budgetAt += refills * REFILL_MINS * 60; }
  return p.budget;
}

/** A player took damage: intensity rises by the share of their max HP it was. */
export function noteHit(d: Dungeon, now: number, damage: number, maxHp: number): void {
  const p = pacingAt(d, now);
  p.intensity = Math.min(100, p.intensity + Math.round(100 * damage / Math.max(1, maxHp)));
}

/** A player went down. */
export function noteDown(d: Dungeon, now: number): void {
  const p = pacingAt(d, now);
  p.intensity = Math.min(100, p.intensity + DOWN_INTENSITY);
}

/** A fight ended: the relax window opens — a minute longer for every 10 intensity it left. */
export function noteFightOver(d: Dungeon, now: number): void {
  const p = pacingAt(d, now);
  p.relaxUntil = now + (RELAX_MINS + Math.floor(p.intensity / 10)) * 60;
}

const pressure = (c: DirectorCommand) => c.cmd === 'SPAWN' || c.cmd === 'TRAP' || (c.cmd === 'STANCE' && c.stance === 'hostile');
const minsLeft = (secs: number) => Math.max(1, Math.ceil(secs / 60));

/** Why nothing new may come at the party now — relaxing after a fight, or already at its limit. */
function calmOf(p: DungeonPacing, now: number): string | undefined {
  if (p.relaxUntil !== undefined && now < p.relaxUntil) return `the party is catching its breath, ${minsLeft(p.relaxUntil - now)} min`;
  return p.intensity >= PEAK_INTENSITY ? 'the party is at its limit' : undefined;
}

/** A tool still cooling down, and for how long. `used` = when each was last used, before this batch. */
function cooldownOf(used: DungeonPacing['used'], cmd: DirectorCommand['cmd'], now: number): string | undefined {
  const mins = COOLDOWN_MINS[cmd];
  const at = used[cmd];
  return mins !== undefined && at !== undefined && now - at < mins * 60 ? `cooldown, ${minsLeft(at + mins * 60 - now)} min` : undefined;
}

/** Why each tool can't be used right now, by command — what the Director's prompt leaves out. STANCE is never
 * whole-locked (fleeing, surrendering stay open): see hostileLock. */
export function locks(d: Dungeon, ctx: GateContext): Map<DirectorCommand['cmd'], string> {
  const p = pacingAt(d, ctx.now);
  const calm = calmOf(p, ctx.now);
  const out = new Map<DirectorCommand['cmd'], string>();
  for (const cmd of Object.keys(COOLDOWN_MINS) as DirectorCommand['cmd'][]) {
    if (cmd === 'STANCE') continue;
    const why = cooldownOf(p.used, cmd, ctx.now) ?? ((cmd === 'SPAWN' || cmd === 'TRAP') ? calm : undefined) ?? (cmd === 'SPAWN' && ctx.quiet ? 'nothing new happened' : undefined);
    if (why) out.set(cmd, why);
  }
  return out;
}

/** Why no one may turn hostile right now, if they can't. */
function hostileLock(d: Dungeon, now: number): string | undefined {
  const p = pacingAt(d, now);
  return cooldownOf(p.used, 'STANCE', now) ?? calmOf(p, now);
}

/** The threat a SPAWN costs: its CR — a held creature's block, or the concept's target times how many. */
function spawnCost(d: Dungeon, c: Extract<DirectorCommand, { cmd: 'SPAWN' }>): number {
  const cr = c.held ? d.pendingSpawns?.find(s => s.statBlock.id === c.held)?.statBlock.cr ?? 1 : (c.concept?.targetCr ?? 1) * Math.max(1, c.count ?? 1);
  return Math.max(1, cr);
}

/**
 * The commands the dungeon may act on now, and the rest with why. What it keeps is spent: its cooldown starts and a
 * SPAWN's CR comes off the budget — so call this once per batch, right before running it.
 */
export function gate(d: Dungeon, commands: DirectorCommand[], ctx: GateContext): { kept: DirectorCommand[]; refused: { cmd: DirectorCommand; why: string }[] } {
  const p = pacingAt(d, ctx.now);
  const kept: DirectorCommand[] = [];
  const refused: { cmd: DirectorCommand; why: string }[] = [];
  const dead = new Set((d.facts ?? []).flatMap(f => f.kind === 'creature_dead' ? [f.entityId] : []));
  // A batch is one reaction: two attendants fleeing together, a household pulled back out of sight. Cooldowns run
  // between batches — but one batch brings at most one SPAWN.
  const before = { ...p.used };
  for (const c of commands) {
    const why = (c.cmd !== 'STANCE' || pressure(c) ? cooldownOf(before, c.cmd, ctx.now) : undefined)
      ?? (c.cmd === 'SPAWN' && kept.some(k => k.cmd === 'SPAWN') ? 'one SPAWN per reaction' : undefined)
      ?? (pressure(c) ? calmOf(p, ctx.now) : undefined)
      ?? (c.cmd === 'SPAWN' && ctx.quiet ? 'nothing new happened' : undefined)
      ?? (c.cmd === 'MOVE' && ctx.partyRooms?.has(c.roomId) ? 'the party is in that room — move only out of sight' : undefined);
    if (why) { refused.push({ cmd: c, why }); continue; }
    if (c.cmd === 'SPAWN') {
      const name = c.concept?.name.trim().toLowerCase();
      const here = name && d.entities.find(e => e.type === 'creature' && !dead.has(e.id) && e.name.trim().toLowerCase() === name);
      if (here) { refused.push({ cmd: c, why: `${here.name} is already in the dungeon — bring them by MOVE or STANCE` }); continue; }
      const cost = spawnCost(d, c);
      const budget = budgetAt(p, ctx.now, ctx.partyLevel);
      if (cost > budget) { refused.push({ cmd: c, why: `threat ${cost} is over the budget of ${budget}` }); continue; }
      p.budget = budget - cost;
    }
    if (COOLDOWN_MINS[c.cmd] !== undefined && (c.cmd !== 'STANCE' || pressure(c))) p.used[c.cmd] = ctx.now;
    kept.push(c);
  }
  // A DETAIL showing someone the batch couldn't bring tells of a creature who isn't there — Castle Black test 3's Pale
  // Attendant "frozen at the hall's threshold", its MOVE refused.
  const stranded = refused.flatMap(({ cmd: c }) => c.cmd === 'MOVE' ? [d.entities.find(e => e.id === c.entityId)?.name]
    : c.cmd === 'SPAWN' ? [c.concept?.name ?? d.pendingSpawns?.find(s => s.statBlock.id === c.held)?.statBlock.name] : [])
    .filter((name): name is string => !!name?.trim());
  const shows = (c: DirectorCommand) => c.cmd === 'DETAIL' && stranded.find(name => c.text.toLowerCase().includes(name.trim().toLowerCase()));
  for (const c of kept.filter(shows)) refused.push({ cmd: c, why: `it shows ${shows(c)}, who couldn't be brought there` });
  return { kept: kept.filter(c => !shows(c)), refused };
}

/** An authored story trigger's commands ran (session.ts story_triggers): they start their cooldowns like the Director's,
 * so what the story just did isn't undone at once (veyr-c3 2026-11-24: a setback brought the demon to the drain, and the
 * Director walked it off again 46 seconds later). */
export function noteStoryUsed(d: Dungeon, commands: DirectorCommand[], now: number): void {
  const p = pacingAt(d, now);
  for (const c of commands) if (COOLDOWN_MINS[c.cmd] !== undefined && (c.cmd !== 'STANCE' || pressure(c))) p.used[c.cmd] = now;
}

/** The pacing as the Director's prompt tells it: what it can't use now and why, and the threat it has left. */
export function pacingLine(d: Dungeon, ctx: GateContext): string {
  const locked = locks(d, ctx);
  const budget = budgetAt(pacingAt(d, ctx.now), ctx.now, ctx.partyLevel);
  const hostile = hostileLock(d, ctx.now);
  const out = [...[...locked].map(([cmd, why]) => `${cmd} (${why})`), ...(hostile ? [`STANCE hostile (${hostile})`] : [])];
  return `${out.length ? `Unavailable now: ${out.join(', ')}. ` : ''}Threat budget for SPAWN: ${budget} (a creature costs its CR).`;
}

/** The gate's context for a dungeon now: the clock, the party's total level and the rooms they stand in. */
export async function pacingContext(cid: string, d: Dungeon, quiet = false): Promise<GateContext> {
  const party = await listCharacters(cid);
  const partyRooms = new Set(party.flatMap(c => {
    const at = d.positions?.[c.name];
    return at ? [roomAt(d, at.gx, at.gy)?.id ?? []].flat() : [];
  }));
  return { now: await getWorldTimeSecs(cid), partyLevel: party.reduce((n, c) => n + (c.level ?? 1), 0) || 1, quiet, partyRooms };
}
