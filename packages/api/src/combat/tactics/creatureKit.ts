import type { Directive, EnemyAction } from 'shared';
import { grapplerOf } from 'shared';
import type { Creature } from '../../domain/creature.ts';
import type { Participant } from '../../domain/encounter.ts';
import type { TacticalContext } from '../ai/types.ts';
import { evaluatePlan, livingOpposing, distanceFt, posOf, tokenKey, MELEE_REACH_FT } from '../ai/planEvaluator.ts';
import { executeSpecialAction } from '../ai/executor.ts';
import { resolveCreatureAttack } from '../runtime/ai.ts';
import { tryEscapeGrapple } from '../runtime/grapple.ts';
import { effectiveSpeedFor } from '../runtime/statusEffects.ts';
import { emitResources } from '../runtime/shared.ts';
import { trySpendAction } from '../../socketHandlers/combat.ts';
import { normalizeManoeuvres, type ActorKit, type Resource } from './executionLoop.ts';

/**
 * Hostile adjacent to an actor about to move away takes an Opportunity Attack unless it Disengaged
 * first — these three scores make Disengage (above any action's 1–20 score: a trapped caster should
 * run, not cast point-blank) fire before the retreat, and the retreat before a wasted bare walk.
 */
const DISENGAGE_SCORE = 25;
const RETREAT_SCORE = 5;
const RETREAT_PROVOKING_SCORE = -1;
/** Beats nothing, loses to any real action (evaluatePlan scores start at 1). */
const MOVE_SCORE = 0.5;

/** The attack's reach — an unset `range` is a melee swing. */
const attackRangeFt = (a: Creature['attacks'][number]): number => a.range ?? MELEE_REACH_FT;

/** Whether `action` is aimed at this kind of target (heal/buff → own side, aoe/debuff → opposing, summon → itself). */
function fitsTarget(action: EnemyAction, actor: Participant, target: Participant | undefined): boolean {
  if (!target) return false;
  switch (action.kind) {
    case 'aoe':
    case 'debuff': return target.teamId !== actor.teamId;
    case 'heal':
    case 'buff': return target.teamId === actor.teamId;
    case 'summon': return target.id === actor.id;
  }
}

/**
 * The actions[] entry a "cast" directive means right now: named by `directive.spellName` if set,
 * else whichever fits the target and scores best. Zero-impact options (a heal on a full-HP ally,
 * an AoE that hits nobody, a summon before it's due) are dropped, so a directive with nothing
 * worth doing is simply ineligible rather than wasted.
 */
function pickAction(creature: Creature, actor: Participant, directive: Directive, target: Participant | undefined, ctx: TacticalContext): { action: EnemyAction; score: number } | undefined {
  let best: { action: EnemyAction; score: number } | undefined;
  for (const action of creature.actions) {
    if (directive.spellName && action.name.toLowerCase() !== directive.spellName.toLowerCase()) continue;
    if (!fitsTarget(action, actor, target)) continue;
    if (action.kind === 'summon' && ctx.round - creature.lastDamagedRound < action.triggerRoundsUnchallenged) continue;
    const score = evaluatePlan({ id: action.id, movement: 'hold', actionRef: { source: 'action', actionId: action.id }, targetId: target!.id }, ctx);
    if (action.kind !== 'summon' && score <= 1) continue; // BASELINE_SCORE: nothing swung
    if (!best || score > best.score) best = { action, score };
  }
  return best;
}

/** Best swing the target is within reach of, scored on the same currency as pickAction. */
function pickAttack(creature: Creature, actor: Participant, target: Participant, ctx: TacticalContext): { index: number; score: number } | undefined {
  const self = posOf(ctx, actor);
  const there = posOf(ctx, target);
  const dist = self && there ? distanceFt(self, there) : 0;
  let best: { index: number; score: number } | undefined;
  creature.attacks.forEach((a, index) => {
    if (attackRangeFt(a) < dist) return;
    const score = evaluatePlan({ id: `atk${index}`, movement: 'hold', actionRef: { source: 'attack', index }, targetId: target.id }, ctx);
    if (!best || score > best.score) best = { index, score };
  });
  return best;
}

