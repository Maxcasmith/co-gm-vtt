import type { ActionResource, Character, Directive, Group, Manoeuvre, TargetRef } from 'shared';
import { ABILITY_DEFS, FAVORED_ENEMY_FEATURE, actionCostFromCastingTime, castableSlotLevels, combatFeatures, isConsumable, offhandAttackFor, parseRangeFeet, resourceCurrent, speedFt } from 'shared';
import type { Participant } from '../../domain/encounter.ts';
import type { TacticalContext } from '../ai/types.ts';
import { evaluateCondition, nearestEnemy, resolveTarget } from './conditionEvaluator.ts';
import { scoreDirective } from './scorer.ts';
import { walkParticipant } from '../runtime/movement.ts';
import { weaponFor } from '../runtime/ai.ts';
import { emitResources } from '../runtime/shared.ts';
import { resolvePlayerAbilityUse, resolvePlayerAttack, resolvePlayerSpellAttack, trySpendAction } from '../../socketHandlers/combat.ts';
import { resolvePlayerItemUse } from '../../socketHandlers/inventory.ts';
import { findSpell } from '../../routes/spells.ts';
import { fightOf, getStateEngine } from '../../state.ts';
import { getCharacter } from '../../storage.ts';
import { distanceFt, hpOf, maxHpOf, posOf, tokenKey } from '../ai/planEvaluator.ts';

const SAFETY_MAX_ITERATIONS = 20;

type Resource = 'movement' | ActionResource;

interface Candidate {
  manoeuvreId: string;
  directive: Directive;
  resource: Resource;
  /** The nearest "target" directive in scope resolved to a live participant, falling back to the manoeuvre's fixed `defaultTarget` if none is in scope — what this directive actually acts on. */
  target: Participant | undefined;
  /** The ref behind `target` when it came from an in-scope "target" directive (undefined if `target` is just the manoeuvre default) — "move" uses this to know whether it has a local override to re-resolve after moving changes positions. */
  targetRef: TargetRef | undefined;
}

/**
 * Move spends movement; Dash/Disengage/Dodge are always the action (PHB); a weapon swing is
 * always an action too, an off-hand swing (Two-Weapon Fighting / Martial Arts) the bonus action; a spell's real cost depends on the spell (matches
 * resolvePlayerSpellAttack's own `actionCostOverride ?? actionCostFromCastingTime` classification,
 * so a bonus-action spell here is never mistaken for competing with an action-cost attack); a
 * consumable's cost is whatever that item declares (`Consumable.actionCost`). A "reaction" spell
 * never becomes eligible below (nothing tracks a reaction resource on the actor's own turn), but
 * is still classified correctly for the AI tab's conflict warning.
 */
function directiveResource(directive: Directive, character: Character): Resource {
  if (directive.kind === 'move') return 'movement';
  if (directive.kind === 'attackWithOffhand') return 'bonusAction';
  if (directive.kind === 'attackWithWeapon' || directive.kind === 'dash' || directive.kind === 'disengage' || directive.kind === 'dodge') return 'action';
  if (directive.kind === 'target') return 'action'; // unreachable — walkGroup never pushes a "target" directive as a candidate
  if (directive.kind === 'useConsumable') {
    const item = character.inventory?.find(i => i.id === directive.itemId);
    return item && isConsumable(item) ? item.actionCost : 'action';
  }
  if (directive.kind === 'useFeature') return combatFeatures(character).find(f => f.key === directive.featureKey)?.actionCost ?? 'action';
  const spell = directive.spellName ? findSpell(directive.spellName) : undefined;
  return spell ? (spell.combat?.actionCostOverride ?? actionCostFromCastingTime(spell.castingTime) ?? 'action') : 'action';
}

/**
 * Walks one Group's children left to right, threading `gate` — the running when/or-when
 * accumulator — and pushes every Directive whose enclosing gate currently holds into `out`.
 * `isFirst` is this group's own position in its parent's children list: the first group ANDs its
 * own condition into the incoming gate ("when"), every later sibling ORs it in ("or when") — see
 * shared/types/tactics.ts's Group doc. Returns this group's own final gate so a caller processing
 * a sibling list can chain off it.
 *
 * `inheritedTargetRef` is the nearest "target" directive found so far — this group's own
 * preceding siblings take priority (a "target" child updates it for everything after, within this
 * list), falling back to whatever was already found in an ancestor's list otherwise. A nested
 * group's own scan never leaks back out to its parent's later siblings — only what the parent
 * passed *in* plus what it itself updates going forward. The group's own "when"/"or when"
 * condition resolves "target" against `inheritedTargetRef` too (what was in scope *before*
 * this group), not just `defaultTarget` — a Group's gate is one more consumer of the same target
 * system Move already used, not a separate hardcoded default.
 */
