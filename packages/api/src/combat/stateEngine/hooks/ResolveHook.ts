import type { AttackContext, Condition, DamageContext, DeathContext, HookContextMap, HookStage, TurnContext } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { engineSetups, fightOf } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import type { Encounter, Participant } from '@/domain/encounter.ts';
import { addResolve } from '@/combat/runtime/resolve.ts';

/**
 * What charges the Resolve meter (rules/resolve.ts), all at once, in fights only. Seventeen modes, each a slice of
 * RESOLVE_MAX (500): proportional ones scale by the share of max HP, the rest are flat. Tuned so a typical fight
 * earns ~170 — a Heroic Inspiration every ~3 fights (see the Laterbase before retuning).
 */
export const RESOLVE_GAINS = {
  /** You take damage: × damage ÷ your max HP. */
  Grit: 60,
  /** You damage an enemy: × damage ÷ its max HP, at most ValorCap a hit. */
  Valor: 30,
  ValorCap: 15,
  /** An ally takes an enemy's damage: × damage ÷ their max HP. */
  Kinship: 20,
  /** You heal an ally: × healed ÷ their max HP. */
  Mercy: 40,
  /** You put a negative condition on an enemy. */
  Cunning: 15,
  /** A negative condition lands on you. */
  Defiance: 15,
  /** An enemy's attack misses you. */
  Footwork: 10,
  /** An ally drops to 0 HP. */
  Vengeance: 40,
  /** You kill an enemy. */
  Bane: 25,
  /** The party kills a boss. */
  Glory: 50,
  /** An attack that would have hit you misses for an AC raise (Shield, a spell, a reaction). */
  Bulwark: 10,
  /** The party wins a fight. */
  Triumph: 30,
  /** The party gets away. */
  Survival: 15,
  /** You take a turn. */
  Steadfast: 5,
  /** You start your turn with a negative condition. */
  Endurance: 15,
  /** You start your turn at a quarter of your HP or less. */
  Desperation: 15,
  /** You start your turn as the only party member standing. */
  LastStand: 15,
} as const;

/** The conditions that count against you — not your own Flying, Invisible or Concentrating, and not the Unconscious that dropping brings (Vengeance has that). */
const NEGATIVE: ReadonlySet<Condition> = new Set<Condition>([
  'Blinded', 'Burning', 'Charmed', 'Deafened', 'Frightened', 'Grappled', 'Incapacitated', 'Paralyzed', 'Petrified',
  'Poisoned', 'Prone', 'Restrained', 'Silenced', 'Stunned',
]);

const standingPlayers = (e: Encounter): Participant[] => e.players.filter(p => p.isPlayer && !p.isDown() && !p.isDead());
const share = (amount: number, maxHp: number): number => (maxHp > 0 ? amount / maxHp : 0);

async function charge(cid: string, p: Participant | undefined, amount: number, mode: keyof typeof RESOLVE_GAINS): Promise<void> {
  if (p?.isPlayer) await addResolve(cid, p.id, amount, mode);
}

async function onDamage(cid: string, ctx: DamageContext): Promise<void> {
  const fight = fightOf(cid, ctx.targetId);
  const target = fight?.findParticipant(ctx.targetId);
  if (!fight || !target || ctx.amount <= 0) return;
  const source = fight.findParticipant(ctx.sourceId);
  const hostile = !!source && source.teamId !== target.teamId;
  await charge(cid, target, RESOLVE_GAINS.Grit * share(ctx.amount, target.maxHp), 'Grit');
  if (target.isPlayer && hostile) {
    for (const ally of standingPlayers(fight).filter(p => p.id !== target.id)) await charge(cid, ally, RESOLVE_GAINS.Kinship * share(ctx.amount, target.maxHp), 'Kinship');
  }
  if (hostile) await charge(cid, source, Math.min(RESOLVE_GAINS.ValorCap, RESOLVE_GAINS.Valor * share(ctx.amount, target.maxHp)), 'Valor');
}

/** Each attack's AC before any hook raised it — Bulwark is a miss that only the raise made. Same object through both stages. */
const baseAc = new WeakMap<AttackContext, number>();

async function onAttackMissed(cid: string, ctx: AttackContext): Promise<void> {
  const fight = fightOf(cid, ctx.targetId);
  const target = fight?.findParticipant(ctx.targetId);
  const attacker = fight?.findParticipant(ctx.attackerId);
  if (!target?.isPlayer || !attacker || attacker.teamId === target.teamId) return;
  const total = ctx.d20 + ctx.attackBonus; // re-derived here: the runtime only does it once the stage is over
  const hitsAc = (ac: number) => ctx.d20 === 20 || (ctx.d20 !== 1 && total >= ac);
  if (hitsAc(ctx.ac)) return;
  // ponytail: any AC raise counts as the block (Mage Armor too), not only a reaction taken; split them if Bulwark runs hot.
  if (hitsAc(baseAc.get(ctx) ?? ctx.ac)) await charge(cid, target, RESOLVE_GAINS.Bulwark, 'Bulwark');
  else await charge(cid, target, RESOLVE_GAINS.Footwork, 'Footwork');
}

