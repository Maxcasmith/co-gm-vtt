import type { BattlefieldAction, Spell, VfxShape } from 'shared';
import { closedDoorCells, footprint, hasLineOfSight, inArea, vfxElementOf } from 'shared';
import type { Creature } from '../domain/creature.ts';
import type { Participant } from '../domain/encounter.ts';
import type { TacticalContext } from './ai/types.ts';
import { dungeonOf, fightOf, getStateEngine, toFightOf } from '../state.ts';
import { getConfig, saveDungeon } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { logError } from '../logger.ts';
import { broadcastDungeon } from '../dungeon/index.ts';
import { postChat } from '../partyGroups.ts';
import { rollDice } from './dice.ts';
import { bestAreaPlacement } from './tactics/areaCast.ts';
import { posOf, sizeOf, tokenKey } from './ai/planEvaluator.ts';
import { delay } from './runtime/shared.ts';
import { dealDamage } from './ai/executor.ts';
import { clearHazardsOf } from './runtime/hazards.ts';
import { rollSavingThrow, emitCombatRoll } from './runtime/rolls.ts';
import { applyCondition } from './runtime/statusEffects.ts';
import { walkParticipant } from './runtime/movement.ts';
import { restrictionsOf } from './conditions/restrictions.ts';
import { RoundExpiryHook } from './stateEngine/hooks/ExpiryHook.ts';
import { RecurringDamageHook } from './stateEngine/hooks/RecurringDamageHook.ts';

/** How long the landing plays (its VFX) before the boss's turn goes on. */
const LANDING_PAUSE_MS = 1600;

/**
 * Battlefield actions — a boss's telegraphed set pieces. At the end of its turn, with nothing pending and its cooldown
 * run down, it readies the next one: it may first move into position without provoking Opportunity Attacks, the area
 * is fixed to the cells that catch the most of the party, they're painted on the map, and the DM reads the telegraph.
 * At the start of its next turn it lands on whoever is still standing there — then the cooldown starts, and every action
 * is used once before any repeats. Stopping it: the boss can't act when it would land (Stunned, Incapacitated...), the
 * part holding it breaks, or an improvised attack meant to interrupt it lands (cancelBattlefieldAction).
 */

/** What the readied area's cells are tagged with on the map, so they go with the boss, the action or the fight. */
export const BATTLEFIELD_CELLS = 'Battlefield action';
const WARNING_COLOR = '#c62828';
/** How far a point-centred (sphere) action can be put down. */
const SPHERE_RANGE_FT = 90;

export interface BattlefieldState {
  pending?: { name: string; cells: { gx: number; gy: number }[]; aim: Aim };
  cooldown: number;
  /** Used since the cycle last restarted — every action goes once before any repeats. */
  cycled: Set<string>;
  /** How many times each action has been told this fight — which of its tellings comes next. */
  told?: Map<string, number>;
}

/**
 * Turns to wait after it lands: harder-hitting and harder-to-escape actions wait longer (0 = readied again at the end of
 * the very turn it lands). ponytail: a flat formula off average damage, area size and whether a save halves it — tune
 * the divisors once real fights show how often bosses fire.
 */
export function battlefieldCooldown(a: BattlefieldAction): number {
  const avg = averageDice(a.damage);
  return Math.max(0, Math.min(10, Math.floor(avg / 7) + Math.floor(a.sizeFt / 30) + (a.halfOnSave ? 0 : 1) - 1));
}

