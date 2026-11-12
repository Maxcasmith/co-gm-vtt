/** The base DC table (Max, 2026-11-05). Every roll is against one of these, then the situation's terms (light) — api
 * inferDifficulty.ts picks the tier; the Info overlay lists them. */
export const DC_TIERS = { easy: 8, medium: 13, hard: 18, extreme: 23 } as const;
export type Difficulty = keyof typeof DC_TIERS;
