import { footprint, type GmCreatureTurn } from 'shared';
import type { Encounter, Participant } from '../domain/encounter.ts';
import { dungeonOf, gmRoom, io, positionsOf } from '../state.ts';
import { GmRefusal } from './refusal.ts';
import { takenCells, walkParticipant } from '../combat/runtime/movement.ts';
import { gapBetween, sizeOf, tokenKey, MELEE_REACH_FT } from '../combat/ai/planEvaluator.ts';
import { executeSpecialAction } from '../combat/ai/executor.ts';
import { trySpendAction } from '../socketHandlers/combatHelpers.ts';
import type { TacticalContext } from '../combat/ai/types.ts';
import { humanGmAtTable } from './gateCache.ts';
import { refreshLegendary } from '../combat/legendary.ts';
import { resolveCreatureAttack, runEnemyAI } from '../combat/runtime/ai.ts';
import { effectiveSpeedFor } from '../combat/runtime/statusEffects.ts';
import { advanceTurn } from '../combat/runtime/lifecycle.ts';
import { readyBattlefieldAction, restBattlefield, startBossTurn } from '../combat/battlefield.ts';
import { logError } from '../logger.ts';

// A co-GM game's creature turns, run by hand from the GM's seat (docs/CO-GM.md, chunk 2a). The lifecycle hands a
// creature's turn here instead of to the engine's tactics (emitTurn); the turn then waits until the GM ends it, lets
// the engine play it (Auto), or tags the VDM in.

/** What a waiting creature turn has left. One per fight: split groups can each be mid-fight. */
interface Waiting { encounter: Encounter; actor: Participant; movementLeftFt: number; actionUsed: boolean; swingsLeft: number }
const waiting = new Map<string, Map<string, Waiting>>();

/** Whether `cid`'s creature turns wait for its GM: a co-GM game whose VDM isn't tagged in. A player's own summon
 * keeps its usual turn either way. */
export function gmRunsCreature(cid: string, actor: Participant): boolean {
  return humanGmAtTable(cid) && !actor.isPlayer && !actor.ownerId;
}

const turnOf = (w: Waiting): GmCreatureTurn => {
  const creature = w.encounter.findCreature(w.actor.id);
  const setPieces = creature?.battlefieldActions.filter(a => !creature.hasLost(a.name)).map(a => ({ name: a.name, telegraph: a.telegraph })) ?? [];
  const readied = creature?.battlefield.pending?.name;
  return {
    id: w.actor.id, name: w.actor.name, movementLeftFt: w.movementLeftFt, actionUsed: w.actionUsed, swingsLeft: w.swingsLeft, recharging: creature ? [...creature.spentActions] : [],
    ...(setPieces.length ? { setPieces, setPieceRest: creature!.battlefield.cooldown } : {}), ...(readied ? { readied } : {}),
  };
};

/** Every creature turn waiting on `cid`'s GM. A fight that ended however it ended (a victory, a flight, torn down)
 * takes its waiting turn with it. */
export function waitingTurns(cid: string): Waiting[] {
  const forCid = waiting.get(cid);
  if (!forCid) return [];
  for (const [id, w] of forCid) if (w.encounter.ended) forCid.delete(id);
  return [...forCid.values()];
}

/** The creature turn waiting on `cid`'s GM in `encounter`, if any. */
export const waitingTurn = (cid: string, encounter: Encounter): Waiting | undefined => waitingTurns(cid).find(w => w.encounter === encounter);

/** Tells the GM seats what's waiting on them now (or that nothing is). */
export function tellGm(cid: string): void {
  io.to(gmRoom(cid)).emit('gm:turn', gmTurnNow(cid));
}

/** The first creature turn waiting on `cid`'s GM, as the GM's sheet shows it. */
export function gmTurnNow(cid: string): GmCreatureTurn | null {
  const first = waitingTurns(cid)[0];
  return first ? turnOf(first) : null;
}

function forget(cid: string, encounter: Encounter): void {
  waiting.get(cid)?.delete(encounter.id);
  tellGm(cid);
}

/** The lifecycle's hand-off: the creature's turn starts (its recharges roll, its legendary points come back and a set
 * piece readied last turn lands, as the engine's turn does), and waits on the GM. */
