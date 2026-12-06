import { LEGENDARY_OPTIONS, type LegendaryOption } from 'shared';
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

/** After another creature's turn: one point — on what a co-GM game's GM queued for it (Creature.legendary.queued),
 * if it still can, else on the best option it still has. */
export async function legendaryTurn(cid: string, actor: Participant): Promise<void> {
  const c = actor.creature;
  const fight = fightOf(cid, actor.id);
  const queued = c?.legendary.queued;
  if (c) delete c.legendary.queued;
  if (!c || !fight || fight.ended || fight.cinematic || c.isDead() || actor.isDown() || c.legendary.left <= 0 || restrictionsOf(c.conditions).noActions) return;
  const positions = positionsOf(cid, actor.id);
  const me = positions[actor.id];
  if (!me) return;
  const name = c.shortName ?? c.name;
  const foes = fight.turnOrder.filter(p => p.teamId !== actor.teamId && !p.isDown() && positions[tokenKey(p)]);
  const at = (p: Participant) => positions[tokenKey(p)]!;
  const spend = (option: LegendaryOption) => { c.legendary.left--; c.legendary.used.add(option); };
  const attack = [...c.attacks].sort((a, b) => b.bonus - a.bonus)[0];
  const reach = (attack?.range ?? 5) / 5;
  const reaches = (p: Participant) => cells(me, at(p)) <= reach && heightApart(cid, actor.id, p.id) <= reach * 5;
  const ready = c.actions.find(a => (a.kind === 'aoe' || a.kind === 'debuff') && !c.spentActions.has(a.id));
  const inRange = (p: Participant) => !!ready && cells(me, at(p)) * 5 <= ('range' in ready ? ready.range ?? 30 : 30);

  // Strike: its best attack. Cast: one of its actions back from recharge. Move: half its Speed, no Opportunity Attacks.
  const strike = async (target: Participant) => {
    spend('strike');
    await say(cid, actor, `${name} lashes out between turns (legendary action).`);
    await resolveCreatureAttack(cid, actor, c, attack!, target, positions, at(target));
  };
  const cast = async (target: Participant) => {
    spend('cast');
    if ('recharge' in ready! && ready.recharge) c.spentActions.add(ready.id);
    await say(cid, actor, `${name} turns ${ready!.name} on them between turns (legendary action).`);
    await executeSpecialAction(cid, actor, ready!, target, fight.currentRound?.number ?? 1);
  };
  const move = async (how: 'retreat' | 'approach', centre: { gx: number; gy: number }, line: string) => {
    spend('move');
    const disengaging = actor.disengaging;
    actor.disengaging = true;
    const to = await walkParticipant(cid, actor, me, how, centre, Math.floor((c.speed * ROUND_MOVE) / 5) * 5, how === 'retreat' ? 0 : 5, c.conditions);
    actor.disengaging = disengaging;
    positions[actor.id] = to;
    await say(cid, actor, line);
  };

  const picked = queued && !c.legendary.used.has(queued.option) ? foes.find(p => p.id === queued.targetId) : undefined;
  if (queued?.option === 'strike' && attack && picked && reaches(picked)) return strike(picked);
  if (queued?.option === 'cast' && picked && inRange(picked)) return cast(picked);
  if (queued?.option === 'move' && picked && !c.legendary.used.has('move')) return move('approach', at(picked), `${name} surges toward ${picked.name} (legendary action).`);

  // The engine's pick: Strike the weakest hero in reach, else Cast on whoever's in range, else Move.
  const inReach = foes.filter(reaches).sort((a, b) => a.currentHp - b.currentHp);
  if (attack && inReach[0] && !c.legendary.used.has('strike')) return strike(inReach[0]);
  const target = ready && foes.find(inRange);
  if (ready && target && !c.legendary.used.has('cast')) return cast(target);

  // Out of a crowd pressing it, else to the nearest hero.
  if (c.legendary.used.has('move') || !foes.length) return;
  const beside = foes.filter(p => cells(me, at(p)) <= 1);
  const nearest = [...foes].sort((a, b) => cells(me, at(a)) - cells(me, at(b)))[0]!;
  const crowded = beside.length >= CROWD;
  if (!crowded && cells(me, at(nearest)) <= reach) return; // already where it wants to be: keep the point
  const centre = crowded ? { gx: Math.round(beside.reduce((t, p) => t + at(p).gx, 0) / beside.length), gy: Math.round(beside.reduce((t, p) => t + at(p).gy, 0) / beside.length) } : at(nearest);
  await move(crowded ? 'retreat' : 'approach', centre, crowded ? `${name} breaks out of the press around it (legendary action).` : `${name} surges toward ${nearest.name} (legendary action).`);
}

/** A co-GM game's GM queues one of the boss's legendary options, on `targetId`, for after the current turn
 * (docs/CO-GM.md, chunk 2c). The reason it can't, or null once queued — a later queue replaces it. */
export function queueLegendary(c: Creature, option: unknown, target: Participant | undefined): string | null {
  if (!c.legendaryActions) return 'It has no legendary actions';
  if (!LEGENDARY_OPTIONS.includes(option as LegendaryOption)) return 'Strike, cast or move';
  const o = option as LegendaryOption;
  if (c.legendary.left <= 0) return 'Its legendary actions are spent until its turn';
  if (c.legendary.used.has(o)) return `It has already used ${o} since its turn`;
  if (!target) return 'Pick who it acts on';
  c.legendary.queued = { option: o, targetId: target.id };
  return null;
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
