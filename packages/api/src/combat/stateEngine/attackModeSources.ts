import type { RollModeSource } from 'shared';
import type { StateEngine } from './StateEngine.ts';
import { adv, dis } from '../dice.ts';
import { frightenedModeSources } from '../runtime/fear.ts';
import { invisibleModeSources } from '../runtime/invisibility.ts';
import { GrantAdvantageHook } from './hooks/GrantAdvantageHook.ts';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import { AbilityCheckModeHook } from './hooks/AbilityCheckModeHook.ts';

/**
 * Advantage/Disadvantage that spell hooks put on an attack roll, named for the log — the hook half
 * of an attack's d20 modes (conditions and obscurement are the callers' own). One definition for
 * every attacker: a player's weapon or spell attack, a creature's attack, an Opportunity Attack,
 * and the AI's expected-damage scorer all feed their rollD20 from here, so a hook (Frostbite,
 * Faerie Fire, Zephyr Strike) works the same whoever swings. This has to run before the die is
 * rolled, too early for the hook trigger chain.
 *
 *   target side:   grantAdvantage on the target (Faerie Fire, Guiding Bolt)
 *   attacker side: grantAdvantageSelf (Zephyr Strike), grantDisadvantageSelf (Vicious Mockery — any
 *                  attack roll), grantDisadvantageSelfWeapon (Frostbite — weapon attacks only),
 *                  grantAdvantageSelfSpellOnly (Innate Sorcery — spell attacks only).
 */
export function hookAttackModeSources(
  engine: StateEngine, attackerId: string, targetId: string, attackKind: 'weapon' | 'spell',
): RollModeSource[] {
  // A hook that spares one target (Compelled Duel spares the caster) doesn't count against that target.
  const first = (ownerId: string, kind: string) => engine.getHooksOwnedBy(ownerId, kind).find(h => h.activeNow(engine) && (!(h instanceof GrantAdvantageHook) || h.appliesAgainst(targetId, engine)))?.source;
  const targetGrant = first(targetId, 'grantAdvantage');
  const selfAdvantage = first(attackerId, 'grantAdvantageSelf')
    ?? (attackKind === 'spell' ? first(attackerId, 'grantAdvantageSelfSpellOnly') : first(attackerId, 'grantAdvantageSelfWeapon'));
  const selfDisadvantage = first(attackerId, 'grantDisadvantageSelf') ?? (attackKind === 'weapon' ? first(attackerId, 'grantDisadvantageSelfWeapon') : undefined);
  return [
    ...frightenedModeSources(engine.campaignId, attackerId),
    ...invisibleModeSources(engine.campaignId, attackerId, targetId),
    ...(targetGrant ? [adv(targetGrant)] : []),
    ...(selfAdvantage ? [adv(selfAdvantage)] : []),
    ...(selfDisadvantage ? [dis(selfDisadvantage)] : []),
  ];
}

/** The Advantage a saving throw or ability check takes from a hook that covers any d20 test (Silvery Barbs); each is used up by the roll. */
function spendAnyD20Advantage(engine: StateEngine, ownerId: string): RollModeSource[] {
  const hooks = engine.getHooksOwnedBy(ownerId, 'grantAdvantageSelf').filter((h): h is GrantAdvantageHook => h instanceof GrantAdvantageHook && h.anyD20Test);
  for (const h of hooks) engine.unregister(h.id);
  return hooks.map(h => adv(h.source));
}

/** Hook Advantage/Disadvantage on a saving throw with `ability`: a mode that covers that ability's saves too (Rage), the owner's next-d20-test grants, and a next-save Disadvantage (Staggering Blow). */
export function hookSaveModeSources(engine: StateEngine, ownerId: string, ability: string): RollModeSource[] {
  return [...abilityModes(engine, ownerId, ability, true), ...spendAnyD20Advantage(engine, ownerId), ...spendNextSaveDisadvantage(engine, ownerId)];
}

/** Disadvantage on the owner's next saving throw, used up by it (Barbarian 13 Staggering Blow). Pure bookkeeping, read here. */
export class NextSaveDisadvantageHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  matches(): boolean { return false; }
  apply(): void {}
}

function spendNextSaveDisadvantage(engine: StateEngine, ownerId: string): RollModeSource[] {
  const hooks = engine.getHooksOwnedBy(ownerId, 'nextSaveDisadvantage');
  for (const h of hooks) engine.unregister(h.id);
  return hooks.map(h => dis(h.source));
}

function abilityModes(engine: StateEngine, ownerId: string, ability: string, save: boolean): RollModeSource[] {
  return engine.getHooksOwnedBy(ownerId, 'abilityCheckMode')
    .filter((h): h is AbilityCheckModeHook => h instanceof AbilityCheckModeHook && h.ability === ability && (!save || h.alsoSaves) && h.activeNow(engine))
    .map(h => (h.sign > 0 ? adv(h.source) : dis(h.source)));
}

/** Hook Advantage/Disadvantage on an ability check with `ability`: a curse on that ability (Hex) and the owner's next-d20-test grants. */
export function hookCheckModeSources(engine: StateEngine, ownerId: string, ability: string): RollModeSource[] {
  return [...frightenedModeSources(engine.campaignId, ownerId), ...abilityModes(engine, ownerId, ability, false), ...spendAnyD20Advantage(engine, ownerId)];
}