function walkGroup(
  group: Group, incomingGate: boolean, isFirst: boolean, character: Character, defaultTarget: Participant | undefined,
  ctx: TacticalContext, manoeuvreId: string, out: Candidate[],
  inheritedTargetRef: TargetRef | undefined,
): boolean {
  const scopedTarget = inheritedTargetRef ? (resolveTarget(inheritedTargetRef, ctx) ?? defaultTarget) : defaultTarget;
  const rawHolds = evaluateCondition(group.condition, character, scopedTarget, ctx);
  const ownHolds = group.negate ? !rawHolds : rawHolds;
  let gate = isFirst ? (incomingGate && ownHolds) : (incomingGate || ownHolds);

  let nearestTargetRef = inheritedTargetRef;
  group.children.forEach((child, i) => {
    if (child.type === 'group') {
      gate = walkGroup(child, gate, i === 0, character, defaultTarget, ctx, manoeuvreId, out, nearestTargetRef);
    } else if (child.kind === 'target') {
      nearestTargetRef = child.target;
    } else if (gate) {
      const directiveTarget = nearestTargetRef ? (resolveTarget(nearestTargetRef, ctx) ?? defaultTarget) : defaultTarget;
      out.push({ manoeuvreId, directive: child, resource: directiveResource(child, character), target: directiveTarget, targetRef: nearestTargetRef });
    }
  });
  return gate;
}

/**
 * Runs one directive's action/bonus-action slot. `target` is optional — only
 * attackWithWeapon/attackWithOffhand/castSpell need one; Disengage/Dodge act on the actor itself and Use Consumable
 * doesn't need a participant target at all.
 */
async function executeDirective(
  cid: string, actor: Participant, character: Character, directive: Directive, target: Participant | undefined,
): Promise<void> {
  if (directive.kind === 'attackWithWeapon') {
    if (!target) return;
    await resolvePlayerAttack(cid, {
      attackerId: actor.id, attackerName: actor.name, targetId: target.id, weapon: weaponFor(character),
    });
    return;
  }
  if (directive.kind === 'attackWithOffhand') {
    const offhand = offhandAttackFor(character);
    if (!target || !offhand) return;
    // Same payload CombatDock's off-hand / Monk bonus-strike buttons send.
    await resolvePlayerAttack(cid, {
      attackerId: actor.id, attackerName: actor.name, targetId: target.id, weapon: offhand.weapon,
      actionType: 'bonusAction', ...(offhand.isOffhand ? { isOffhand: true } : {}),
    });
    return;
  }
  if (directive.kind === 'castSpell') {
    if (!target) return;
    const spell = directive.spellName ? findSpell(directive.spellName) : undefined;
    if (!spell) return;
    // Lowest free slot that fits — the AI never upcasts on purpose. No free slot: cast at the
    // spell's own level and let trySpendSpellCast refuse it (or spend a Magic Initiate charge).
    const slotLevel = spell.level === 0 ? 0 : castableSlotLevels(character, spell.level)[0] ?? spell.level;
    await resolvePlayerSpellAttack(cid, {
      casterId: actor.id, casterName: actor.name, targetIds: [target.id], spell, slotLevel,
    });
    return;
  }
  if (directive.kind === 'useFeature') {
    // Favored Enemy is a Hunter's Mark cast (combat.ts spends the free use instead of a slot).
    if (directive.featureKey === FAVORED_ENEMY_FEATURE) {
      const spell = findSpell("Hunter's Mark");
      if (!target || !spell) return;
      await resolvePlayerSpellAttack(cid, { casterId: actor.id, casterName: actor.name, targetIds: [target.id], spell, slotLevel: 1 });
      return;
    }
    const ability = directive.featureKey ? ABILITY_DEFS[directive.featureKey] : undefined;
    if (!ability) return;
    // An ally ability (Lay on Hands, Bardic Inspiration) acts on the directive's target; a pool
    // ability spends only what the target is missing rather than the whole pool.
    const ally = ability.target === 'ally' ? target : undefined;
    if (ability.target === 'ally' && !ally) return;
    await resolvePlayerAbilityUse(cid, {
      casterId: actor.id, abilityKey: ability.key, targetId: ally?.id,
      chosenAmount: ally && ability.amountChoice ? Math.max(1, maxHpOf(ally) - hpOf(ally)) : undefined,
    });
    return;
  }
  if (directive.kind === 'disengage') {
    // Real hook: blocks Opportunity Attacks against the actor for the rest of this turn (checkOpportunityAttacks in runtime.ts), cleared automatically at their next refillResources.
    actor.disengaging = true;
    return;
  }
  if (directive.kind === 'useConsumable') {
    if (!directive.itemId) return;
    await resolvePlayerItemUse(cid, { characterId: actor.id, characterName: actor.name, itemId: directive.itemId });
  }
  // 'dodge' — same badge the human Dodge button sets (combat:standardAction:used); attacks against
  // a 'Dodging' participant roll with Disadvantage (targetModeSources).
  if (directive.kind === 'dodge' && !actor.activeEffects.includes('Dodging')) {
    actor.activeEffects.push('Dodging');
    emitResources(cid, actor);
  }
}

