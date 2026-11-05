import type { Character } from "../types/character.ts";

/**
 * Resolve: the hidden meter behind Heroic Inspiration. Fights charge it (ResolveHook), Musician and a Human's
 * Long Rest fill it; full means Heroic Inspiration is ready, and spending it (a 2024 reroll) empties it.
 * Nothing else lowers it.
 */
export const RESOLVE_MAX = 500;

export const hasHeroicInspiration = (c: Pick<Character, "resolve">): boolean => (c.resolve ?? 0) >= RESOLVE_MAX;
