import type { AbilityKey, Character, Condition as ConditionName, ActiveCondition, RollModeSource } from 'shared';
import { hasFeature, untrainedArmorWorn } from 'shared';
import { Condition, type RollType } from './Condition.ts';
import { Poisoned } from './Poisoned.ts';
import { Concentrating } from './Concentrating.ts';
import { Restrained } from './Restrained.ts';
import { Prone } from './Prone.ts';
import { Blinded } from './Blinded.ts';
import { HELPLESS, restrictionsOf } from './restrictions.ts';

// New Condition subclass → register it here. Conditions with no entry are tracked (can be
// applied/persisted) but have no mechanical effect yet — that's the "structure first" point.
const CONDITION_CLASSES: Partial<Record<ConditionName, Condition>> = {
  Poisoned: new Poisoned(),
  Concentrating: new Concentrating(),
  Restrained: new Restrained(),
  Prone: new Prone(),
  Blinded: new Blinded(),
};

/** Anything conditions can attach to — Character (persisted) or EnemyStatBlock (combat-scoped). */
interface HasConditions {
  conditions?: ActiveCondition[] | undefined;
}

/**
 * Every active condition that gives this roll Advantage or Disadvantage, named for the log —
 * feed straight into rollD20 alongside any situational sources (Luck Point, long range, ...).
 */
export function conditionModeSources(actor: HasConditions, rollType: RollType, ability?: AbilityKey): RollModeSource[] {
  const fromConditions = (actor.conditions ?? []).flatMap(c => {
    const effect = CONDITION_CLASSES[c.name]?.effect(rollType, ability) ?? 0;
    return effect ? [{ label: c.name, sign: effect }] : [];
  });
  // Armor worn without training: Disadvantage on Str/Dex D20 Tests (2024 PHB). Here, not at each roll site, since
  // every player d20 already asks this function — attacks pass the ability they roll with, so a Pact of the Blade
  // (Cha) or Shillelagh swing isn't penalised. No ability given = not a Str/Dex test.
  const armor = untrainedArmorWorn(actor as Partial<Character>);
  return armor && (ability === 'str' || ability === 'dex') ? [...fromConditions, { label: `Untrained armor (${armor.name})`, sign: -1 }] : fromConditions;
}

/**
 * Advantage/Disadvantage on an attack that comes from the TARGET rather than the roller — a
 * second axis conditionModeSources doesn't cover (it only ever looks at the actor making the
 * roll). Restrained and Blinded ("Attack rolls against you have Advantage" — 2024 PHB unifies this across
 * melee/ranged), and the Dodge action (Participant.activeEffects, cleared at the start of the
 * dodger's next turn). Prone adds Advantage/Disadvantage by the attacker's distance (2024 PHB). ponytail: Dodge doesn't drop on Incapacitated/Speed 0, nor give Dex saves Advantage.
 */
export function targetModeSources(
  target: HasConditions, participant?: { activeEffects: string[] } | undefined,
  /** How far the attacker is from the target, in feet — needed for Prone's within-5-feet rule; omit when unknown and Prone adds nothing. */
  attackerDistanceFt?: number,
): RollModeSource[] {
  const prone = (target.conditions ?? []).some(c => c.name === 'Prone');
  return [
    ...(prone && attackerDistanceFt !== undefined
      ? [attackerDistanceFt <= 5 ? { label: 'Target Prone, within 5 ft', sign: 1 as const } : { label: 'Target Prone, beyond 5 ft', sign: -1 as const }]
      : []),
    ...((target.conditions ?? []).some(c => c.name === 'Restrained') ? [{ label: 'Target Restrained', sign: 1 as const }] : []),
    ...((target.conditions ?? []).some(c => c.name === 'Blinded') ? [{ label: 'Target Blinded', sign: 1 as const }] : []),
    ...HELPLESS.filter(h => (target.conditions ?? []).some(c => c.name === h)).slice(0, 1).map(h => ({ label: `Target ${h}`, sign: 1 as const })),
    ...(participant?.activeEffects.includes('Dodging') ? [{ label: 'Target Dodging', sign: -1 as const }] : []),
    ...(participant?.activeEffects.includes(RECKLESS) ? [{ label: 'Target attacking recklessly', sign: 1 as const }] : []),
  ];
}

/** Barbarian 2 Reckless Attack's badge — set on the turn's first attack (classFeatures.ts), gone at the owner's next turn start with the rest of activeEffects. */
export const RECKLESS = 'Reckless';

/** The attacker's own side of Reckless Attack: Advantage on attack rolls using Strength. */
export function recklessModeSources(attacker: { activeEffects: string[] } | undefined, ability: AbilityKey | undefined): RollModeSource[] {
  return attacker?.activeEffects.includes(RECKLESS) && ability === 'str' ? [{ label: 'Reckless Attack', sign: 1 }] : [];
}

/** Adds a condition if not already present — a character can't have the same condition twice. */
export function addCondition(conditions: ActiveCondition[] | undefined, name: ConditionName): ActiveCondition[] {
  const list = conditions ?? [];
  if (list.some(c => c.name === name)) return list;
  return [...list, { name }];
}

/** Removes a condition if present — a no-op (same reference back) if it isn't. */
export function removeCondition(conditions: ActiveCondition[] | undefined, name: ConditionName): ActiveCondition[] {
  const list = conditions ?? [];
  if (!list.some(c => c.name === name)) return list;
  return list.filter(c => c.name !== name);
}

/** Rogue 18 Elusive: no attack roll against this character has Advantage unless they're Incapacitated — every Advantage
 * source on it is dropped (Disadvantage ones stay). Applied where an attack targets a hero (creature attacks, Opportunity
 * Attacks). */
export function elusive<S extends RollModeSource | false | '' | null | undefined>(target: Character | undefined, sources: S[]): S[] {
  if (!target || !hasFeature(target, 'Elusive') || restrictionsOf(target.conditions).noActions) return sources;
  return sources.filter(s => !s || s.sign < 0);
}
