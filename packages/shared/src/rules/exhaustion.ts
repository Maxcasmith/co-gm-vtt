// 2024 PHB Exhaustion: levels 1–6, cumulative. Each level is −2 to every D20 Test and −5 ft of
// Speed; level 6 kills; finishing a Long Rest removes one level.
export const EXHAUSTION_MAX = 6;

/** The D20 Test penalty at an Exhaustion level (0 at level 0). */
export const exhaustionPenalty = (level: number | undefined): number => (level ? -2 * Math.min(EXHAUSTION_MAX, Math.max(0, level)) : 0);

/** Walking Speed after Exhaustion — never below 0. */
export const speedFt = (c: { speed?: number | undefined; exhaustion?: number | undefined }): number =>
  Math.max(0, (c.speed ?? 30) - 5 * Math.min(EXHAUSTION_MAX, Math.max(0, c.exhaustion ?? 0)));
