import type { ActionResource, ActiveCondition, Character, Directive, Group, Manoeuvre, Spell, TargetRef } from 'shared';
import { ABILITY_DEFS, FAVORED_ENEMY_FEATURE, abilityUsesLeft, featureSpellFor, unarmedStrikeFor, actionCostFromCastingTime, aiCastRoute, castableSlotLevels, combatFeatures, isConsumable, offhandAttackFor, spellRangeFeet, resourceCurrent, speedFt } from 'shared';
import type { Participant } from '../../domain/encounter.ts';
import type { TacticalContext } from '../ai/types.ts';
import { evaluateCondition, nearestEnemy, resolveTarget, type SelfRef } from './conditionEvaluator.ts';
import { areaPlan, scoreDirective } from './scorer.ts';
import { walkParticipant } from '../runtime/movement.ts';
import { effectiveSpeedFor } from '../runtime/statusEffects.ts';
import { weaponFor } from '../runtime/ai.ts';
import { emitResources } from '../runtime/shared.ts';
import { resolvePlayerAbilityUse, resolvePlayerAttack, resolvePlayerSpellAttack, resolvePlayerSpellCast, trySpendAction } from '../../socketHandlers/combat.ts';
import { resolvePlayerItemUse } from '../../socketHandlers/inventory.ts';
import { findSpell, spellFor } from '../../routes/spells.ts';
import { fightOf, getStateEngine } from '../../state.ts';
import { getCharacter } from '../../storage.ts';
import { distanceFt, gapBetween, hpOf, maxHpOf, posOf, tokenKey } from '../ai/planEvaluator.ts';

const SAFETY_MAX_ITERATIONS = 20;

/** 'free' costs nothing from the turn's budget (Action Surge) — its pool is checked in featureUsable. */
export type Resource = 'movement' | 'free' | ActionResource;

/**
 * Everything the turn loop needs to know about the actor that differs between a party Character
 * (spell slots, weapons, features) and a stat-block Creature (attacks[], actions[]). The loop —
 * walking the Manoeuvre trees, gating, scoring, spending resources, moving — is shared; each side
 * supplies only its own meaning for "what does this directive cost / reach / score / do".
 */
export interface ActorKit {
  /** Identity + conditions the tree's own-status gates read. Re-read after `refresh`. */
  self(): SelfRef;
  tactics(): Manoeuvre[];
  /** Movement available at turn start (0 when held in place). */
  /** Speed this turn after conditions and speedModifier hooks (Restrained, Ray of Frost, Sleep). */
  movementFt(): Promise<number>;
  /** Fresh HP/slots/inventory before each decision — a directive may have changed them. */
  refresh(): Promise<void>;
  resource(directive: Directive): Resource;
  /** Farthest the directive can act on `target`: Infinity = needs no reach, negative = can't be done at all. */
  reach(directive: Directive, target: Participant | undefined): number;
  usable(directive: Directive): boolean;
  score(directive: Directive, target: Participant | undefined, ctx: TacticalContext): number;
  execute(directive: Directive, target: Participant | undefined, ctx: TacticalContext): Promise<void>;
  /** An approach move stops once within this many feet of its target. */
  approachStopFt(): number;
  conditions(): ActiveCondition[] | undefined;
  /** Its Intelligence score — how surely it picks the best option (pickByWits). */
  wits(): number;
}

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
  const spell = directive.spellName ? spellFor(character, directive.spellName) : undefined;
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
  group: Group, incomingGate: boolean, isFirst: boolean, kit: ActorKit, defaultTarget: Participant | undefined,
  ctx: TacticalContext, manoeuvreId: string, out: Candidate[],
  inheritedTargetRef: TargetRef | undefined,
): boolean {
  const scopedTarget = inheritedTargetRef ? (resolveTarget(inheritedTargetRef, ctx) ?? defaultTarget) : defaultTarget;
  const rawHolds = evaluateCondition(group.condition, kit.self(), scopedTarget, ctx);
  const ownHolds = group.negate ? !rawHolds : rawHolds;
  let gate = isFirst ? (incomingGate && ownHolds) : (incomingGate || ownHolds);

  let nearestTargetRef = inheritedTargetRef;
  group.children.forEach((child, i) => {
    if (child.type === 'group') {
      gate = walkGroup(child, gate, i === 0, kit, defaultTarget, ctx, manoeuvreId, out, nearestTargetRef);
    } else if (child.kind === 'target') {
      nearestTargetRef = child.target;
    } else if (gate) {
      const directiveTarget = nearestTargetRef ? (resolveTarget(nearestTargetRef, ctx) ?? defaultTarget) : defaultTarget;
      out.push({ manoeuvreId, directive: child, resource: kit.resource(child), target: directiveTarget, targetRef: nearestTargetRef });
    }
  });
  return gate;
}

