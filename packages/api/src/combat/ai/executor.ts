import { randomUUID } from 'crypto';
import type { EnemyAction, EnemyStatBlock } from 'shared';
import { gap3dFt } from 'shared';
import { sizeOf } from './planEvaluator.ts';
import type { Creature } from '../../domain/creature.ts';
import type { Participant } from '../../domain/encounter.ts';
import { campaignRoom, fightOf, toFight, toDungeonOf, positionsOf, getStateEngine } from '../../state.ts';
import { } from '../../storage.ts';
import { rollDice } from '../dice.ts';
import { applyDamageToCreature, applyDamageToPlayer, applyHealingToCreature, applyHealingToPlayer } from '../runtime/damage.ts';
import { rollSavingThrow, emitCombatRoll, isMagicalEffect } from '../runtime/rolls.ts';
import { addToTurnOrder } from '../runtime/lifecycle.ts';
import { RollModifierHook } from '../stateEngine/hooks/RollModifierHook.ts';
import { AcModifierHook } from '../stateEngine/hooks/AcModifierHook.ts';
import { RoundExpiryHook } from '../stateEngine/hooks/ExpiryHook.ts';
import { damageAfterSave } from '@/combat/runtime/evasion.ts';
import { postChat } from '../../partyGroups.ts';
import { counterspelled } from '@/combat/runtime/counterspell.ts';

/**
 * Runs whatever a plan's actions[]-sourced action does — the counterpart to runEnemyAI's existing
 * attacks[] resolution (kept where it is, in runtime.ts, since it's already fully wired into the
 * reaction/Sanctuary/blade-ward machinery a plain weapon swing needs). These five kinds are new
 * behavior with no equivalent to reuse, so they land here instead of growing runEnemyAI further.
 */
export async function executeSpecialAction(cid: string, actor: Participant, action: EnemyAction, target: Participant, round: number): Promise<void> {
  if (await counterspelled(cid, actor, action.name)) { announce(cid, actor, `${actor.name}'s ${action.name} is countered.`); return; } // the action is spent
  switch (action.kind) {
    case 'aoe': return executeAoe(cid, actor, action, target);
    case 'heal': return executeHeal(cid, actor, action, target);
    case 'buff': return executeModifier(cid, actor, action, target, round);
    case 'debuff': return executeModifier(cid, actor, action, target, round);
    case 'summon': return executeSummon(cid, actor, action);
  }
}

export async function dealDamage(cid: string, sourceId: string, sourceName: string, target: Participant, amount: number, damageType: string | undefined): Promise<void> {
  const engine = getStateEngine(cid);
  const dmgCtx = await engine.trigger('beforeDamage', {
    sourceId, targetId: target.id, targetName: target.name, amount, damageType, sourceName,
  });
  const damage = Math.max(0, dmgCtx.amount);
  if (target.isPlayer) await applyDamageToPlayer(cid, target, damage, { sourceId, damageType });
  else await applyDamageToCreature(cid, target.id, damage, { sourceId, damageType });
  await engine.trigger('afterDamage', dmgCtx);
}

function announce(cid: string, actor: Participant, text: string): void {
  void postChat(cid, { text, senderName: 'Combat', timestamp: Date.now() }, [actor.id]);
}

async function executeAoe(cid: string, actor: Participant, action: Extract<EnemyAction, { kind: 'aoe' }>, target: Participant): Promise<void> {
  const encounter = fightOf(cid, actor.id);
  if (!encounter) return;
  const positions = positionsOf(cid, actor.id);
  const centerKey = target.isPlayer ? target.name : target.id;
  const center = positions[centerKey];
  if (!center) return;

  const affected = encounter.turnOrder.filter(p => p.teamId !== actor.teamId && !p.isDown());
  for (const p of affected) {
    const key = p.isPlayer ? p.name : p.id;
    const pos = positions[key];
    if (!pos) continue;
    if (gap3dFt(center, 'Medium', target.elevationFt, pos, sizeOf(p), p.elevationFt) > action.radius) continue; // a blast where the target is, height counted

    let damage = rollDice(action.damage);
    if (action.saveAbility && action.saveDC !== undefined) {
      const { saved, breakdown } = await rollSavingThrow(cid, p.id, action.saveAbility, action.saveDC, [], [], isMagicalEffect(action.name, action.damageType));
      emitCombatRoll(cid, p.id, { actorName: p.name, label: `${action.saveAbility.toUpperCase()} save vs ${action.name}`, dc: action.saveDC, success: saved, breakdown });
      damage = await damageAfterSave(cid, p.id, action.saveAbility, damage, saved, true);
    }
    if (damage <= 0) continue;
    await dealDamage(cid, actor.id, action.name, p, damage, action.damageType);
  }
  announce(cid, actor, `${actor.name} unleashes ${action.name}!`);
}

async function executeHeal(cid: string, actor: Participant, action: Extract<EnemyAction, { kind: 'heal' }>, target: Participant): Promise<void> {
  const amount = rollDice(action.healFormula);
  if (target.isPlayer) applyHealingToPlayer(cid, target, target.id, amount, action.name, actor.id);
  else applyHealingToCreature(cid, target.id, amount);
  announce(cid, actor, `${actor.name} casts ${action.name} on ${target.name}, restoring ${amount} HP.`);
}