/** The enemy-creature side of ActorKit: attacks[] and actions[] stand in for weapons and spells. */
export function creatureKit(cid: string, actor: Participant, creature: Creature, ctx: TacticalContext): ActorKit {
  const adjacentHostile = (): boolean => {
    const self = posOf(ctx, actor);
    return !!self && livingOpposing(ctx).some(p => { const q = posOf(ctx, p); return !!q && distanceFt(self, q) <= MELEE_REACH_FT; });
  };
  const maxAttackRangeFt = (): number => creature.attacks.reduce((m, a) => Math.max(m, attackRangeFt(a)), 0);

  return {
    self: () => ({ id: actor.id, conditions: creature.conditions }),
    tactics: () => normalizeManoeuvres(creature.tactics),
    movementFt: async () => Math.max(0, (await effectiveSpeedFor(cid, actor.id, creature.speed)) - actor.standUpCostFt),
    refresh: async () => {},
    resource: (d): Resource => d.kind === 'move' ? 'movement' : 'action',
    reach: (d, target) => {
      if (d.kind === 'attackWithWeapon') return creature.attacks.length ? maxAttackRangeFt() : -1;
      if (d.kind === 'castSpell') {
        const picked = target && pickAction(creature, actor, d, target, ctx);
        if (!picked) return -1;
        return picked.action.kind === 'summon' ? Infinity : picked.action.range;
      }
      if (d.kind === 'useFeature' || d.kind === 'useConsumable' || d.kind === 'attackWithOffhand') return -1;
      return Infinity;
    },
    usable: () => true,
    score: (d, target, c) => {
      switch (d.kind) {
        case 'attackWithWeapon': return (target && pickAttack(creature, actor, target, c)?.score) || 0;
        case 'castSpell': return (target && pickAction(creature, actor, d, target, c)?.score) || 0;
        case 'disengage': return adjacentHostile() ? DISENGAGE_SCORE : 0;
        case 'move':
          if (d.direction !== 'away') return MOVE_SCORE;
          return adjacentHostile() && !actor.disengaging ? RETREAT_PROVOKING_SCORE : RETREAT_SCORE;
        default: return MOVE_SCORE;
      }
    },
    execute: async (d, target) => {
      if (d.kind === 'disengage') { actor.disengaging = true; return; }
      if (d.kind === 'dodge') {
        if (!actor.activeEffects.includes('Dodging')) { actor.activeEffects.push('Dodging'); emitResources(cid, actor); }
        return;
      }
      if (!target) return;
      if (d.kind === 'attackWithWeapon') {
        const picked = pickAttack(creature, actor, target, ctx);
        if (!picked) return;
        if (!trySpendAction(cid, actor.id, 'action')) return;
        // Held by a grapple, it spends its action trying to break free unless it's going after the grappler itself.
        const grappler = grapplerOf(creature.conditions);
        if (grappler && grappler !== target.id) { await tryEscapeGrapple(cid, actor); return; }
        await resolveCreatureAttack(cid, actor, creature, creature.attacks[picked.index]!, target, ctx.positions, ctx.positions[tokenKey(target)]);
        return;
      }
      if (d.kind === 'castSpell') {
        const picked = pickAction(creature, actor, d, target, ctx);
        if (!picked || !trySpendAction(cid, actor.id, 'action')) return;
        await executeSpecialAction(cid, actor, picked.action, target, ctx.round);
      }
    },
    approachStopFt: () => creature.actions.reduce((m, a) => a.kind === 'aoe' || a.kind === 'debuff' ? Math.max(m, a.range) : m, maxAttackRangeFt()),
    conditions: () => creature.conditions,
  };
}
