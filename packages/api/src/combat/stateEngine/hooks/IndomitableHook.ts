import type { Character, RollContext } from 'shared';
import { bardicDie, classLevel, hasFeature, resourceCurrent, trySpendResource, trySpendResourceAmount, highestDcCleared } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { engineSetups, io, campaignRoom, playerSocketIds } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { rollDice } from '@/combat/dice.ts';

/** A "reroll a failed save" feature: its pool and cost, and what's added to the new roll. The new roll stands. */
interface SaveReroll { feature: string; kind: 'indomitable' | 'disciplinedSurvivor'; pool: string; cost: number; bonus: (c: Character) => number }

/**
 * Fighter 9 Indomitable (+ Fighter level; 1/2/3 uses a Long Rest) and Monk 14 Disciplined Survivor (1 Focus Point): a failed
 * saving throw can be rerolled — offered from the sidebar on the generic afterRoll stage when the save is short of its DC.
 * No DC known, no offer; a connected player only.
 */
const SAVE_REROLLS: SaveReroll[] = [
  { feature: 'Indomitable', kind: 'indomitable', pool: 'indomitable', cost: 1, bonus: c => classLevel(c, 'Fighter') },
  { feature: 'Disciplined Survivor', kind: 'disciplinedSurvivor', pool: 'focusPoints', cost: 1, bonus: () => 0 },
];

async function payFor(cid: string, rollerId: string, pool: string, cost: number): Promise<boolean> {
  const char = await getCharacter(cid, rollerId);
  const resourceUses = char && (cost === 1 ? trySpendResource(char, pool) : trySpendResourceAmount(char, pool, cost));
  if (!resourceUses) return false;
  await updateCharacter(cid, rollerId, c => ({ ...c, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: rollerId, resourceUses });
  return true;
}

export class IndomitableHook extends Hook<'afterRoll'> {
  readonly stage = 'afterRoll' as const;

  matches(ctx: RollContext): boolean {
    return ctx.kind === 'save' && ctx.dcs.length > 0 && ctx.total < ctx.dcs.at(-1)!;
  }

  async apply(ctx: RollContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const char = await getCharacter(cid, ctx.rollerId);
    if (!char) return;
    const usable = SAVE_REROLLS.filter(r => hasFeature(char, r.feature) && resourceCurrent(char, r.pool) >= r.cost);
    if (!usable.length) return;
    const picked = await offerReaction(cid, ctx.rollerId, usable.map(r => ({
      spellName: r.feature, kind: r.kind, attackerName: ctx.rollerName, sourceName: ctx.label,
      attackTotal: ctx.total, roll: { d20: ctx.d20, total: ctx.total }, targetName: `+${r.bonus(char)}`,
    })));
    const reroll = usable.find(r => r.feature === picked);
    if (!reroll || !(await payFor(cid, ctx.rollerId, reroll.pool, reroll.cost))) return;
    ctx.d20 = rollDice('1d20');
    const bonus = reroll.bonus(char);
    if (bonus) ctx.extras.push({ label: `${reroll.feature} (+${bonus})`, value: bonus });
  }
}

/**
 * Lore 14 Peerless Skill (2024 PHB): an ability check or attack roll that fails — short of its highest DC (an attack's is
 * the AC) — can take a Bardic Inspiration die; the use is only spent if that turns it into a success. Like Tactical Mind.
 */
export class PeerlessSkillHook extends Hook<'afterRoll'> {
  readonly stage = 'afterRoll' as const;

  matches(ctx: RollContext): boolean {
    return (ctx.kind === 'check' || ctx.kind === 'attack') && ctx.dcs.length > 0 && ctx.total < ctx.dcs.at(-1)!;
  }

  async apply(ctx: RollContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const char = await getCharacter(cid, ctx.rollerId);
    if (!char || !hasFeature(char, 'Peerless Skill') || resourceCurrent(char, 'bardicInspiration') <= 0) return;
    const die = bardicDie(classLevel(char, 'Bard'));
    const picked = await offerReaction(cid, ctx.rollerId, [{
      spellName: 'Peerless Skill', kind: 'peerlessSkill', attackerName: ctx.rollerName, sourceName: ctx.label,
      attackTotal: ctx.total, roll: { d20: ctx.d20, total: ctx.total }, targetName: `1d${die}`,
    }]);
    if (!picked) return;
    const add = rollDice(`1d${die}`);
    const before = highestDcCleared(ctx, ctx.total) ?? -Infinity;
    ctx.extras.push({ label: `Peerless Skill (1d${die})`, value: add });
    if ((highestDcCleared(ctx, ctx.total + add) ?? -Infinity) > before) await payFor(cid, ctx.rollerId, 'bardicInspiration', 1);
  }
}

/**
 * Rogue 20 Stroke of Luck (2024 PHB): a failed D20 Test — a check or save here (attack rolls: combatAttack's after-miss
 * offer, `strokeOfLuckAttack`) — becomes a 20 on the die. Once per Short or Long Rest; a connected player is asked.
 */
export class StrokeOfLuckHook extends Hook<'afterRoll'> {
  readonly stage = 'afterRoll' as const;

  matches(ctx: RollContext): boolean {
    return ctx.dcs.length > 0 && ctx.total < ctx.dcs.at(-1)! && ctx.d20 < 20 && !!playerSocketIds.get(ctx.rollerId);
  }

  async apply(ctx: RollContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const char = await getCharacter(cid, ctx.rollerId);
    if (!char || !hasFeature(char, 'Stroke of Luck') || resourceCurrent(char, 'strokeOfLuck') <= 0) return;
    const picked = await offerReaction(cid, ctx.rollerId, [{
      spellName: 'Stroke of Luck', kind: 'strokeOfLuck', attackerName: ctx.rollerName, sourceName: ctx.label, attackTotal: ctx.total, roll: { d20: ctx.d20, total: ctx.total },
    }]);
    if (picked !== 'Stroke of Luck' || !await payFor(cid, ctx.rollerId, 'strokeOfLuck', 1)) return;
    ctx.d20 = 20;
  }
}

engineSetups.push(engine => {
  engine.register(new StrokeOfLuckHook({ id: 'stroke-of-luck', ownerId: 'system', source: 'Stroke of Luck' }));
  engine.register(new IndomitableHook({ id: 'indomitable', ownerId: 'system', source: 'Indomitable' }));
  engine.register(new PeerlessSkillHook({ id: 'peerless-skill', ownerId: 'system', source: 'Peerless Skill' }));
});