/** Farthest a directive's target can be and still be acted on this instant — the weapon's long range, or the spell's range ('Self'/0 skips the check, the spell centres on the caster). Infinity for directives that don't need a target in reach. */
function reachFt(directive: Directive, character: Character): number {
  if (directive.kind === 'attackWithWeapon' || directive.kind === 'attackWithOffhand') {
    const weapon = directive.kind === 'attackWithWeapon' ? weaponFor(character) : offhandAttackFor(character)?.weapon;
    return weapon ? (weapon.extendedRange ?? weapon.range) : -1;
  }
  if (directive.kind === 'castSpell' || (directive.kind === 'useFeature' && directive.featureKey === FAVORED_ENEMY_FEATURE)) {
    const spell = findSpell(directive.kind === 'castSpell' ? directive.spellName ?? '' : "Hunter's Mark");
    const ft = spell ? parseRangeFeet(spell.range) : 0;
    return ft > 0 ? ft : Infinity;
  }
  return Infinity;
}

/**
 * A "Use Feature" directive only fires with a use left and when it isn't already running — a
 * second Rage would just burn a use, and a mark already held moves free through "Cast a spell".
 */
function featureUsable(cid: string, actor: Participant, character: Character, directive: Directive): boolean {
  if (directive.featureKey === FAVORED_ENEMY_FEATURE) {
    const marking = character.conditions?.some(c => c.name === 'Concentrating' && c.concentration?.spellName === "Hunter's Mark");
    return resourceCurrent(character, FAVORED_ENEMY_FEATURE) > 0 && !marking;
  }
  const ability = directive.featureKey ? ABILITY_DEFS[directive.featureKey] : undefined;
  if (!ability || !combatFeatures(character).some(f => f.key === ability.key)) return false;
  return resourceCurrent(character, ability.resourceKey) > 0 && !getStateEngine(cid).hasHookFromSource(actor.id, ability.label);
}

/**
 * Plays out an aiControlled character's turn as a loop: while the actor still has any of action /
 * bonus action / reaction / movement, every manoeuvre's tree is walked fresh, directives whose
 * resource is already spent (read off the Participant's real budget, not a shadow copy) or whose
 * target is out of reach are filtered out, the survivors are scored (combat/tactics/scorer.ts), the
 * winner executes and its resource is spent, then it looks again — so the plan can pivot mid-turn
 * (a miss, a kill, having moved). The turn ends only when nothing is left that can execute.
 *
 * A directive that ran without changing anything (a Move that went 0ft, an attack the resolver
 * refused — no ammo, no slot, dead target) is struck for the rest of the turn, otherwise it would
 * win every re-score and starve everything below it.
 */
