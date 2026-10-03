import { Condition, type RollType } from './Condition.ts';

/**
 * 2024 PHB Blinded: "can't see", fails any check that relies on sight, attack rolls against it have Advantage
 * (targetModeSources) and its own attack rolls have Disadvantage (here).
 */
export class Blinded extends Condition {
  readonly name = 'Blinded' as const;
  readonly description = "You can't see. Your attack rolls have Disadvantage and attack rolls against you have Advantage.";

  override effect(rollType: RollType): -1 | 0 | 1 {
    return rollType === 'attack' ? -1 : 0;
  }
}
