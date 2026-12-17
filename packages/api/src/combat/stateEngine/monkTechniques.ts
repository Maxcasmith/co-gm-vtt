import type { Character, DamageContext, ReactionOfferOption, Weapon } from 'shared';
import { hasFeature, isMonkWeapon, martialArtsDie, monkLevel, resourceCurrent, statMod, trySpendResource, trySpendResourceAmount } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { campaignRoom, fightOf, getStateEngine, io, playerSocketIds, positionsOf } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { applyDamageToCreature, applyDamageToPlayer } from '@/combat/runtime/damage.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { feetApart } from '@/combat/runtime/proximity.ts';
import { rollDice } from '@/combat/dice.ts';
import { pushFrom } from '@/socketHandlers/combatHelpers.ts';
import { damageAfterSave } from '@/combat/runtime/evasion.ts';
import type { Participant } from '@/domain/encounter.ts';
import { postChat } from '@/partyGroups.ts';

const DEFLECT = 'Deflect Attacks';
const REDIRECT = 'Deflect Attacks>redirect';
const PHYSICAL = ['Bludgeoning', 'Piercing', 'Slashing'];

/** The Monk's save DC (2024 PHB Focus): 8 + Wisdom modifier + Proficiency Bonus. */
export const monkDc = (char: Character) => 8 + statMod(char.stats.wis) + (char.proficiencyBonus ?? 2);

