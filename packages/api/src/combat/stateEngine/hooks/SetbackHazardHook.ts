import type { AbilityKey, TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '../../../state.ts';
import { rollDice } from '../../dice.ts';
import { rollSavingThrow, emitCombatRoll } from '../../runtime/rolls.ts';
import { dealDamage } from '../../ai/executor.ts';

/**
 * A boss's setback hazard (combat/setback.ts) — the hag's green mist: at the start of each PC's turn, a save or take
 * the damage. Owned by the boss, so it goes when the boss dies or the fight ends.
 */
export class SetbackHazardHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  private readonly save: AbilityKey;
  private readonly dc: number;
  private readonly damage: string;
  private readonly damageType: string;

  constructor(props: HookProps & { save: AbilityKey; dc: number; damage: string; damageType: string }) {
    super(props);
    this.save = props.save;
    this.dc = props.dc;
    this.damage = props.damage;
    this.damageType = props.damageType;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.isPlayer;
  }

  async apply(ctx: TurnContext, engine: StateEngine): Promise<void> {
    const target = fightOf(engine.campaignId, ctx.participantId)?.findParticipant(ctx.participantId);
    if (!target || target.isDown()) return;
    const { saved, breakdown } = await rollSavingThrow(engine.campaignId, target.id, this.save, this.dc);
    emitCombatRoll(engine.campaignId, target.id, { actorName: target.name, label: `${this.save.toUpperCase()} save vs ${this.source}`, dc: this.dc, success: saved, breakdown });
    if (!saved) await dealDamage(engine.campaignId, this.ownerId, this.source, target, rollDice(this.damage), this.damageType);
  }
}
