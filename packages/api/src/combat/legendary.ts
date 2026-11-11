import { heightApart } from '@/combat/runtime/proximity.ts';
import type { Creature } from '@/domain/creature.ts';
import type { Participant } from '@/domain/encounter.ts';
import { fightOf, getStateEngine, positionsOf } from '@/state.ts';
import { postChat } from '@/partyGroups.ts';
import { tokenKey } from './ai/planEvaluator.ts';
import type { TacticalContext } from './ai/types.ts';
import { executeSpecialAction } from './ai/executor.ts';
import { resolveCreatureAttack } from './runtime/ai.ts';
import { walkParticipant } from './runtime/movement.ts';
import { restrictionsOf } from './conditions/restrictions.ts';
import { aimCells, landArea } from './battlefield.ts';
import { LairActionHook, LegendaryActionHook } from './stateEngine/hooks/LegendaryHooks.ts';

/**
 * A boss's legendary actions, legendary resistance and lair (Max, 2026-10-23; bought in dungeon/bossBudget.ts).
 *
 * Legendary actions are points, not moves: after any other creature's turn it may spend one on something it already
 * has — Move (half its Speed, no Opportunity Attacks), Strike (one of its attacks), Cast (one of its actions, off
 * recharge) — each once between its own turns (2024 rule), the points back at its turn's start. The engine picks: Strike
 * a hero in reach, else Cast, else Move out of a crowd or to the nearest hero.
 *
 * Legendary resistance turns a failed save into a success, a few times a fight — spent only on a save that would lay a
 * condition, never on plain damage. Lair actions are its room acting at the top of each round, cycled: set pieces of the
 * room's own things, landing at once.
 */

const ROUND_MOVE = 0.5;
/** Heroes beside it that make it step out of the crowd. */
const CROWD = 3;

const cells = (a: { gx: number; gy: number }, b: { gx: number; gy: number }) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

/** Its points back, its options fresh — the start of its own turn. */
export function refreshLegendary(c: Creature): void {
  c.legendary.left = c.legendaryActions;
  c.legendary.used.clear();
}

async function say(cid: string, boss: Participant, text: string): Promise<void> {
  await postChat(cid, { text, senderName: 'Combat', timestamp: Date.now() }, [boss.id]);
}

