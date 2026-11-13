import type { AttackContext, DamageContext, ReactionOfferOption } from 'shared';
import { bardicDie, classLevel, featureSource, resourceCurrent, trySpendResource } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { seesWithin } from '@/combat/stateEngine/hooks/RerollOfferHook.ts';
import { campaignRoom, fightOf, io } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { resolveHit, rollDice } from '@/combat/dice.ts';
import { postChat } from '@/partyGroups.ts';

const NAME = 'Cutting Words';
const RANGE_FT = 60;
const ATTACK_KEY = 'Cutting Words>attack';
const DAMAGE_KEY = 'Cutting Words>damage';

/**
 * College of Lore 3, Cutting Words (2024 PHB): when a creature you can see within 60 feet makes a damage roll or
 * succeeds on an ability check or attack roll, take a Reaction and expend a Bardic Inspiration use — roll the Bardic
 * Die and subtract it from that roll. Offered on an enemy's hit, beside Shield / Silvery Barbs in the same sidebar
 * (ReactionOfferHook for a hit on the bard, RerollOfferHook for a hit on anyone else): cut the attack roll (only
 * offered when the die could turn it into a miss — a natural 20 can't be), or the damage that hit is about to deal.
 * ponytail: enemy ability checks and damage outside an attack (a breath weapon's save-for-half) aren't offered — no
 * reaction broker sits on those stages yet; add one there if a player asks for it.
 */
export async function cuttingWordsOffer(
  a: AttackContext, ownerId: string, engine: StateEngine,
): Promise<{ options: ReactionOfferOption[]; settle: (picked: string) => Promise<void> } | undefined> {
  const cid = engine.campaignId;
  const fight = fightOf(cid, ownerId);
  const owner = fight?.findParticipant(ownerId);
  const attacker = fight?.findParticipant(a.attackerId);
  if (!fight || !owner || !attacker || attacker.teamId === owner.teamId || attacker.isDead()) return undefined;
  if (!resolveHit(a.d20, a.total - a.d20, a.ac)) return undefined;
  const char = await getCharacter(cid, ownerId);
  const lore = char && featureSource(char, NAME);
  if (!char || !lore || resourceCurrent(char, 'bardicInspiration') <= 0) return undefined;
  if (!seesWithin(cid, ownerId, a.attackerId, RANGE_FT)) return undefined;

  const die = bardicDie(classLevel(char, 'Bard') || lore.level);
  const base = { spellName: NAME, kind: 'cuttingWords' as const, attackerName: a.attackerName, targetName: a.targetId === ownerId ? 'you' : a.targetName, attackTotal: a.total, currentAc: a.ac, roll: { d20: a.d20, total: a.total } };
  const options: ReactionOfferOption[] = [
    ...(a.d20 !== 20 && a.total - die < a.ac ? [{ ...base, key: ATTACK_KEY, sourceName: `attack roll (1d${die})` }] : []),
    { ...base, key: DAMAGE_KEY, sourceName: `damage (1d${die})` },
  ];

  const settle = async (picked: string) => {
    if (picked !== ATTACK_KEY && picked !== DAMAGE_KEY) return;
    // The player spent the whole window deciding.
    if (!fightOf(cid, ownerId) || !owner.hasResource('reaction')) return;
    const fresh = await getCharacter(cid, ownerId);
    const resourceUses = fresh && trySpendResource(fresh, 'bardicInspiration');
    if (!resourceUses) return;
    await updateCharacter(cid, ownerId, c => ({ ...c, resourceUses }));
    io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: ownerId, resourceUses });
    owner.trySpend('reaction');
    emitResources(cid, owner);

    const cut = rollDice(`1d${die}`);
    if (picked === ATTACK_KEY) {
      a.attackBonus -= cut;
      a.total -= cut;
    } else {
      engine.register(new CuttingWordsDamageHook({ id: `cutting-words:${ownerId}:${a.attackerId}`, ownerId: a.attackerId, source: NAME, kind: 'cuttingWordsDamage', targetId: a.targetId, cut, round: fight.currentRound?.number ?? 1 }));
    }
    const what = picked === ATTACK_KEY ? `attack roll (${a.total + cut} → ${a.total})` : 'damage';
    console.log(`[reaction] ${owner.name} uses ${NAME}: −${cut} on ${attacker.name}'s ${what}`);
    void postChat(cid, { text: `${owner.name} uses ${NAME}: ${attacker.name}'s ${what} takes −${cut}.`, senderName: 'System', timestamp: Date.now() }, [ownerId]);
  };
  return { options, settle };
}

/**
 * Cutting Words cut from damage: the attacker's next damage to that target this round loses `cut` (before resistance,
 * like any flat reduction — 2024 PHB), then it's spent. Owned by the attacker, so it reads the damage they deal.
 */
export class CuttingWordsDamageHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  private readonly targetId: string;
  private readonly cut: number;
  private readonly round: number;

  constructor(props: HookProps & { targetId: string; cut: number; round: number }) {
    super({ priority: 5, ...props });
    this.targetId = props.targetId;
    this.cut = props.cut;
    this.round = props.round;
  }

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && ctx.targetId === this.targetId && !ctx.missed;
  }

  apply(ctx: DamageContext, engine: StateEngine): void {
    engine.unregister(this.id);
    if ((fightOf(engine.campaignId, this.ownerId)?.currentRound?.number ?? this.round) !== this.round) return;
    const before = ctx.amount;
    ctx.amount = Math.max(0, ctx.amount - this.cut);
    (ctx.resistances ??= []).push({ label: `${NAME} (−${this.cut})`, before, after: ctx.amount });
  }
}