async function onDown(cid: string, ctx: DeathContext): Promise<void> {
  const fight = fightOf(cid, ctx.participantId);
  if (!fight || !ctx.isPlayer) return;
  for (const ally of standingPlayers(fight).filter(p => p.id !== ctx.participantId)) await charge(cid, ally, RESOLVE_GAINS.Vengeance, 'Vengeance');
}

async function onKill(cid: string, ctx: DeathContext): Promise<void> {
  const fight = fightOf(cid, ctx.participantId);
  const dead = fight?.findParticipant(ctx.participantId);
  if (!fight || !dead || dead.isPlayer) return;
  const killer = ctx.sourceId ? fight.findParticipant(ctx.sourceId) : undefined;
  if (killer && killer.teamId !== dead.teamId) await charge(cid, killer, RESOLVE_GAINS.Bane, 'Bane');
  if (dead.creature?.isBoss) for (const p of standingPlayers(fight)) await charge(cid, p, RESOLVE_GAINS.Glory, 'Glory');
}

async function onTurnStart(cid: string, ctx: TurnContext): Promise<void> {
  const fight = fightOf(cid, ctx.participantId);
  const me = fight?.findParticipant(ctx.participantId);
  if (!fight || !me?.isPlayer || me.isDown()) return;
  const char = await getCharacter(cid, me.id);
  if ((char?.conditions ?? []).some(c => NEGATIVE.has(c.name))) await charge(cid, me, RESOLVE_GAINS.Endurance, 'Endurance');
  if (me.currentHp <= me.maxHp / 4) await charge(cid, me, RESOLVE_GAINS.Desperation, 'Desperation');
  const standing = standingPlayers(fight);
  if (standing.length === 1 && fight.players.filter(p => p.isPlayer).length > 1) await charge(cid, me, RESOLVE_GAINS.LastStand, 'LastStand');
}

async function onTurnEnd(cid: string, ctx: TurnContext): Promise<void> {
  await charge(cid, fightOf(cid, ctx.participantId)?.findParticipant(ctx.participantId), RESOLVE_GAINS.Steadfast, 'Steadfast');
}

/** A negative condition landed (applyCondition): Defiance for a player who took it, Cunning for a player who gave it to a foe. */
export async function chargeConditionResolve(cid: string, targetId: string, sourceId: string | undefined, name: Condition): Promise<void> {
  if (!NEGATIVE.has(name) || sourceId === targetId) return;
  const fight = fightOf(cid, targetId);
  const target = fight?.findParticipant(targetId);
  if (!fight || !target) return;
  await charge(cid, target, RESOLVE_GAINS.Defiance, 'Defiance');
  const source = sourceId ? fight.findParticipant(sourceId) : undefined;
  if (source && source.teamId !== target.teamId) await charge(cid, source, RESOLVE_GAINS.Cunning, 'Cunning');
}

/** A player healed someone on their side (applyHealingToPlayer): Mercy, by the share of the ally's max HP restored. */
export async function chargeHealResolve(cid: string, healerId: string | undefined, targetId: string, healed: number): Promise<void> {
  if (!healerId || healerId === targetId || healed <= 0) return;
  const fight = fightOf(cid, targetId);
  const target = fight?.findParticipant(targetId);
  const healer = fight?.findParticipant(healerId);
  if (!target || !healer || healer.teamId !== target.teamId) return;
  await charge(cid, healer, RESOLVE_GAINS.Mercy * share(healed, target.maxHp), 'Mercy');
}

/** The fight's end (claimVictory / endCombatFled): every player who fought it. */
export async function chargeFightEndResolve(cid: string, encounter: Encounter, outcome: 'won' | 'fled'): Promise<void> {
  const mode = outcome === 'won' ? 'Triumph' : 'Survival';
  for (const p of encounter.players.filter(x => x.isPlayer && !x.isDead())) await charge(cid, p, RESOLVE_GAINS[mode], mode);
}

/** One campaign-wide hook per stage. Lowest priority: it reads the numbers every other hook has already settled. */
class ResolveHook<S extends HookStage> extends Hook<S> {
  constructor(readonly stage: S, private readonly run: (cid: string, ctx: HookContextMap[S]) => Promise<void>, priority = -1000) {
    super({ id: `resolve:${stage}`, ownerId: 'system', source: 'Resolve', priority });
  }

  matches(): boolean {
    return true;
  }

  async apply(ctx: HookContextMap[S], engine: StateEngine): Promise<void> {
    await this.run(engine.campaignId, ctx);
  }
}

engineSetups.push(engine => {
  // Highest priority: the AC as the attack was made, before anything raised it.
  engine.register(new ResolveHook('beforeAttackRoll', async (_cid, ctx) => { baseAc.set(ctx, ctx.ac); }, 1000));
  engine.register(new ResolveHook('afterAttackRoll', onAttackMissed));
  engine.register(new ResolveHook('afterDamage', onDamage));
  engine.register(new ResolveHook('onDown', onDown));
  engine.register(new ResolveHook('onKill', onKill));
  engine.register(new ResolveHook('beforeTurn', onTurnStart));
  engine.register(new ResolveHook('afterTurn', onTurnEnd));
});
