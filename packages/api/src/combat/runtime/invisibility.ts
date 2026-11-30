import type { Condition, RollModeSource, Spell } from 'shared';
import { spellNeedsSight } from 'shared';
import { fightOf, getStateEngine } from '../../state.ts';
import type { Encounter } from '../../domain/encounter.ts';
import { GrantAdvantageHook } from '../stateEngine/hooks/GrantAdvantageHook.ts';
import { SightHook } from '@/combat/stateEngine/hooks/SightHook.ts';
import { withinFt } from './proximity.ts';
import { adv, dis } from '../dice.ts';

/**
 * Which players are Invisible or Blinded right now. A creature in a fight carries its conditions live; a player's are on the
 * saved sheet (async), so the sight conditions are tracked here: set where a condition is applied or cleared (statusEffects.ts)
 * and seeded when a client joins (connection.ts) and a player enters a fight (lifecycle.ts).
 */
type SightCondition = Extract<Condition, 'Invisible' | 'Blinded'>;
const tracked = new Map<string, Map<SightCondition, Set<string>>>();

export function trackSightCondition(cid: string, id: string, name: string, active: boolean): void {
  if (name !== 'Invisible' && name !== 'Blinded') return;
  const byName = tracked.get(cid) ?? new Map<SightCondition, Set<string>>();
  const set = byName.get(name) ?? new Set<string>();
  if (active) set.add(id); else set.delete(id);
  byName.set(name, set);
  tracked.set(cid, byName);
}

function has(cid: string, id: string, name: SightCondition): boolean {
  const creature = fightOf(cid, id)?.findParticipant(id)?.creature;
  return creature ? creature.conditions.some(c => c.name === name) : !!tracked.get(cid)?.get(name)?.has(id);
}

export const isInvisible = (cid: string, id: string) => has(cid, id, 'Invisible');

/**
 * Whether `viewerId` can see `subjectId`. A Blinded viewer sees nothing. A creature that is not Invisible is seen by anyone
 * (light and distance are the callers' own rules). An Invisible one is seen when it is outlined (Faerie Fire: "can't benefit
 * from the Invisible condition") or by a viewer with Blindsight or Truesight reaching it (`senses` on a stat block).
 * A hero's senses are the ones read off their sheet at fight join (Feral Senses' Blindsight). ponytail: a spell that grants
 * one (See Invisibility, level 2) is a hook the viewer side of this would read.
 */
export function canSeeSubject(cid: string, viewerId: string, subjectId: string): boolean {
  if (has(cid, viewerId, 'Blinded')) return false;
  if (!isInvisible(cid, subjectId)) return true;
  const engine = getStateEngine(cid);
  // See Invisibility on the viewer; Mind Spike on the subject, from this viewer.
  if (engine.hasHookOwnedBy(viewerId, 'seesInvisible')) return true;
  if (engine.getHooksOwnedBy(subjectId, 'revealedTo').some(h => h instanceof SightHook && h.casterId === viewerId)) return true;
  if (engine.getHooksOwnedBy(subjectId, 'grantAdvantage').some(h => h instanceof GrantAdvantageHook && h.outlines && h.activeNow(engine))) return true;
  const viewer = fightOf(cid, viewerId)?.findParticipant(viewerId);
  const senses = viewer?.creature?.senses ?? viewer?.senses ?? [];
  return senses.some(s => (s.kind === 'blindsight' || s.kind === 'truesight') && withinFt(cid, viewerId, subjectId, s.rangeFt));
}

/** `subjectId` is Invisible and `viewerId` cannot see through it: the viewer neither targets it nor attacks it without Disadvantage. */
export const hiddenFrom = (cid: string, viewerId: string, subjectId: string) => isInvisible(cid, subjectId) && !canSeeSubject(cid, viewerId, subjectId);

/**
 * 2024 PHB Invisible: "Attack rolls against you have Disadvantage, and your attack rolls have Advantage. If a creature can
 * somehow see you, you don't gain this benefit against that creature." Feeds the d20's mode sources for whoever attacks whom.
 */
export function invisibleModeSources(cid: string, attackerId: string, targetId: string): RollModeSource[] {
  return [
    ...(hiddenFrom(cid, targetId, attackerId) ? [adv('Invisible')] : []),
    ...(hiddenFrom(cid, attackerId, targetId) ? [dis('Target Invisible')] : []),
  ];
}

/**
 * Why a spell cannot be aimed at these creatures, or undefined. A spell whose text says "a creature you can see" refuses an
 * Invisible one the caster cannot see (nothing is spent); an area spell is aimed at a point, so it is never refused here.
 */
export function sightBlocker(encounter: Encounter, cid: string, casterId: string, spell: Spell, targetIds: string[]): string | undefined {
  if (spell.combat?.area || !spellNeedsSight(spell)) return undefined;
  for (const id of targetIds) {
    const p = encounter.findParticipant(id);
    if (p && p.id !== casterId && hiddenFrom(cid, casterId, p.id)) return `You can't see ${p.name}: ${spell.name} needs a creature you can see`;
  }
  return undefined;
}