export async function offerGmTurn(cid: string, encounter: Encounter, actor: Participant): Promise<void> {
  const creature = encounter.findCreature(actor.id);
  if (!creature || !positionsOf(cid, actor.id)[actor.id]) return advanceTurn(cid, encounter);
  creature.rechargeActions();
  refreshLegendary(creature);
  await startBossTurn(cid, actor, creature);
  if (encounter.ended || actor.isDown()) return;
  const movementLeftFt = Math.max(0, (await effectiveSpeedFor(cid, actor.id, creature.speed)) - actor.standUpCostFt);
  if (encounter.ended || encounter.currentActor !== actor) return;
  const forCid = waiting.get(cid) ?? new Map<string, Waiting>();
  forCid.set(encounter.id, { encounter, actor, movementLeftFt, actionUsed: false, swingsLeft: 0 });
  waiting.set(cid, forCid);
  tellGm(cid);
}

/** The GM ends the waiting turn in `encounter`. */
export function endGmTurn(cid: string, encounter: Encounter): void {
  const w = waitingTurn(cid, encounter);
  if (!w) return;
  const creature = encounter.findCreature(w.actor.id);
  if (creature) restBattlefield(creature);
  forget(cid, encounter);
  advanceTurn(cid, encounter);
}

/** The engine plays the rest of the waiting turn (Auto, or the VDM tagged in). runEnemyAI ends the turn itself. */
export function handToEngine(cid: string, encounter: Encounter): void {
  const w = waitingTurn(cid, encounter);
  if (!w) return;
  forget(cid, encounter);
  void runEnemyAI(cid, w.actor).catch(err => {
    logError('coGm/creatureTurn:auto', err);
    if (!encounter.ended && encounter.currentActor === w.actor) advanceTurn(cid, encounter);
  });
}

/** The VDM was tagged in: every turn waiting on the GM goes to the engine now, so no fight sits stalled. */
export function handAllToEngine(cid: string): void {
  for (const w of waitingTurns(cid)) handToEngine(cid, w.encounter);
}

/** A fight ended or was torn down: nothing of it waits on the GM any more. */
export function dropGmTurn(cid: string, encounter: Encounter): void {
  if (waitingTurn(cid, encounter)) forget(cid, encounter);
}

// ── What the GM does with the waiting turn ────────────────────────────────────────────────────────────────────────
// Each throws a GmRefusal with the reason when the rules (or the request) don't allow it.

/** The waiting turn of creature `id`, or a refusal: only the creature whose turn it is can act. */
function turnFor(cid: string, id: unknown): Waiting {
  const w = waitingTurns(cid).find(t => t.actor.id === id);
  if (!w || w.encounter.ended || w.encounter.currentActor !== w.actor) throw new GmRefusal("It isn't that creature's turn");
  return w;
}

const ctxOf = (cid: string, w: Waiting): TacticalContext => ({
  cid, actor: w.actor, positions: positionsOf(cid, w.actor.id), allParticipants: w.encounter.turnOrder, round: w.encounter.currentRound?.number ?? 1,
});

/** Who it may target: anyone else still standing in its fight. */
function targetIn(w: Waiting, targetId: unknown): Participant {
  const target = typeof targetId === 'string' ? w.encounter.findParticipant(targetId) : undefined;
  if (!target || target === w.actor || target.isDead()) throw new GmRefusal("That target isn't in this fight");
  return target;
}

/** After anything it does: a turn whose creature fell (an Opportunity Attack) or whose fight is over waits no more. */
function settle(cid: string, w: Waiting): void {
  if (w.encounter.ended) { forget(cid, w.encounter); return; }
  if (w.actor.isDown()) { endGmTurn(cid, w.encounter); return; }
  tellGm(cid);
}

/** Walks the creature toward (gx, gy) — wall-aware, step by step, opening doors and provoking as any walk does
 * (walkParticipant) — as far as its speed has left. */
export async function gmMove(cid: string, id: unknown, gx: unknown, gy: unknown): Promise<void> {
  const w = turnFor(cid, id);
  if (!Number.isInteger(gx) || !Number.isInteger(gy)) throw new GmRefusal("That isn't a cell on the map");
  const to = { gx: gx as number, gy: gy as number };
  const key = tokenKey(w.actor);
  const map = dungeonOf(cid, key);
  const from = positionsOf(cid, key)[key];
  if (!map || !from) throw new GmRefusal('It has no place on the map');
  const cells = footprint(to, sizeOf(w.actor));
  if (cells.some(c => map.cells[c.gy]?.[c.gx] !== 1)) throw new GmRefusal("It can't stand there");
  const taken = takenCells(w.encounter, positionsOf(cid, key), key);
  if (cells.some(c => taken.has(`${c.gx},${c.gy}`))) throw new GmRefusal('Someone is already standing there');
  if (w.movementLeftFt < 5) throw new GmRefusal('It has no movement left this turn');
  // stopAtRangeFt -1: no "close enough" — a gap is never below 0, so the walk ends on the cell itself, not beside it.
  await walkParticipant(cid, w.actor, from, 'approach', to, w.movementLeftFt, -1, w.encounter.findCreature(w.actor.id)?.conditions,
    { onStep: () => { w.movementLeftFt = Math.max(0, w.movementLeftFt - 5); } });
  settle(cid, w);
}