async function spendFocus(cid: string, char: Character): Promise<boolean> {
  const resourceUses = trySpendResource(char, 'focusPoints');
  if (!resourceUses) return false;
  await updateCharacter(cid, char.id, c => ({ ...c, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: char.id, resourceUses });
  return true;
}

/**
 * Monk 3, Deflect Attacks (2024 PHB): when an attack roll hits you and its damage includes Bludgeoning, Piercing or
 * Slashing (any type with Deflect Energy, Monk 13), take a Reaction to cut the attack's damage by 1d10 + Dexterity
 * modifier + Monk level. Cut to 0, you may spend a Focus Point to redirect it: a creature within 5 feet (melee) or 60
 * feet (ranged) makes a Dexterity save or takes two Martial Arts dice + Dexterity modifier of the attack's type.
 * A flat reduction, so it lands before resistance (priority 4). One per monk, registered with the reaction brokers.
 * ponytail: the redirect goes back at the attacker (when in range) — RAW lets the monk pick any creature in range.
 */
export class DeflectAttacksHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;

  constructor(props: HookProps) {
    super({ priority: 4, ...props });
  }

  matches(ctx: DamageContext): boolean {
    // isMelee is set on every attack's damage (weapon hits, creature attacks, Opportunity Attacks), never on a spell save's.
    return ctx.targetId === this.ownerId && ctx.sourceId !== this.ownerId && ctx.isMelee !== undefined && !ctx.missed && ctx.amount > 0;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, this.ownerId);
    const owner = fight?.findParticipant(this.ownerId);
    if (!owner?.hasResource('reaction') || engine.hasHookOwnedBy(this.ownerId, 'reactionLock')) return;
    const char = await getCharacter(cid, this.ownerId);
    if (!char || !hasFeature(char, DEFLECT)) return;
    if (!hasFeature(char, 'Deflect Energy') && !(ctx.lines ?? [ctx]).some(l => PHYSICAL.includes(l.damageType ?? ''))) return;
    const attacker = fight?.findParticipant(ctx.sourceId);
    const base = { spellName: DEFLECT, kind: 'deflect' as const, attackerName: attacker?.name ?? ctx.sourceName, sourceName: ctx.sourceName, attackTotal: ctx.amount };
    if (await offerReaction(cid, this.ownerId, [{ ...base, key: DEFLECT }]) !== DEFLECT) return;
    if (!fightOf(cid, this.ownerId) || !owner.trySpend('reaction')) return;
    emitResources(cid, owner);

    const cut = rollDice('1d10') + statMod(char.stats.dex) + monkLevel(char);
    const before = ctx.amount;
    ctx.amount = Math.max(0, ctx.amount - cut);
    (ctx.resistances ??= []).push({ label: `${DEFLECT} (−${cut})`, before, after: ctx.amount });
    void postChat(cid, { text: `${owner.name} deflects ${base.attackerName}'s ${ctx.sourceName}: −${cut} damage.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);

    // Cut to nothing: redirect it for a Focus Point.
    if (ctx.amount > 0 || !attacker || attacker.isDead() || resourceCurrent(char, 'focusPoints') <= 0) return;
    const reach = ctx.isMelee ? 5 : 60;
    if ((feetApart(cid, this.ownerId, attacker.id) ?? 0) > reach) return;
    const option: ReactionOfferOption = { ...base, key: REDIRECT, sourceName: `redirect at ${attacker.name} (1 Focus Point)` };
    if (await offerReaction(cid, this.ownerId, [option]) !== REDIRECT) return;
    if (!await spendFocus(cid, char)) return;
    const dc = monkDc(char);
    const { saved, breakdown } = await rollSavingThrow(cid, attacker.id, 'dex', dc);
    emitCombatRoll(cid, attacker.id, { actorName: attacker.name, label: `DEX save vs ${DEFLECT}`, dc, success: saved, breakdown });
    if (saved) return;
    const die = martialArtsDie(monkLevel(char)).replace(/^1/, '2');
    const amount = rollDice(die) + statMod(char.stats.dex);
    const dmg = await engine.trigger('beforeDamage', { sourceId: this.ownerId, targetId: attacker.id, targetName: attacker.name, amount, damageType: ctx.damageType, sourceName: DEFLECT });
    const dealt = Math.max(0, dmg.amount);
    if (attacker.isPlayer) await applyDamageToPlayer(cid, attacker, dealt, { charId: attacker.id, sourceId: this.ownerId, damageType: ctx.damageType });
    else await applyDamageToCreature(cid, attacker.id, dealt, { sourceId: this.ownerId, damageType: ctx.damageType });
    await engine.trigger('afterDamage', dmg);
    void postChat(cid, { text: `${owner.name} redirects it into ${attacker.name} for ${dealt} damage.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}

const TECHNIQUES = ['Addle', 'Push', 'Topple'] as const;
type Technique = typeof TECHNIQUES[number];

/**
 * Warrior of the Open Hand 3, Open Hand Technique (2024 PHB): whenever you hit with an attack from Flurry of Blows,
 * impose one of — Addle (no Opportunity Attacks until the start of its next turn), Push (Strength save or pushed up to
 * 15 feet away), Topple (Dexterity save or Prone). Saves against the Monk's DC. A connected player picks from the
 * reaction sidebar (no Reaction spent); an AI-run monk Topples, or Pushes what's already Prone.
 */
export async function openHandTechnique(cid: string, char: Character, attackerName: string, targetId: string): Promise<void> {
  const fight = fightOf(cid, char.id);
  const target = fight?.findParticipant(targetId);
  if (!fight || !target || target.isDead() || !hasFeature(char, 'Open Hand Technique')) return;
  const prone = !!target.creature?.conditions.some(c => c.name === 'Prone');
  let pick: Technique | undefined;
  if (playerSocketIds.get(char.id)) {
    const options = TECHNIQUES.map(t => ({ spellName: `Open Hand: ${t}`, key: t, kind: 'openHand' as const, attackerName, sourceName: target.name, targetName: target.name }));
    pick = (await offerReaction(cid, char.id, options) as Technique | null) ?? undefined;
  } else {
    pick = prone ? 'Push' : 'Topple';
  }
  if (!pick || !TECHNIQUES.includes(pick)) return;
  const engine = getStateEngine(cid);
  if (pick === 'Addle') {
    await registerSpellHooks(engine, [{ type: 'reactionLock', opportunityOnly: true, duration: { until: 'startOfOwnerTurn' } }], 'Open Hand Technique', {
      ownerId: targetId, casterId: char.id, casterLevel: char.level ?? 1, slotLevel: 0, currentRound: fight.currentRound?.number ?? 1,
    });
    void postChat(cid, { text: `${attackerName}'s strike addles ${target.name}: no Opportunity Attacks until its next turn.`, senderName: 'System', timestamp: Date.now() }, [char.id]);
    return;
  }
  const ability = pick === 'Push' ? 'str' : 'dex';
  const dc = monkDc(char);
  const { saved, breakdown } = await rollSavingThrow(cid, targetId, ability, dc, pick === 'Topple' ? ['Prone'] : []);
  emitCombatRoll(cid, targetId, { actorName: target.name, label: `${ability.toUpperCase()} save vs Open Hand: ${pick}`, dc, success: saved, breakdown });
  if (saved) return;
  if (pick === 'Push') {
    const from = positionsOf(cid, attackerName)[attackerName];
    if (from) pushFrom(cid, attackerName, from, targetId, 15);
  } else {
    await applyCondition(cid, targetId, 'Prone', char.id);
  }
}

/**
 * Monk 5, Stunning Strike (2024 PHB): once per turn, when you hit a creature with a Monk weapon or an Unarmed Strike, spend
 * 1 Focus Point: it makes a Constitution save against the Monk's DC or is Stunned until the start of your next turn; on a
 * success its Speed is halved and the next attack roll against it has Advantage, both until then. A connected player is
 * asked (the sidebar, no Reaction spent); an AI-run monk strikes whatever isn't Stunned already.
 */
export async function stunningStrike(cid: string, char: Character, attackerName: string, targetId: string, weapon: Weapon): Promise<void> {
  const fight = fightOf(cid, char.id);
  const target = fight?.findParticipant(targetId);
  const me = fight?.findParticipant(char.id);
  if (!fight || !me || !target || target.isDead() || !hasFeature(char, 'Stunning Strike')) return;
  if (weapon.id !== 'unarmed-strike' && !isMonkWeapon(weapon)) return;
  // "Once per turn" — any turn, an Opportunity Attack's included: keyed by the round and whose turn it is.
  const turn = `${fight.currentRound?.number ?? 0}:${fight.currentActor?.id ?? ''}`;
  const stunned = (target.creature?.conditions ?? []).some(c => c.name === 'Stunned');
  if (me.stunningStrikeTurn === turn || stunned || resourceCurrent(char, 'focusPoints') <= 0) return;
  if (playerSocketIds.get(char.id)) {
    const option: ReactionOfferOption = { spellName: 'Stunning Strike', key: 'Stunning Strike', kind: 'stunningStrike', attackerName, sourceName: '1 Focus Point', targetName: target.name };
    if (await offerReaction(cid, char.id, [option]) !== 'Stunning Strike') return;
  }
  if (target.isDead() || !await spendFocus(cid, char)) return;
  me.stunningStrikeTurn = turn;
  const dc = monkDc(char);
  const { saved, breakdown } = await rollSavingThrow(cid, targetId, 'con', dc);
  emitCombatRoll(cid, targetId, { actorName: target.name, label: 'CON save vs Stunning Strike', dc, success: saved, breakdown });
  const until = { until: 'startOfCasterNextTurn' as const };
  await registerSpellHooks(getStateEngine(cid), saved
    ? [{ type: 'speedModifier', multiplier: 0.5, duration: until }, { type: 'grantAdvantage', consumeOnUse: true, duration: until }]
    : [{ type: 'recurringDamage', conditionNames: ['Stunned'], duration: until }], 'Stunning Strike', {
    ownerId: targetId, casterId: char.id, casterLevel: char.level ?? 1, slotLevel: 0, currentRound: fight.currentRound?.number ?? 1,
  });
  const text = saved ? `${target.name} shrugs off ${attackerName}'s Stunning Strike: its Speed is halved and the next attack against it has Advantage.`
    : `${attackerName}'s Stunning Strike leaves ${target.name} Stunned until ${attackerName}'s next turn.`;
  void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [char.id]);
}

const QUIVERING = 'Quivering Palm';
const QUIVERING_COST = 4;

/**
 * Open Hand 17, Quivering Palm (2024 PHB), the setting half: an Unarmed Strike hit, 4 Focus Points, and the target carries
 * the monk's vibrations — one creature at a time (a new one replaces the old). A connected player is asked; an AI-run monk
 * doesn't set them. ponytail: they last the fight (RAW: days equal to the Monk level).
 */
export async function quiveringPalmSet(cid: string, char: Character, attackerName: string, targetId: string, weapon: Weapon): Promise<void> {
  const fight = fightOf(cid, char.id);
  const target = fight?.findParticipant(targetId);
  const me = fight?.findParticipant(char.id);
  if (!me || !target || target.isDead() || weapon.id !== 'unarmed-strike' || !hasFeature(char, QUIVERING) || me.quiveringPalm === targetId) return;
  if (resourceCurrent(char, 'focusPoints') < QUIVERING_COST || !playerSocketIds.get(char.id)) return;
  const option: ReactionOfferOption = { spellName: QUIVERING, key: QUIVERING, kind: 'quiveringPalm', attackerName, sourceName: `${QUIVERING_COST} Focus Points`, targetName: target.name };
  if (await offerReaction(cid, char.id, [option]) !== QUIVERING || target.isDead()) return;
  const resourceUses = trySpendResourceAmount(char, 'focusPoints', QUIVERING_COST);
  if (!resourceUses) return;
  await updateCharacter(cid, char.id, c => ({ ...c, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: char.id, resourceUses });
  me.quiveringPalm = targetId;
  void postChat(cid, { text: `${attackerName} sets lethal vibrations in ${target.name}.`, senderName: 'System', timestamp: Date.now() }, [char.id]);
}

/** Who carries this monk's Quivering Palm, still standing in the fight — undefined when there's nothing to end. */
export function quiveringPalmTarget(cid: string, me: Participant): Participant | undefined {
  const target = me.quiveringPalm ? fightOf(cid, me.id)?.findParticipant(me.quiveringPalm) : undefined;
  return target && !target.isDead() && !target.vanished ? target : undefined;
}

/** The ending half (its cost — one attack of the Attack action, or the action — is the caller's): a Constitution save
 * against the monk's DC, 10d12 Force, half on a success. */
export async function quiveringPalmEnd(cid: string, char: Character, me: Participant): Promise<void> {
  const target = quiveringPalmTarget(cid, me);
  me.quiveringPalm = undefined;
  if (!target) return;
  const dc = monkDc(char);
  const { saved, breakdown } = await rollSavingThrow(cid, target.id, 'con', dc);
  emitCombatRoll(cid, target.id, { actorName: target.name, label: `CON save vs ${QUIVERING}`, dc, success: saved, breakdown });
  const amount = await damageAfterSave(cid, target.id, 'con', rollDice('10d12'), saved, true);
  const engine = getStateEngine(cid);
  const dmg = await engine.trigger('beforeDamage', { sourceId: char.id, targetId: target.id, targetName: target.name, amount, damageType: 'Force', sourceName: QUIVERING });
  const dealt = Math.max(0, dmg.amount);
  if (target.isPlayer) await applyDamageToPlayer(cid, target, dealt, { charId: target.id, sourceId: char.id, damageType: 'Force' });
  else await applyDamageToCreature(cid, target.id, dealt, { sourceId: char.id, damageType: 'Force' });
  await engine.trigger('afterDamage', dmg);
  void postChat(cid, { text: `${char.name} ends the Quivering Palm: ${target.name} takes ${dealt} Force damage${saved ? ' (saved for half)' : ''}.`, senderName: 'System', timestamp: Date.now() }, [char.id]);
}