/**
 * Runs one directive's action/bonus-action slot. `target` is optional — only
 * attackWithWeapon/attackWithOffhand/castSpell need one; Disengage/Dodge act on the actor itself and Use Consumable
 * doesn't need a participant target at all.
 */
export async function executeDirective(
  cid: string, actor: Participant, character: Character, directive: Directive, target: Participant | undefined, ctx: TacticalContext,
): Promise<void> {
  if (directive.kind === 'attackWithWeapon') {
    if (!target) return;
    // No one to pick a Cleave's second creature from the HUD — it swings at once.
    await resolvePlayerAttack(cid, {
      attackerId: actor.id, attackerName: actor.name, targetId: target.id, weapon: weaponFor(character),
    }, { autoCleave: true });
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
    const spell = directive.spellName ? spellFor(character, directive.spellName) : undefined;
    if (!spell) return;
    // Lowest free slot that fits — the AI never upcasts on purpose. No free slot: cast at the
    // spell's own level and let trySpendSpellCast refuse it (or spend a Magic Initiate charge).
    const slotLevel = spell.level === 0 ? 0 : castableSlotLevels(character, spell.level)[0] ?? spell.level;
    // The same handler a human's click reaches: an attack roll for an attack spell, a save for a save spell, and so on.
    const route = aiCastRoute(spell);
    if (route === 'attack') await resolvePlayerSpellAttack(cid, { casterId: actor.id, casterName: actor.name, targetIds: [target.id], spell, slotLevel });
    else if (route === 'area') {
      // The template goes where the human UI would put it; everyone inside is a target, ours included.
      const placed = areaPlan(character, spell, ctx);
      if (placed && placed.net > 0) await resolvePlayerSpellCast(cid, {
        casterId: actor.id, casterName: actor.name, spell, slotLevel, targetIds: placed.inside.map(p => p.id),
        originGx: placed.originGx, originGy: placed.originGy, aimGx: placed.aimGx, aimGy: placed.aimGy,
      });
    } else if (route) await resolvePlayerSpellCast(cid, { casterId: actor.id, casterName: actor.name, spell, slotLevel, targetIds: [route === 'self' ? actor.id : target.id] });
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
    // Flurry of Blows: the two Unarmed Strikes it bought, at the manoeuvre's enemy, while it stands.
    if (ability.flurry && target && target.teamId !== actor.teamId) {
      while (actor.flurryLeft > 0 && !target.isDown()) {
        const before = actor.flurryLeft;
        await resolvePlayerAttack(cid, { attackerId: actor.id, attackerName: actor.name, targetId: target.id, weapon: unarmedStrikeFor(character), actionType: 'bonusAction', flurry: true });
        if (actor.flurryLeft === before) break; // refused (out of reach): don't loop
      }
    }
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
    const spell = directive.kind === 'castSpell' ? spellFor(character, directive.spellName ?? '') : findSpell("Hunter's Mark");
    const ft = spell ? spellRangeFeet(spell, character.level) : 0;
    // An area spell is placed by areaPlan, wherever it catches the most; the directive's own target doesn't gate it.
    if (spell?.combat?.area) return Infinity;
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
  // Action Surge waits until the action is spent, so the surge always extends the turn rather than sitting unused.
  if (ability.grantsAction && actor.actionsRemaining > 0) return false;
  if (ability.activeEffect && actor.activeEffects.includes(ability.activeEffect)) return false;
  if (ability.firstAttackOnly && actor.attackRolledThisTurn) return false;
  return abilityUsesLeft(character, ability) > 0 && !getStateEngine(cid).hasHookFromSource(actor.id, ability.label);
}

/** A "Cast a spell" directive is only usable for a spell the AI has a click shape for (aiCastRoute) — and a feature spell only with its pool not empty. */
function castableByAi(character: Character, spellName: string | undefined): boolean {
  const spell = spellName ? spellFor(character, spellName) : undefined;
  const feature = spellName ? featureSpellFor(spellName) : undefined;
  return !!spell && aiCastRoute(spell) !== undefined && (!feature || resourceCurrent(character, feature.resourceKey) > 0 || (!!feature.altResourceKey && resourceCurrent(character, feature.altResourceKey) > 0));
}

/** The party-member side of ActorKit: spell slots, equipped weapon, features and consumables, all read off the Character record (re-read from storage every decision). */
function characterKit(cid: string, actor: Participant, initial: Character): ActorKit {
  let character = initial;
  return {
    self: () => character,
    // Drops any pre-tree manoeuvre saved before `root` existed — stale shape, not real player data.
    // `defaultTarget` is newer still and additive, so it's defaulted rather than treated as another reason to drop.
    tactics: () => normalizeManoeuvres(character.tactics),
    movementFt: async () => Math.max(0, (await effectiveSpeedFor(cid, actor.id, speedFt(character))) - actor.standUpCostFt),
    refresh: async () => { character = (await getCharacter(cid, actor.id)) ?? character; },
    resource: d => directiveResource(d, character),
    reach: d => reachFt(d, character),
    // A Two-Weapon Fighting off-hand swing follows the Attack action (combat.ts refuses it before).
    usable: d => d.kind === 'castSpell' ? castableByAi(character, d.spellName)
      : d.kind === 'attackWithOffhand' ? !offhandAttackFor(character)?.isOffhand || actor.attackActionTaken
      : d.kind !== 'useFeature' || featureUsable(cid, actor, character, d),
    score: (directive, target, ctx) => scoreDirective({ directive, target }, character, ctx),
    execute: (d, target, ctx) => executeDirective(cid, actor, character, d, target, ctx),
    approachStopFt: () => weaponFor(character).range,
    conditions: () => character.conditions,
    wits: () => SHARP_WITS, // an ally plays its player's tactics exactly
  };
}

/** Fills in `defaultTarget` on manoeuvres saved before it existed and drops pre-`root` shapes. */
export function normalizeManoeuvres(tactics: Manoeuvre[] | undefined): Manoeuvre[] {
  return (tactics ?? [])
    .filter(m => m.root?.type === 'group')
    .map(m => ({ ...m, defaultTarget: (m.defaultTarget && typeof m.defaultTarget === 'object') ? m.defaultTarget : { strategy: 'closestEnemy' as const } }));
}

/**
 * Where an approach stops: within reach of what its own manoeuvre means to do on arrival — "Close and
 * strike" walks into melee even when the actor also owns a 60 ft spell elsewhere (the Pale Count stood
 * 60 ft off, out of his own claws' reach, every turn). A bare move with nothing beside it ("Close to
 * range") falls back to the kit's longest useful reach.
 */
function approachStopFt(kit: ActorKit, candidates: Candidate[], move: Candidate): number {
  const reaches = candidates
    .filter(c => c.manoeuvreId === move.manoeuvreId && c.directive.kind !== 'move')
    .map(c => kit.reach(c.directive, c.target))
    .filter(r => r >= 0 && r !== Infinity);
  return reaches.length ? Math.max(...reaches) : kit.approachStopFt();
}

/** At this Intelligence or above it always takes the best option. */
const SHARP_WITS = 18;

/**
 * Intelligence picks the move: real options (score 1+, the baseline) that score at least INT/18 of the best go in a pool
 * and one is drawn at random — INT 18+ only the best, the Count's 13 anything within ~72% of it, a zombie's 3 nearly
 * anything that does something. Below the baseline (moves, a retreat) there is nothing to weigh and the best stands.
 * `scored` is best first.
 */
export function pickByWits<T extends { score: number }>(scored: T[], wits: number): T {
  const floor = Math.max(1, scored[0]!.score * Math.min(1, wits / SHARP_WITS));
  const pool = scored.filter(c => c.score >= floor);
  return pool[Math.floor(Math.random() * pool.length)] ?? scored[0]!;
}

/** Plays out an aiControlled party member's turn — see runTurn. */
export async function runManoeuvres(cid: string, actor: Participant, character: Character, ctx: TacticalContext): Promise<void> {
  await runTurn(cid, actor, characterKit(cid, actor, character), ctx);
}

/**
 * Plays out one turn as a loop: while the actor still has any of action / bonus action / reaction /
 * movement, every manoeuvre's tree is walked fresh, directives whose resource is already spent
 * (read off the Participant's real budget, not a shadow copy) or whose target is out of reach are
 * filtered out, the survivors are scored (kit.score), the winner executes and its resource is
 * spent, then it looks again — so the plan can pivot mid-turn (a miss, a kill, having moved). The
 * turn ends only when nothing is left that can execute. Party allies and enemy creatures both run
 * through here; the kit is the only thing that differs.
 *
 * A directive that ran without changing anything (a Move that went 0ft, an attack the resolver
 * refused — no ammo, no slot, dead target) is struck for the rest of the turn, otherwise it would
 * win every re-score and starve everything below it.
 */
export async function runTurn(cid: string, actor: Participant, kit: ActorKit, ctx: TacticalContext): Promise<void> {
  const manoeuvres = kit.tactics();
  const struck = new Set<Directive>();

  let movementFt = await kit.movementFt();
  const hasResource = (r: Resource): boolean => r === 'free' || (r === 'movement' ? movementFt > 0 : actor.hasResource(r));
  // Extra Attack: the Attack action already taken still has attacks in it (Participant.attacksLeft, trySpendAttack).
  const canPay = (c: Pick<Candidate, 'resource' | 'directive'>): boolean => hasResource(c.resource) || (c.resource === 'action' && c.directive.kind === 'attackWithWeapon' && actor.attacksLeft > 0);

  for (let i = 0; i < SAFETY_MAX_ITERATIONS; i++) {
    if (!fightOf(cid, actor.id) || fightOf(cid, actor.id)?.cinematic || actor.isDown()) return;
    if (!(['action', 'bonusAction', 'reaction', 'movement'] as const).some(hasResource) && actor.attacksLeft <= 0) return;
    await kit.refresh();

    const candidates: Candidate[] = [];
    for (const manoeuvre of manoeuvres) {
      const manoeuvreTarget = resolveTarget(manoeuvre.defaultTarget, ctx) ?? nearestEnemy(ctx);
      walkGroup(manoeuvre.root, true, true, kit, manoeuvreTarget, ctx, manoeuvre.id, candidates, undefined);
    }
    const selfPos = posOf(ctx, ctx.actor);
    const eligible = candidates.filter(c => {
      // Reaction-cast spells are offered mid-resolution by ReactionOfferHook, never initiated on the actor's own turn.
      if (struck.has(c.directive) || c.resource === 'reaction' || !canPay(c)) return false;
      if (!kit.usable(c.directive)) return false;
      const reach = kit.reach(c.directive, c.target);
      if (reach < 0) return false; // nothing to swing/cast with
      if (reach === Infinity) return true;
      const targetPos = c.target && posOf(ctx, c.target);
      return !selfPos || !targetPos || gapBetween(ctx, actor, c.target!) <= reach;
    });
    if (!eligible.length) return;

    const scored = eligible.map(c => ({ ...c, score: kit.score(c.directive, c.target, ctx) }));
    scored.sort((a, b) => b.score - a.score);
    // A free feature the tactics name goes first once its gates pass: it costs nothing, and some only count before
    // the swing (Reckless Attack), others only after the action is spent (Action Surge — featureUsable gates that).
    const chosen = scored.find(c => c.resource === 'free' && c.score > 0) ?? pickByWits(scored, kit.wits());

    if (chosen.directive.kind === 'move') {
      const moveTarget = (chosen.targetRef ? resolveTarget(chosen.targetRef, ctx) : undefined) ?? chosen.target;
      const intent = chosen.directive.direction === 'away' ? 'retreat' : 'approach';
      const targetPos = moveTarget && posOf(ctx, moveTarget);
      let movedFt = 0;
      if (selfPos && targetPos) {
        const stopAtRangeFt = intent === 'approach' ? approachStopFt(kit, candidates, chosen) : 0;
        const newPos = await walkParticipant(cid, actor, selfPos, intent, targetPos, movementFt, stopAtRangeFt, kit.conditions());
        movedFt = distanceFt(selfPos, newPos);
        movementFt = Math.max(0, movementFt - movedFt);
        ctx.positions[tokenKey(actor)] = newPos;
      }
      if (movedFt === 0) struck.add(chosen.directive);
      continue;
    }

    if (chosen.resource === 'movement') continue; // unreachable — only "move" costs movement
    const cost = chosen.resource;
    if (cost === 'free') { // no budget to spend from up front; its resolver adds to it
      const before = actor.actionsRemaining;
      await kit.execute(chosen.directive, chosen.target, ctx);
      if (actor.actionsRemaining === before) struck.add(chosen.directive);
      continue;
    }
    const budget = (): string => `${actor.actionsRemaining}/${actor.bonusActionsRemaining}/${actor.reactionsRemaining}/${actor.attacksLeft}`;
    const before = budget();
    if (chosen.directive.kind === 'dash' || chosen.directive.kind === 'disengage' || chosen.directive.kind === 'dodge') {
      // No resolver of their own to spend in — spend here, same gate the human path uses.
      // Attacks/spells/consumables spend inside their resolvers (item cost comes off the item itself).
      if (!trySpendAction(cid, actor.id, cost)) { struck.add(chosen.directive); continue; }
    }
    if (chosen.directive.kind === 'dash') {
      // No server-side hook exists for human Dash either (client-only `vtt:movement:gained`, see
      // CombatDock) — the AI turn is server-authoritative already, so this just grants it directly.
      movementFt += await kit.movementFt();
      continue;
    }

    await kit.execute(chosen.directive, chosen.target, ctx);
    // Resolver bailed before spending (blocked, no slot, target already dead) — don't retry it.
    if (budget() === before) struck.add(chosen.directive);
  }
}