function averageDice(formula: string): number {
  return [...formula.replace(/\s/g, '').matchAll(/([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/g)].reduce((sum, m) => {
    if (m[3]) return sum + (m[1] === '-' ? -1 : 1) * Number(m[2] || 1) * (Number(m[3]) + 1) / 2;
    return sum + (m[4] === '-' ? -1 : 1) * Number(m[5]);
  }, 0);
}

/** The action as the area-placement search sees a spell: cones, lines and emanations from the boss, spheres anywhere near. */
function asAreaSpell(a: BattlefieldAction): Spell {
  const fromSelf = a.shape !== 'sphere';
  return { name: a.name, range: fromSelf ? 'Self' : `${SPHERE_RANGE_FT} feet`, combat: { area: { shape: a.shape, size: a.sizeFt, origin: fromSelf ? 'self' : 'point' } } } as unknown as Spell;
}

/** Hostiles caught count for it, its own side against. */
const worth = (actor: Participant) => (p: Participant) => p.id === actor.id ? 0 : p.teamId === actor.teamId ? -1 : 1;

/** Where the area was put down — what its landing visual is drawn from. */
interface Aim { originGx: number; originGy: number; aimGx: number; aimGy: number }

/** The fixed cells the action covers from where the boss stands now, aimed to catch the most of the other side. */
function aimCells(cid: string, actor: Participant, a: BattlefieldAction, ctx: TacticalContext): { cells: { gx: number; gy: number }[]; aim: Aim } | undefined {
  const spell = asAreaSpell(a);
  const placed = bestAreaPlacement(spell, ctx, worth(actor));
  const dungeon = dungeonOf(cid, actor.id);
  if (!placed || !dungeon) return undefined;
  const area = spell.combat!.area!;
  const isSelf = area.origin === 'self';
  const ox = Math.floor(placed.originGx), oy = Math.floor(placed.originGy);
  const doors = closedDoorCells(dungeon, { forMovement: false });
  const reach = Math.ceil(a.sizeFt / 5) + 1;
  const cells: { gx: number; gy: number }[] = [];
  for (let gy = oy - reach; gy <= oy + reach; gy++) for (let gx = ox - reach; gx <= ox + reach; gx++) {
    if (dungeon.cells[gy]?.[gx] !== 1) continue;
    if (!inArea(area, placed.originGx, placed.originGy, placed.aimGx, placed.aimGy, gx + 0.5, gy + 0.5, isSelf)) continue;
    if (hasLineOfSight(dungeon.cells, ox, oy, gx, gy, doors)) cells.push({ gx, gy });
  }
  return cells.length ? { cells, aim: { originGx: placed.originGx, originGy: placed.originGy, aimGx: placed.aimGx, aimGy: placed.aimGy } } : undefined;
}

const VFX_SHAPE: Record<BattlefieldAction['shape'], VfxShape> = { cone: 'cone', line: 'line', sphere: 'explosion', emanation: 'explosion' };

/** The landing, drawn with the spell visuals (Cinematic VFX): its shape, in its damage type's element — force for blades and claws. */
function emitLanding(cid: string, actor: Participant, a: BattlefieldAction, aim: Aim, caught: Participant[]): void {
  toFightOf(cid, actor.id).emit('combat:spell:vfx', {
    casterId: actor.id, casterName: actor.name, shape: VFX_SHAPE[a.shape], element: vfxElementOf(a.damageType) ?? 'force',
    targetIds: caught.map(p => p.id), fromSelf: a.shape !== 'sphere', areaFt: a.sizeFt, ...aim,
  });
}

/** Hostiles the action would catch with the boss standing at `at` — what a repositioning move is chosen by. */
function caughtFrom(cid: string, actor: Participant, a: BattlefieldAction, ctx: TacticalContext, at: { gx: number; gy: number }): number {
  const key = tokenKey(actor);
  const was = ctx.positions[key];
  ctx.positions[key] = at;
  const placed = bestAreaPlacement(asAreaSpell(a), ctx, worth(actor));
  if (was) ctx.positions[key] = was; else delete ctx.positions[key];
  return placed ? placed.hostiles - placed.friends : 0;
}

/** Moves the boss (no Opportunity Attacks) to the spot within `moveFt` its action catches the most from. */
async function moveIntoPosition(cid: string, actor: Participant, creature: Creature, a: BattlefieldAction, ctx: TacticalContext): Promise<void> {
  const from = posOf(ctx, actor);
  const dungeon = dungeonOf(cid, actor.id);
  if (!a.moveFt || !from || !dungeon) return;
  const occupied = new Set(Object.values(ctx.positions).map(p => `${p.gx},${p.gy}`));
  const steps = Math.floor(a.moveFt / 5);
  let best = { at: from, caught: caughtFrom(cid, actor, a, ctx, from) };
  for (let dy = -steps; dy <= steps; dy++) for (let dx = -steps; dx <= steps; dx++) {
    const at = { gx: from.gx + dx, gy: from.gy + dy };
    if ((dx || dy) && dungeon.cells[at.gy]?.[at.gx] === 1 && !occupied.has(`${at.gx},${at.gy}`)) {
      const caught = caughtFrom(cid, actor, a, ctx, at);
      if (caught > best.caught) best = { at, caught };
    }
  }
  if (best.at === from) return;
  const disengaging = actor.disengaging;
  actor.disengaging = true;
  const to = await walkParticipant(cid, actor, from, 'approach', best.at, a.moveFt, 0, creature.conditions);
  actor.disengaging = disengaging;
  ctx.positions[tokenKey(actor)] = to;
}

function paint(cid: string, creature: Creature, cells: { gx: number; gy: number }[]): void {
  const dungeon = dungeonOf(cid, creature.id);
  if (!dungeon) return;
  dungeon.hazardCells = [...dungeon.hazardCells ?? [], ...cells.map(c => ({ ...c, style: 'smudge' as const, color: WARNING_COLOR, spell: { casterId: creature.id, name: BATTLEFIELD_CELLS } }))];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** The next action in the cycle it still can use (a broken part may hold one). */
function nextAction(creature: Creature): BattlefieldAction | undefined {
  const usable = creature.battlefieldActions.filter(a => !creature.hasLost(a.name));
  let fresh = usable.filter(a => !creature.battlefield.cycled.has(a.name));
  if (!fresh.length) { creature.battlefield.cycled.clear(); fresh = usable; }
  return fresh[Math.floor(Math.random() * fresh.length)];
}

/**
 * What the party is told as it's readied: its next prewritten telling, in turn — the same tell, never the same words
 * twice running, and no model call mid-fight. A boss written before it had tellings gets the stored one reworded.
 */
async function tellingOf(creature: Creature, a: BattlefieldAction): Promise<string> {
  const tellings = [a.telegraph, ...(a.telegraphs ?? [])].filter((t, i, all) => all.indexOf(t) === i);
  if (tellings.length < 2) return reword(creature.name, a);
  const told = creature.battlefield.told ??= new Map();
  const n = told.get(a.name) ?? 0;
  told.set(a.name, n + 1);
  return tellings[n % tellings.length]!;
}

/** The telegraph in fresh words each time it's readied — the same tell, never the same sentence twice. Falls back to the stored one. */
async function reword(boss: string, a: BattlefieldAction): Promise<string> {
  try {
    const config = await getConfig();
    if (!hasFeatureProvider(config, 'combatNarration')) return a.telegraph;
    const text = (await getFeatureProvider(config, 'combatNarration').complete(`Rewrite this moment from a D&D boss fight in fresh words: ${boss} is readying ${a.name}, and the party sees it coming. Keep exactly what they can see and where it's aimed, so they know what is about to happen — but never reuse its sentences. Present tense, one or two sentences, no game mechanics. Return only the new text.\n\n${a.telegraph}`)).trim();
    return text || a.telegraph;
  } catch (err) {
    logError('combat/battlefield:reword', err);
    return a.telegraph;
  }
}

/** End of the boss's turn: count the cooldown down, or ready the next action. */
export async function endBossTurn(cid: string, actor: Participant, creature: Creature, ctx: TacticalContext): Promise<void> {
  const state = creature.battlefield;
  if (!creature.battlefieldActions.length || state.pending) return;
  if (state.cooldown > 0) { state.cooldown--; return; }
  const action = nextAction(creature);
  if (!action) return;
  await moveIntoPosition(cid, actor, creature, action, ctx);
  const aimed = aimCells(cid, actor, action, ctx);
  if (!aimed) return; // nobody to catch from here — it tries again next turn
  state.pending = { name: action.name, cells: aimed.cells, aim: aimed.aim };
  paint(cid, creature, aimed.cells);
  console.log(`[battlefield] ${creature.name} readies ${action.name} over ${aimed.cells.length} cells`);
  await postChat(cid, { text: await tellingOf(creature, action), senderName: 'Virtual DM', timestamp: Date.now() }, [actor.id]);
}

function settle(cid: string, creature: Creature, action: BattlefieldAction | undefined): void {
  const state = creature.battlefield;
  delete state.pending;
  clearHazardsOf(cid, creature.id, BATTLEFIELD_CELLS);
  if (!action) return;
  state.cycled.add(action.name);
  state.cooldown = battlefieldCooldown(action);
}

/** Stops the readied action before it lands; its cooldown starts as if it had. False when nothing was pending. */
export async function cancelBattlefieldAction(cid: string, creature: Creature, why: string): Promise<boolean> {
  const pending = creature.battlefield.pending;
  if (!pending) return false;
  settle(cid, creature, creature.battlefieldActions.find(a => a.name === pending.name));
  console.log(`[battlefield] ${creature.name}'s ${pending.name} is stopped: ${why}`);
  await postChat(cid, { text: `${creature.name}'s ${pending.name} is stopped — ${why}.`, senderName: 'Combat', timestamp: Date.now(), rulesNote: true }, [creature.id]);
  return true;
}

/** Boss gone (dead, fled, the fight over): whatever it had readied goes with it. */
export function clearBattlefield(cid: string, creatureId: string): void {
  clearHazardsOf(cid, creatureId, BATTLEFIELD_CELLS);
}

/** Start of the boss's turn: the readied action lands — or fizzles, if the boss can't act. */
export async function startBossTurn(cid: string, actor: Participant, creature: Creature): Promise<void> {
  const pending = creature.battlefield.pending;
  if (!pending) return;
  if (restrictionsOf(creature.conditions).noActions) { await cancelBattlefieldAction(cid, creature, `${creature.name} can't act`); return; }
  const action = creature.battlefieldActions.find(a => a.name === pending.name);
  settle(cid, creature, action);
  const encounter = fightOf(cid, actor.id);
  if (!action || !encounter) return;
  const positions = dungeonOf(cid, actor.id)?.positions ?? {};
  const covered = new Set(pending.cells.map(c => `${c.gx},${c.gy}`));
  const caught = encounter.turnOrder.filter(p => {
    const at = positions[tokenKey(p)];
    return p.id !== actor.id && !p.isDown() && !!at && footprint(at, sizeOf(p)).some(c => covered.has(`${c.gx},${c.gy}`));
  });
  console.log(`[battlefield] ${creature.name}'s ${action.name} lands on ${caught.map(p => p.name).join(', ') || 'nobody'}`);
  emitLanding(cid, actor, action, pending.aim, caught);
  await postChat(cid, { text: `${creature.name} unleashes ${action.name}!${caught.length ? '' : ' It catches no one.'}`, senderName: 'Combat', timestamp: Date.now() }, [actor.id]);
  const round = encounter.currentRound?.number ?? 1;
  for (const p of caught) {
    const { saved, breakdown } = await rollSavingThrow(cid, p.id, action.save, action.dc);
    emitCombatRoll(cid, p.id, { actorName: p.name, label: `${action.save.toUpperCase()} save vs ${action.name}`, dc: action.dc, success: saved, breakdown });
    const rolled = rollDice(action.damage);
    const damage = saved ? (action.halfOnSave ? Math.floor(rolled / 2) : 0) : rolled;
    if (damage > 0) await dealDamage(cid, actor.id, action.name, p, damage, action.damageType);
    if (!saved && action.condition && !p.isDown()) {
      await applyCondition(cid, p.id, action.condition);
      // Prone lasts until they stand; anything else wears off at the next round. The boss is its source, as a spell's
      // caster is — what Frightened's Disadvantage and "can't move closer" are measured from (runtime/fear.ts).
      if (action.condition !== 'Prone') {
        const engine = getStateEngine(cid);
        const source = new RecurringDamageHook({ ownerId: p.id, source: action.name, kind: 'recurringDamage', casterId: actor.id, casterLevel: 1, slotLevel: 1, conditionName: action.condition });
        engine.register(source);
        engine.register(new RoundExpiryHook({ ownerId: p.id, source: action.name, targetHookIds: [source.id], expiresOnRound: round + 1, clearCondition: { ownerId: p.id, name: action.condition } }));
      }
    }
  }
  // Let it land before the turn goes on: its attacks straight after read as the set piece hitting someone who got out.
  await delay(LANDING_PAUSE_MS);
}
