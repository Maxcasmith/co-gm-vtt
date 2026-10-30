// The dungeon's phase (Max, 2026-10-30): where the party is in its five-room story, worked out by the engine from what
// has happened — never by a model — and only ever forward:
//   entrance  — from the start, until a player stands in a room past the entrance (they got past its guardian)
//   challenge — the place is open; its puzzle stands between the party and what they came for
//   setback   — the setback trigger fired: the same rooms, played another way
//   climax    — the story reached its peak: the latest climax draft's start condition met, or the Director's CLIMAX
//   reward    — the climax is over: its end condition met, or the boss fallen; the story resolves
// A dungeon from before phases (no room has one) has none, and plays as it always did.
import type { Dungeon, DungeonPhase, FactCondition, RecordedFact, StoryTrigger } from 'shared';
import { DUNGEON_PHASES } from 'shared';
import { logDebug } from '../logger.ts';
import { dungeonEvents } from './events.ts';

/** The phase now — undefined for a dungeon from before phases. */
export const phaseOf = (d: Dungeon): DungeonPhase | undefined => d.phase ?? (d.rooms.some(r => r.phase) ? 'entrance' : undefined);

/** Where a new fact (and the triggers it fired) moves the phase — undefined when it stays. `met` checks a condition
 * against the dungeon's facts (facts.ts conditionMet). */
export function phaseAfter(d: Dungeon, fact: RecordedFact, triggered: readonly StoryTrigger[], met: (c: FactCondition) => boolean): DungeonPhase | undefined {
  const now = phaseOf(d);
  if (!now) return undefined;
  const at = DUNGEON_PHASES.indexOf(now);
  if (now === 'climax') return (d.climax?.compiled?.ends && met(d.climax.compiled.ends)) || (fact.kind === 'creature_dead' && fact.boss) ? 'reward' : undefined;
  const begins = d.climax?.drafts.at(-1)?.begins;
  if (now !== 'entrance' && begins && met(begins)) return 'climax';
  if (at < DUNGEON_PHASES.indexOf('setback') && triggered.some(t => t.setback)) return 'setback';
  if (now === 'entrance' && fact.kind === 'room_entered' && d.rooms.find(r => r.id === fact.roomId)?.phase !== 'entrance') return 'challenge';
  return undefined;
}

/** Moves the dungeon on to `to` (never back) and says so (`phase_changed`). The caller saves the dungeon. */
export function advancePhase(cid: string, d: Dungeon, to: DungeonPhase): boolean {
  const from = phaseOf(d);
  if (!from || DUNGEON_PHASES.indexOf(to) <= DUNGEON_PHASES.indexOf(from)) return false;
  d.phase = to;
  logDebug(`[phase] ${d.name}: ${from} → ${to}`);
  dungeonEvents.emit('phase_changed', { cid, dungeon: d, from, to });
  return true;
}
