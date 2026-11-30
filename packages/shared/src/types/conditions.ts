// Own file (not spells.ts) so Character can reference Condition without a spells.ts↔character.ts
// import cycle — same reasoning as combat-hooks.ts splitting off from spells.ts.
export const CONDITIONS = [
  "Blinded",
  "Burning",
  "Charmed",
  "Concentrating",
  "Deafened",
  "Flying",
  "Frightened",
  "Grappled",
  "Incapacitated",
  "Invisible",
  "Paralyzed",
  "Petrified",
  "Poisoned",
  "Prone",
  "Restrained",
  "Silenced",
  "Stunned",
  "Unconscious",
  "Wet",
] as const;
export type Condition = (typeof CONDITIONS)[number];

/**
 * What a 'Concentrating' condition is sustaining — the StateEngine hooks it's keeping alive.
 * `targetIds` are whoever those hooks are registered on (an owner + spell.name pair is how the
 * engine already addresses a spell's hooks — see registerSpellHooks/unregisterBySource — so
 * breaking concentration is just unregisterBySource(targetId, spellName) for each one, no
 * separate id scheme needed).
 */
export interface ConcentrationLink {
  spellName: string;
  targetIds: string[];
  /** World time (worldTimeSecs) the spell's "up to ..." duration runs out — concentration outlasts a
   * fight and ends here, when lost, or when cancelled. Unset = no timed limit known. */
  expiresAtSecs?: number | undefined;
  /** Conditions the spell put on targets directly, not through a hook (Hold Person's Paralyzed,
   * Web's Restrained) — cleared when concentration breaks, since the spell ends with it. */
  conditions?: { targetId: string; name: Condition }[] | undefined;
  /** Combat round the spell was cast in — a sustained beam (Witch Bolt) can only be used on a *later* turn. */
  startedRound?: number | undefined;
}

/** A condition currently affecting a character. No duration tracking yet — add/remove is manual. */
export interface ActiveCondition {
  name: Condition;
  /** Only meaningful when name === 'Concentrating'. */
  concentration?: ConcentrationLink | undefined;
  /** It lasts until the creature finishes a Long Rest (Contact Other Plane's broken mind): api restHooks.ts. */
  untilLongRest?: boolean | undefined;
  /** Only meaningful when name === 'Grappled': the grappler's participant id, and the DC to escape (their Grapple DC). */
  grappledBy?: string | undefined;
  escapeDc?: number | undefined;
}
