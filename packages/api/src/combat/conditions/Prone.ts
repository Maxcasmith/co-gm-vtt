import { Condition, type RollType } from './Condition.ts';

/**
 * 2024 PHB Prone. This class is the "Impaired Attacks" half: Disadvantage on the prone creature's own
 * attack rolls. "Alert Attackers" (Advantage against it within 5 ft, Disadvantage beyond) depends on
 * where the attacker stands, so it lives in targetModeSources; crawling and standing up cost
 * movement and are handled where movement is spent (combat/runtime/prone.ts, the client's Stand up).
 */
export class Prone extends Condition {
  readonly name = 'Prone' as const;
  readonly description = 'Disadvantage on your attack rolls. Attacks against you have Advantage within 5 feet, Disadvantage beyond. Crawling costs double; standing up costs half your Speed.';

  override effect(rollType: RollType): -1 | 0 | 1 {
    return rollType === 'attack' ? -1 : 0;
  }
}