export async function runManoeuvres(cid: string, actor: Participant, character: Character, ctx: TacticalContext): Promise<void> {
  // Drops any pre-tree manoeuvre saved before `root` existed — stale shape, not real player data.
  // `defaultTarget` is newer still and additive, so it's defaulted rather than treated as another reason to drop.
  const manoeuvres: Manoeuvre[] = (character.tactics ?? [])
    .filter(m => m.root?.type === 'group')
    .map(m => ({ ...m, defaultTarget: (m.defaultTarget && typeof m.defaultTarget === 'object') ? m.defaultTarget : { strategy: 'closestEnemy' as const } }));
  const struck = new Set<Directive>();

  let movementFt = character.conditions?.some(c => c.name === 'Restrained') ? 0 : speedFt(character);
  const hasResource = (r: Resource): boolean => r === 'movement' ? movementFt > 0 : actor.hasResource(r);

  for (let i = 0; i < SAFETY_MAX_ITERATIONS; i++) {
    if (!fightOf(cid, actor.id) || actor.isDown()) return;
    if (!(['action', 'bonusAction', 'reaction', 'movement'] as const).some(hasResource)) return;
    // Re-read every pass — the last directive may have changed HP (potion), slots (spell) or inventory (ammo, item used up).
    character = (await getCharacter(cid, actor.id)) ?? character;

    const candidates: Candidate[] = [];
    for (const manoeuvre of manoeuvres) {
      const manoeuvreTarget = resolveTarget(manoeuvre.defaultTarget, ctx) ?? nearestEnemy(ctx);
      walkGroup(manoeuvre.root, true, true, character, manoeuvreTarget, ctx, manoeuvre.id, candidates, undefined);
    }
    const selfPos = posOf(ctx, ctx.actor);
    const eligible = candidates.filter(c => {
      // Reaction-cast spells are offered mid-resolution by ReactionOfferHook, never initiated on the actor's own turn.
      if (struck.has(c.directive) || c.resource === 'reaction' || !hasResource(c.resource)) return false;
      if (c.directive.kind === 'useFeature' && !featureUsable(cid, actor, character, c.directive)) return false;
      const reach = reachFt(c.directive, character);
      if (reach < 0) return false; // off-hand directive with nothing in the off hand to swing
      if (reach === Infinity) return true;
      const targetPos = c.target && posOf(ctx, c.target);
      return !selfPos || !targetPos || distanceFt(selfPos, targetPos) <= reach;
    });
    if (!eligible.length) return;

    const scored = eligible.map(c => ({ ...c, score: scoreDirective(c, character, ctx) }));
    scored.sort((a, b) => b.score - a.score);
    const chosen = scored[0]!;

    if (chosen.directive.kind === 'move') {
      const moveTarget = (chosen.targetRef ? resolveTarget(chosen.targetRef, ctx) : undefined) ?? chosen.target;
      const intent = chosen.directive.direction === 'away' ? 'retreat' : 'approach';
      const targetPos = moveTarget && posOf(ctx, moveTarget);
      let movedFt = 0;
      if (selfPos && targetPos) {
        const stopAtRangeFt = intent === 'approach' ? weaponFor(character).range : 0;
        const newPos = await walkParticipant(cid, actor, selfPos, intent, targetPos, movementFt, stopAtRangeFt, character.conditions);
        movedFt = distanceFt(selfPos, newPos);
        movementFt = Math.max(0, movementFt - movedFt);
        ctx.positions[tokenKey(actor)] = newPos;
      }
      if (movedFt === 0) struck.add(chosen.directive);
      continue;
    }

    if (chosen.resource === 'movement') continue; // unreachable — only "move" costs movement
    const cost = chosen.resource;
    const budget = (): string => `${actor.actionsRemaining}/${actor.bonusActionsRemaining}/${actor.reactionsRemaining}`;
    const before = budget();
    if (chosen.directive.kind === 'dash' || chosen.directive.kind === 'disengage' || chosen.directive.kind === 'dodge') {
      // No resolver of their own to spend in — spend here, same gate the human path uses.
      // Attacks/spells/consumables spend inside their resolvers (item cost comes off the item itself).
      if (!trySpendAction(cid, actor.id, cost)) { struck.add(chosen.directive); continue; }
    }
    if (chosen.directive.kind === 'dash') {
      // No server-side hook exists for human Dash either (client-only `vtt:movement:gained`, see
      // CombatDock) — the AI turn is server-authoritative already, so this just grants it directly.
      movementFt += speedFt(character);
      continue;
    }

    await executeDirective(cid, actor, character, chosen.directive, chosen.target);
    // Resolver bailed before spending (blocked, no slot, target already dead) — don't retry it.
    if (budget() === before) struck.add(chosen.directive);
  }
}