/** One swing of its Attack. The first spends its action and leaves its multiattack's other swings; those cost nothing. */
export async function gmAttack(cid: string, id: unknown, attack: unknown, targetId: unknown): Promise<void> {
  const w = turnFor(cid, id);
  const creature = w.encounter.findCreature(w.actor.id)!;
  const atk = Number.isInteger(attack) ? creature.attacks[attack as number] : undefined;
  if (!atk || creature.hasLost(atk.name)) throw new GmRefusal("It hasn't got that attack");
  const target = targetIn(w, targetId);
  if (gapBetween(ctxOf(cid, w), w.actor, target) > (atk.range ?? MELEE_REACH_FT)) throw new GmRefusal(`${target.name} is out of reach of its ${atk.name}`);
  if (w.swingsLeft > 0) w.swingsLeft--;
  else if (w.actionUsed || !trySpendAction(cid, w.actor.id, 'action')) throw new GmRefusal('Its action is already used this turn');
  else { w.actionUsed = true; w.swingsLeft = creature.multiattack - 1; }
  const positions = positionsOf(cid, w.actor.id);
  await resolveCreatureAttack(cid, w.actor, creature, atk, target, positions, positions[tokenKey(target)]);
  settle(cid, w);
}

/** One of its special actions (an area, a heal, a buff or debuff, a summon). It spends its action; a recharge one is
 * spent until a d6 brings it back at the start of a later turn. */
export async function gmAction(cid: string, id: unknown, actionId: unknown, targetId: unknown): Promise<void> {
  const w = turnFor(cid, id);
  const creature = w.encounter.findCreature(w.actor.id)!;
  const action = creature.actions.find(a => a.id === actionId);
  if (!action) throw new GmRefusal("It hasn't got that action");
  if (creature.spentActions.has(action.id)) throw new GmRefusal(`${action.name} is still recharging`);
  const target = targetIn(w, targetId);
  if (action.kind !== 'summon' && gapBetween(ctxOf(cid, w), w.actor, target) > action.range) throw new GmRefusal(`${target.name} is out of range of its ${action.name}`);
  if (w.actionUsed || !trySpendAction(cid, w.actor.id, 'action')) throw new GmRefusal('Its action is already used this turn');
  w.actionUsed = true;
  w.swingsLeft = 0;
  if ('recharge' in action && action.recharge) creature.spentActions.add(action.id);
  await executeSpecialAction(cid, w.actor, action, target, ctxOf(cid, w).round);
  settle(cid, w);
}

/** Readies one of its set pieces from where it stands (combat/battlefield.ts): free, one at a time, never while it
 * rests from the last; it lands at the start of its next turn. */
export async function gmReadySetPiece(cid: string, id: unknown, name: unknown): Promise<void> {
  const w = turnFor(cid, id);
  const creature = w.encounter.findCreature(w.actor.id)!;
  const action = creature.battlefieldActions.find(a => a.name === name);
  if (!action || creature.hasLost(action.name)) throw new GmRefusal("It hasn't got that set piece");
  if (creature.battlefield.pending) throw new GmRefusal(`${creature.battlefield.pending.name} is already readied`);
  const rest = creature.battlefield.cooldown;
  if (rest > 0) throw new GmRefusal(`Its set pieces rest ${rest} more turn${rest === 1 ? '' : 's'}`);
  if (!(await readyBattlefieldAction(cid, w.actor, creature, action, ctxOf(cid, w)))) throw new GmRefusal(`Nobody is in reach of ${action.name} from where it stands`);
  settle(cid, w);
}

/** Auto: the engine's tactics play the rest of its turn. */
export function gmAuto(cid: string, id: unknown): void {
  handToEngine(cid, turnFor(cid, id).encounter);
}

/** End the creature turn waiting on the GM (whichever fight it's in). */
export function gmEndTurn(cid: string): void {
  const w = waitingTurns(cid)[0];
  if (!w) throw new GmRefusal('No creature turn is waiting on you');
  endGmTurn(cid, w.encounter);
}