/** After another creature's turn: one point, on the best option it still has. */
export async function legendaryTurn(cid: string, actor: Participant): Promise<void> {
  const c = actor.creature;
  const fight = fightOf(cid, actor.id);
  if (!c || !fight || fight.ended || fight.cinematic || c.isDead() || actor.isDown() || c.legendary.left <= 0 || restrictionsOf(c.conditions).noActions) return;
  const positions = positionsOf(cid, actor.id);
  const me = positions[actor.id];
  if (!me) return;
  const name = c.shortName ?? c.name;
  const foes = fight.turnOrder.filter(p => p.teamId !== actor.teamId && !p.isDown() && positions[tokenKey(p)]);
  const at = (p: Participant) => positions[tokenKey(p)]!;
  const spend = (option: string) => { c.legendary.left--; c.legendary.used.add(option); };

  // Strike: its best attack, on the weakest hero it can reach.
  const attack = [...c.attacks].sort((a, b) => b.bonus - a.bonus)[0];
  const reach = (attack?.range ?? 5) / 5;
  const inReach = foes.filter(p => cells(me, at(p)) <= reach && heightApart(cid, actor.id, p.id) <= reach * 5).sort((a, b) => a.currentHp - b.currentHp);
  if (attack && inReach[0] && !c.legendary.used.has('strike')) {
    spend('strike');
    await say(cid, actor, `${name} lashes out between turns (legendary action).`);
    await resolveCreatureAttack(cid, actor, c, attack, inReach[0], positions, at(inReach[0]));
    return;
  }

  // Cast: one of its actions back from recharge, on whoever's in its range.
  const ready = c.actions.find(a => (a.kind === 'aoe' || a.kind === 'debuff') && !c.spentActions.has(a.id));
  const target = ready && foes.find(p => cells(me, at(p)) * 5 <= ('range' in ready ? ready.range ?? 30 : 30));
  if (ready && target && !c.legendary.used.has('cast')) {
    spend('cast');
    if ('recharge' in ready && ready.recharge) c.spentActions.add(ready.id);
    await say(cid, actor, `${name} turns ${ready.name} on them between turns (legendary action).`);
    await executeSpecialAction(cid, actor, ready, target, fight.currentRound?.number ?? 1);
    return;
  }

  // Move: out of a crowd pressing it, else to the nearest hero — half its Speed, no Opportunity Attacks.
  if (c.legendary.used.has('move') || !foes.length) return;
  const beside = foes.filter(p => cells(me, at(p)) <= 1);
  const nearest = [...foes].sort((a, b) => cells(me, at(a)) - cells(me, at(b)))[0]!;
  const crowded = beside.length >= CROWD;
  if (!crowded && cells(me, at(nearest)) <= reach) return; // already where it wants to be: keep the point
  const centre = crowded ? { gx: Math.round(beside.reduce((t, p) => t + at(p).gx, 0) / beside.length), gy: Math.round(beside.reduce((t, p) => t + at(p).gy, 0) / beside.length) } : at(nearest);
  spend('move');
  const disengaging = actor.disengaging;
  actor.disengaging = true;
  const to = await walkParticipant(cid, actor, me, crowded ? 'retreat' : 'approach', centre, Math.floor((c.speed * ROUND_MOVE) / 5) * 5, crowded ? 0 : 5, c.conditions);
  actor.disengaging = disengaging;
  positions[actor.id] = to;
  await say(cid, actor, crowded ? `${name} breaks out of the press around it (legendary action).` : `${name} surges toward ${nearest.name} (legendary action).`);
}

/** A failed save it can shrug off: true, a resistance spent, when it would have laid a condition and it has one left. */
export async function legendaryResists(cid: string, c: Creature | undefined, layingCondition: boolean): Promise<boolean> {
  if (!c || !layingCondition || c.legendary.resists <= 0) return false;
  c.legendary.resists--;
  const boss = fightOf(cid, c.id)?.findParticipant(c.id);
  if (boss) await say(cid, boss, `${c.shortName ?? c.name} shrugs it off — Legendary Resistance (${c.legendary.resists} left).`);
  return true;
}

/** The top of a round: its room's next lair action lands on whoever it catches most of. */
export async function lairTurn(cid: string, actor: Participant): Promise<void> {
  const c = actor.creature;
  const fight = fightOf(cid, actor.id);
  if (!c?.lairActions.length || !fight || fight.ended || fight.cinematic || c.isDead()) return;
  const action = c.lairActions[c.legendary.lair++ % c.lairActions.length]!;
  const ctx: TacticalContext = { cid, actor, positions: positionsOf(cid, actor.id), allParticipants: fight.turnOrder, round: fight.currentRound?.number ?? 1 };
  const placed = aimCells(cid, actor, action, ctx);
  if (!placed) return;
  const telling = action.telegraphs?.[0] ?? action.telegraph;
  if (telling) await postChat(cid, { text: telling, senderName: 'Virtual DM', timestamp: Date.now() }, [actor.id]);
  await landArea(cid, actor, c, action, placed.cells, placed.aim, telling);
}

/** At the fight's start, a boss with any of these gets the hooks that run them. */
export function registerLegendary(cid: string, actor: Participant): void {
  const c = actor.creature;
  if (!c) return;
  const engine = getStateEngine(cid);
  const base = { ownerId: actor.id, source: 'Legendary', kind: 'legendary' };
  if (c.legendaryActions) engine.register(new LegendaryActionHook({ ...base, id: `legendary:${actor.id}`, onFire: () => legendaryTurn(cid, actor) }));
  if (c.lairActions.length) engine.register(new LairActionHook({ ...base, id: `lair:${actor.id}`, source: 'Lair', onFire: () => lairTurn(cid, actor) }));
}
