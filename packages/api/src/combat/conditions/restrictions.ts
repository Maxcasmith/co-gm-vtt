import type { ActiveCondition, Condition as ConditionName } from 'shared';

/**
 * What a condition takes away from a creature's turn. Pure data + pure functions — no storage, no
 * sockets — so every consumer (enemy AI, player action economy, movement, grapples, opportunity
 * attacks) asks the same question and gets the same answer. A new restricting condition is one
 * line in BY_CONDITION; no consumer changes.
 *
 * Rules source is the 2024 PHB condition glossary: Incapacitated takes actions, Bonus Actions and
 * Reactions; Paralyzed/Petrified/Unconscious add Speed 0; Stunned is Incapacitated and nothing
 * more for movement. Restrained and Grappled are Speed 0 only.
 */
export interface TurnRestrictions {
  /** Can't take actions or Bonus Actions. */
  noActions: boolean;
  /** Can't take Reactions (Opportunity Attacks, Shield, ...). */
  noReactions: boolean;
  /** Speed is 0. */
  speedZero: boolean;
}

const INCAPACITATED = { noActions: true, noReactions: true } as const;

const BY_CONDITION: Partial<Record<ConditionName, Partial<TurnRestrictions>>> = {
  Incapacitated: INCAPACITATED,
  Stunned: INCAPACITATED,
  Paralyzed: { ...INCAPACITATED, speedZero: true },
  Petrified: { ...INCAPACITATED, speedZero: true },
  Unconscious: { ...INCAPACITATED, speedZero: true },
  Restrained: { speedZero: true },
  Grappled: { speedZero: true },
};

export function restrictionsOf(conditions: ActiveCondition[] | undefined): TurnRestrictions {
  const out: TurnRestrictions = { noActions: false, noReactions: false, speedZero: false };
  for (const c of conditions ?? []) {
    const r = BY_CONDITION[c.name];
    if (!r) continue;
    out.noActions ||= !!r.noActions;
    out.noReactions ||= !!r.noReactions;
    out.speedZero ||= !!r.speedZero;
  }
  return out;
}

/**
 * Speed after conditions and speedModifier hooks. Flat bonuses sum first, then multipliers apply
 * to that total (same order turnPayload hands the client), then the Speed 0 conditions override.
 */
export function effectiveSpeedFt(
  baseFt: number, conditions: ActiveCondition[] | undefined, mods: { multiplier: number; bonusFt: number; capFt?: number | undefined }[],
): number {
  if (restrictionsOf(conditions).speedZero) return 0;
  const bonus = mods.reduce((sum, m) => sum + m.bonusFt, 0);
  const mult = mods.reduce((prod, m) => prod * m.multiplier, 1);
  const cap = Math.min(...mods.map(m => m.capFt ?? Infinity)); // Gaseous Form
  return Math.max(0, Math.min(cap, Math.floor((baseFt + bonus) * mult)));
}

/** 2024 PHB: Paralyzed, Petrified, Stunned and Unconscious fail Strength and Dexterity saves outright. */
const FAILS_STR_DEX = new Set<ConditionName>(['Paralyzed', 'Petrified', 'Stunned', 'Unconscious']);
export const failsSaveOutright = (conditions: ActiveCondition[] | undefined, ability: string): boolean =>
  (ability === 'str' || ability === 'dex') && !!conditions?.some(c => FAILS_STR_DEX.has(c.name));

/** 2024 PHB Paralyzed, Unconscious: an attack roll that hits from within 5 ft is a Critical Hit. */
const CRIT_FROM_CLOSE = new Set<ConditionName>(['Paralyzed', 'Unconscious']);
export const critsFromClose = (conditions: ActiveCondition[] | undefined, distanceFt: number | undefined): boolean =>
  distanceFt !== undefined && distanceFt <= 5 && !!conditions?.some(c => CRIT_FROM_CLOSE.has(c.name));

/** 2024 PHB: attack rolls against a Paralyzed, Petrified, Stunned or Unconscious creature have Advantage. */
export const HELPLESS = ['Paralyzed', 'Petrified', 'Stunned', 'Unconscious'] as const satisfies readonly ConditionName[];
