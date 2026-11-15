import type { DamageContext, TurnContext } from 'shared';
import { resourceCurrent, spellSlotTable, spellSlotsLeft, spendSpellSlot, trySpendResource } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { campaignRoom, fightOf, io, playerSocketIds } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { spellSaveDc } from '@/combat/stateEngine/hooks/DcModifierHook.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { reappear, vanish } from '@/combat/runtime/vanish.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { rollDice } from '@/combat/dice.ts';
import { postChat } from '@/partyGroups.ts';

const NAME = 'Hurl Through Hell';
const SLOT_KEY = `${NAME} (Pact slot)`;

/**
 * Fiend 14 Hurl Through Hell (2024 PHB): once per turn, when you hit a creature with an attack roll, it makes a Charisma
 * save against your spell save DC or is hurled through the Lower Planes — it vanishes (combat/runtime/vanish.ts: off the
 * map, untargetable, no turns) until the end of your next turn, then comes back taking 8d10 Psychic if it isn't a Fiend.
 * Once per Long Rest, or by expending a Pact Magic slot. Offered after the hit's damage from the sidebar.
 */
export class HurlThroughHellHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && !!ctx.fromAttackRoll && ctx.amount > 0;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, this.ownerId);
    const me = fight?.findParticipant(this.ownerId);
    const target = fight?.findParticipant(ctx.targetId);
    const turn = `${fight?.id}:${fight?.currentRound?.number ?? 0}:${fight?.currentActor?.id ?? ''}`;
    if (!fight || !me || !target?.creature || target.isDead() || me.hurlTurn === turn || !playerSocketIds.get(this.ownerId)) return;
    const char = await getCharacter(cid, this.ownerId);
    if (!char) return;
    const pact = spellSlotTable(char).pact;
    const free = resourceCurrent(char, 'hurlThroughHell') > 0;
    const slot = !!pact && spellSlotsLeft(char).pact > 0;
    const options = [
      ...(free ? [{ spellName: NAME, key: NAME, kind: 'hurlThroughHell' as const, attackerName: char.name, targetName: target.name, sourceName: 'once per Long Rest' }] : []),
      ...(slot ? [{ spellName: NAME, key: SLOT_KEY, kind: 'hurlThroughHell' as const, attackerName: char.name, targetName: target.name, sourceName: `a level ${pact!.level} Pact slot` }] : []),
    ];
    if (!options.length) return;
    const picked = await offerReaction(cid, this.ownerId, options);
    if (picked !== NAME && picked !== SLOT_KEY) return;
    const fresh = (await getCharacter(cid, this.ownerId)) ?? char;
    const paid = picked === NAME ? trySpendResource(fresh, 'hurlThroughHell') : spendSpellSlot(fresh, pact!.level);
    if (!paid) return;
    await updateCharacter(cid, this.ownerId, c => ({ ...c, ...(picked === NAME ? { resourceUses: paid as Record<string, number> } : paid) }));
    if (picked === NAME) io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: this.ownerId, resourceUses: paid as Record<string, number> });
    me.hurlTurn = turn;
    const dc = spellSaveDc(engine, char, NAME, 'cha');
    const { saved, breakdown } = await rollSavingThrow(cid, target.id, 'cha', dc);
    emitCombatRoll(cid, target.id, { actorName: target.name, label: `CHA save vs ${NAME}`, dc, success: saved, breakdown });
    if (saved || !(await vanish(cid, target.id, 'Lower Planes', NAME))) return;
    // Back at the end of the warlock's next turn: if this is their turn, the one after.
    engine.register(new HurlReturnHook({ ownerId: this.ownerId, source: NAME, targetId: target.id, skip: fight.currentActor?.id === this.ownerId ? 1 : 0 }));
    void postChat(cid, { text: `${char.name} hurls ${target.name} through the Lower Planes.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}

/** Hurl Through Hell's return: at the end of the warlock's next turn, the creature is back — 8d10 Psychic unless it's a Fiend. */
class HurlReturnHook extends Hook<'afterTurn'> {
  readonly stage = 'afterTurn' as const;
  private readonly targetId: string;
  private skip: number;

  constructor(props: HookProps & { targetId: string; skip: number }) {
    super(props);
    this.targetId = props.targetId;
    this.skip = props.skip;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    if (this.skip-- > 0) return;
    engine.unregister(this.id);
    const cid = engine.campaignId;
    const target = fightOf(cid, this.targetId)?.findParticipant(this.targetId);
    if (!target?.creature || target.isDead()) return;
    await reappear(cid, this.targetId);
    if (target.creature.creatureType === 'Fiend') return;
    const amount = rollDice('8d10');
    await applyDamageToCreature(cid, this.targetId, amount, { sourceId: this.ownerId, damageType: 'Psychic' });
    void postChat(cid, { text: `${target.name} returns from the Lower Planes, scarred: ${amount} Psychic damage.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}
