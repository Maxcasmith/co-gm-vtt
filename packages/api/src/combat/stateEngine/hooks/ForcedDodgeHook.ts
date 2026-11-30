import type { AbilityKey, TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '@/state.ts';
import { rollSavingThrow, emitCombatRoll } from '@/combat/runtime/rolls.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { postChat } from '@/partyGroups.ts';

/**
 * A curse that steals turns (Bestow Curse): at the start of each of its owner's turns it saves against the spell's DC, and
 * on a failure the turn goes to the Dodge action — its Action spent, attackers at Disadvantage ('Dodging', as the AI's and
 * the player's own Dodge set it).
 */
export class ForcedDodgeHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  private readonly ability: AbilityKey;
  private readonly dc: number;

  constructor(props: HookProps & { ability: AbilityKey; dc: number }) {
    super(props);
    this.ability = props.ability;
    this.dc = props.dc;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const me = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    if (!me || me.isDead()) return;
    const { saved, breakdown } = await rollSavingThrow(cid, this.ownerId, this.ability, this.dc, [], [], true);
    emitCombatRoll(cid, this.ownerId, { actorName: me.name, label: `${this.ability.toUpperCase()} save vs ${this.source}`, dc: this.dc, success: saved, breakdown });
    if (saved) return;
    me.actionsRemaining = 0;
    if (!me.activeEffects.includes('Dodging')) me.activeEffects.push('Dodging');
    emitResources(cid, me);
    void postChat(cid, { text: `${me.name} is forced to spend its turn Dodging (${this.source}).`, senderName: 'Combat', timestamp: Date.now() }, [this.ownerId]);
  }
}