/** Buff and debuff share one execution path — same hook primitives, opposite sign, debuff gated by a save. */
async function executeModifier(cid: string, actor: Participant, action: Extract<EnemyAction, { kind: 'buff' | 'debuff' }>, target: Participant, round: number): Promise<void> {
  if (action.kind === 'debuff' && action.saveAbility && action.saveDC !== undefined) {
    const { saved, breakdown } = await rollSavingThrow(cid, target.id, action.saveAbility, action.saveDC, [], [], isMagicalEffect(action.name, undefined));
    emitCombatRoll(cid, target.id, { actorName: target.name, label: `${action.saveAbility.toUpperCase()} save vs ${action.name}`, dc: action.saveDC, success: saved, breakdown });
    if (saved) { announce(cid, actor, `${target.name} resists ${action.name}.`); return; }
  }

  const engine = getStateEngine(cid);
  const sign = action.kind === 'buff' ? 1 : -1;
  const die = action.kind === 'buff' ? action.rollBonusDie : action.rollPenaltyDie;
  const ac = action.kind === 'buff' ? action.acBonus : action.acPenalty;
  const hookIds: string[] = [];

  if (die) {
    const h = new RollModifierHook({ ownerId: target.id, source: action.name, dieSize: die, sign, kind: 'rollModifier' });
    engine.register(h);
    hookIds.push(h.id);
  }
  if (ac) {
    const h = new AcModifierHook({ ownerId: target.id, source: action.name, value: sign * Math.abs(ac) });
    engine.register(h);
    hookIds.push(h.id);
  }
  if (hookIds.length) {
    engine.register(new RoundExpiryHook({ ownerId: target.id, source: action.name, targetHookIds: hookIds, expiresOnRound: round + action.durationRounds }));
  }

  announce(cid, actor, action.kind === 'buff'
    ? target.id === actor.id ? `${actor.name} raises ${action.name}.` : `${actor.name} bolsters ${target.name} with ${action.name}.`
    : `${actor.name} afflicts ${target.name} with ${action.name}.`);
}

/**
 * ponytail: no per-role stat-block library exists (roles are behavior templates, not authored
 * monster stats — see roleTemplates.ts), and calling the encounter-generation LLM mid-turn would
 * stall a live combat round. A summon is instead a weakened copy of its conjurer: same stats,
 * a third the HP, quarter the CR, its own first attack. Upgrade to real per-role stat templates
 * if a Conjurer ever needs to summon something mechanically distinct from its own kit.
 */
function deriveSummonStatBlock(summoner: Creature, action: Extract<EnemyAction, { kind: 'summon' }>, index: number): EnemyStatBlock {
  return {
    id: randomUUID(),
    name: `${action.name} ${index + 1}`,
    size: 'Medium',
    cr: Math.max(0.125, summoner.cr / 4),
    hp: Math.max(1, Math.round(summoner.hp / 3)),
    ac: summoner.ac,
    speed: summoner.speed,
    stats: summoner.stats,
    attacks: summoner.attacks.length ? [summoner.attacks[0]!] : [{ name: 'Slam', bonus: 2, damage: '1d4' }],
    creatureType: summoner.creatureType,
    role: action.templateRole,
  };
}

/** An open cell next to (gx, gy) — floor too, when the dungeon's `cells` are given. */
export function findOpenAdjacent(positions: Record<string, { gx: number; gy: number }>, gx: number, gy: number, cells?: number[][]): { gx: number; gy: number } {
  const offsets = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const occupied = new Set(Object.values(positions).map(p => `${p.gx},${p.gy}`));
  for (const [dx, dy] of offsets) {
    const c = { gx: gx + dx!, gy: gy + dy! };
    if (c.gx >= 0 && c.gy >= 0 && !occupied.has(`${c.gx},${c.gy}`) && (!cells || cells[c.gy]?.[c.gx] === 1)) return c;
  }
  return { gx, gy }; // no open cell — stack on the summoner's own rather than fail the summon outright
}

async function executeSummon(cid: string, actor: Participant, action: Extract<EnemyAction, { kind: 'summon' }>): Promise<void> {
  const encounter = fightOf(cid, actor.id);
  const creature = actor.creature;
  if (!encounter || !creature) return;
  // Summons fight for whoever summoned them, not for the generic enemy side.
  const summonerTeam = encounter.teams.find(t => t.id === actor.teamId) ?? { id: actor.teamId, name: actor.teamId };

  const positions = positionsOf(cid, actor.id);
  const selfPos = positions[actor.id];
  const spawned: Participant[] = [];

  for (let i = 0; i < action.count; i++) {
    const participant = encounter.spawnEnemy(deriveSummonStatBlock(creature, action, i), summonerTeam);
    spawned.push(participant);
    if (selfPos) {
      const pos = findOpenAdjacent(positions, selfPos.gx, selfPos.gy);
      positions[participant.id] = pos;
      toDungeonOf(cid, participant.id).emit('token:moved', { tokenId: participant.id, gx: pos.gx, gy: pos.gy });
    }
  }
  addToTurnOrder(cid, encounter, spawned);

  toFight(encounter).emit('encounter:ready', encounter.enemies.filter(p => p.creature).map(p => p.creature!.toStatBlock()));
  announce(cid, actor, `${actor.name} summons ${spawned.map(p => p.name).join(', ')}!`);
}
