import type { RollModeSource } from 'shared';
import type { StateEngine } from './StateEngine.ts';
import { adv, dis } from '../dice.ts';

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
  const first = (ownerId: string, kind: string) => engine.getHooksOwnedBy(ownerId, kind)[0]?.source;
  const targetGrant = first(targetId, 'grantAdvantage');
  const selfAdvantage = first(attackerId, 'grantAdvantageSelf') ?? (attackKind === 'spell' ? first(attackerId, 'grantAdvantageSelfSpellOnly') : undefined);
  const selfDisadvantage = first(attackerId, 'grantDisadvantageSelf') ?? (attackKind === 'weapon' ? first(attackerId, 'grantDisadvantageSelfWeapon') : undefined);
  return [
    ...(targetGrant ? [adv(targetGrant)] : []),
    ...(selfAdvantage ? [adv(selfAdvantage)] : []),
    ...(selfDisadvantage ? [dis(selfDisadvantage)] : []),
  ];
}
