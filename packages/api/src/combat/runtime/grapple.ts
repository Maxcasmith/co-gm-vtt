import type { ActiveCondition, Character, UnarmedMode } from 'shared';
import {
  characterSize, closedDoorCells, grapplerOf, hasFeat, hasFreeHand, resolveForcedMovement, statMod, unarmedSaveAbility, unarmedSaveDc, withinGrappleSize,
} from 'shared';
import type { Encounter, Participant } from '../../domain/encounter.ts';
import { io, campaignRoom, fightOf, positionsOf, dungeonOf, toDungeonOf, playerSocketIds } from '../../state.ts';
import { postChat } from '../../partyGroups.ts';
import { rollSavingThrow, rollSkillCheck, emitCombatRoll } from './rolls.ts';
import { applyCondition, clearCondition, conditionsHolder } from './statusEffects.ts';
import { trySpendAction } from '../../socketHandlers/combat.ts';

// 2024 PHB Unarmed Strike: instead of damage, Grapple (target makes a Str/Dex save or is Grappled)
// or Shove (save or pushed 5 feet / knocked Prone), DC 8 + Str mod + PB. Players grapple
// creatures; creatures don't start grapples yet (see the Laterbase). Grappler-feat bonuses read
// shared/types/grapple.ts.

const REACH_FT = 5;
/** Conditions that make a grappler drop what they're holding (2024: the Incapacitated family). */
const LOSES_GRIP = ['Incapacitated', 'Paralyzed', 'Petrified', 'Stunned', 'Unconscious'];

function blocked(attackerId: string, reason: string): false {
  const sid = playerSocketIds.get(attackerId);
  if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
  return false;
}

function distanceFt(a: { gx: number; gy: number }, b: { gx: number; gy: number }): number {
  return Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) * 5;
}

/** Players' tokens are keyed by name, everyone else by id (see tokenKey). */
function tokenOf(p: Participant): string {
  return p.isPlayer ? p.name : p.id;
}

/**
 * The save half of Grapple/Shove, shared by the action and Punch and Grab. Returns whether the
 * target failed (the effect lands). Size/reach/free-hand gates are the caller's.
 */
async function contestUnarmed(cid: string, char: Character, target: Participant, mode: Exclude<UnarmedMode, 'damage'>): Promise<boolean> {
  const creature = target.creature;
  if (!creature) return false;
  const dc = unarmedSaveDc(char);
  const ability = unarmedSaveAbility(creature.stats);
  const label = mode === 'grapple' ? 'Grapple' : 'Shove';
  const { saved, breakdown } = await rollSavingThrow(cid, target.id, ability, dc, mode === 'grapple' ? ['Grappled'] : mode === 'shoveProne' ? ['Prone'] : []);
  emitCombatRoll(cid, target.id, { actorName: target.name, label: `${ability.toUpperCase()} save vs ${char.name}'s ${label}`, dc, success: saved, breakdown });
  if (saved) {
    void postChat(cid, { text: `${target.name} resists ${char.name}'s ${label}.`, senderName: 'System', timestamp: Date.now() }, [char.id]);
    return false;
  }

  if (mode === 'grapple') await grapple(cid, target.id, char.id, dc);
  else if (mode === 'shoveProne') await applyCondition(cid, target.id, 'Prone');
  else {
    const positions = positionsOf(cid, target.id);
    const from = positions[char.name];
    const at = positions[target.id];
    const dungeon = dungeonOf(cid, target.id);
    if (from && at) {
      const occupied = new Set(Object.entries(positions).filter(([id]) => id !== target.id).map(([, p]) => `${p.gx},${p.gy}`));
      const moved = resolveForcedMovement(dungeon?.cells, occupied, at.gx, at.gy, from.gx, from.gy, 5, 'push', dungeon ? closedDoorCells(dungeon, { forMovement: true }) : undefined);
      positions[target.id] = moved;
      toDungeonOf(cid, target.id).emit('token:moved', { tokenId: target.id, gx: moved.gx, gy: moved.gy });
    }
    void postChat(cid, { text: `${char.name} shoves ${target.name} back.`, senderName: 'System', timestamp: Date.now() }, [char.id]);
  }
  return true;
}

/** Marks `targetId` Grappled by `grapplerId`, with the DC to escape. */
async function grapple(cid: string, targetId: string, grapplerId: string, dc: number): Promise<void> {
  await applyCondition(cid, targetId, 'Grappled');
  const holder = await conditionsHolder(cid, targetId);
  if (!holder) return;
  const conditions: ActiveCondition[] = (holder.conditions ?? []).map(c => (c.name === 'Grappled' ? { ...c, grappledBy: grapplerId, escapeDc: dc } : c));
  holder.write(conditions);
  io.to(campaignRoom(cid)).emit('character:condition:update', { targetId, conditions });
}

/** Gates shared by the Grapple/Shove action and Punch and Grab: target in reach, no more than one size larger, a free hand to grapple with. Returns the refusal, or null. */
function unarmedBlocker(cid: string, char: Character, target: Participant, mode: Exclude<UnarmedMode, 'damage'>): string | null {
  const creature = target.creature;
  if (!creature || target.isDead()) return 'No valid target';
  const positions = positionsOf(cid, target.id);
  const a = positions[char.name];
  const b = positions[target.id];
  if (!a || !b || distanceFt(a, b) > REACH_FT) return `${target.name} is out of reach`;
  if (!withinGrappleSize(characterSize(char), creature.size ?? 'Medium')) return `${target.name} is too large to ${mode === 'grapple' ? 'grapple' : 'shove'}`;
  if (mode === 'grapple' && !hasFreeHand(char)) return 'You need a free hand to grapple';
  if (mode === 'grapple' && grapplerOf(creature.conditions) === char.id) return `You're already grappling ${target.name}`;
  return null;
}

/** Unarmed Strike's Grapple or Shove option, taken as the Attack action. Returns whether the action was spent. */
export async function resolveUnarmedSpecial(cid: string, char: Character, targetId: string, mode: Exclude<UnarmedMode, 'damage'>): Promise<boolean> {
  const target = fightOf(cid, char.id)?.findParticipant(targetId);
  if (!target) return false;
  const refusal = unarmedBlocker(cid, char, target, mode);
  if (refusal) return blocked(char.id, refusal);
  if (!trySpendAction(cid, char.id, 'action')) return false;
  await contestUnarmed(cid, char, target, mode);
  return true;
}

/**
 * Grappler's Punch and Grab: an Unarmed Strike hit made with the Attack action can also Grapple,
 * once per turn. Called after the damage lands; silently skips when a gate fails (no free hand,
 * too big, already held) — the damage half still happened.
 */
export async function tryPunchAndGrab(cid: string, char: Character, attacker: Participant | undefined, targetId: string): Promise<void> {
  if (!attacker || attacker.punchAndGrabUsed || !hasFeat(char, 'Grappler')) return;
  const target = fightOf(cid, char.id)?.findParticipant(targetId);
  if (!target || unarmedBlocker(cid, char, target, 'grapple')) return;
  attacker.punchAndGrabUsed = true;
  await contestUnarmed(cid, char, target, 'grapple');
}

/** The grappler lets go (free — no action) or the grapple otherwise ends. */
export async function releaseGrapple(cid: string, targetId: string): Promise<void> {
  await clearCondition(cid, targetId, 'Grappled');
}

/**
 * Ends every grapple in the fight whose grappler can no longer hold on: gone, down, dead, in an
 * Incapacitated-family condition, or moved out of reach (a shove/teleport/forced move). Run at
 * each turn start and after any token moves.
 */
export async function endBrokenGrapples(cid: string, encounter: Encounter): Promise<void> {
  for (const held of encounter.turnOrder) {
    const grapplerId = grapplerOf(held.creature?.conditions);
    if (!grapplerId) continue;
    const grappler = encounter.findParticipant(grapplerId);
    const holder = grappler ? await conditionsHolder(cid, grapplerId) : undefined;
    const positions = positionsOf(cid, held.id);
    const a = grappler ? positions[tokenOf(grappler)] : undefined;
    const b = positions[held.id];
    const lost = !grappler || grappler.isDown()
      || holder?.conditions?.some(c => LOSES_GRIP.includes(c.name))
      || !a || !b || distanceFt(a, b) > REACH_FT;
    if (lost) await releaseGrapple(cid, held.id);
  }
}

/**
 * Drags every creature `grappler` holds along with it after it moves from `from` to `to`: each
 * keeps its offset if that cell is free floor, else takes the cell the grappler just left.
 */
export function dragGrappled(cid: string, encounter: Encounter, grappler: Participant, from: { gx: number; gy: number }, to: { gx: number; gy: number }): void {
  const positions = positionsOf(cid, tokenOf(grappler));
  const cells = dungeonOf(cid, tokenOf(grappler))?.cells;
  const dx = to.gx - from.gx;
  const dy = to.gy - from.gy;
  for (const held of encounter.turnOrder) {
    if (grapplerOf(held.creature?.conditions) !== grappler.id) continue;
    const at = positions[held.id];
    if (!at) continue;
    const taken = (gx: number, gy: number) => Object.entries(positions).some(([k, p]) => k !== held.id && p.gx === gx && p.gy === gy);
    const floor = (gx: number, gy: number) => !cells || cells[gy]?.[gx] === 1;
    const shifted = { gx: at.gx + dx, gy: at.gy + dy };
    const next = floor(shifted.gx, shifted.gy) && !taken(shifted.gx, shifted.gy) ? shifted : from;
    positions[held.id] = next;
    toDungeonOf(cid, held.id).emit('token:moved', { tokenId: held.id, gx: next.gx, gy: next.gy });
  }
}

/**
 * A grappled creature's escape attempt (its action): Athletics or Acrobatics, whichever it's
 * better at, against the grapple's DC. Returns whether it broke free.
 */
export async function tryEscapeGrapple(cid: string, actor: Participant): Promise<boolean> {
  const condition = actor.creature?.conditions?.find(c => c.name === 'Grappled');
  if (!actor.creature || !condition?.escapeDc) return false;
  const skill = statMod(actor.creature.stats.dex) > statMod(actor.creature.stats.str) ? 'Acrobatics' : 'Athletics';
  const { succeeded, breakdown } = await rollSkillCheck(cid, actor.id, skill, condition.escapeDc);
  emitCombatRoll(cid, actor.id, { actorName: actor.name, label: `${skill} to escape the grapple`, dc: condition.escapeDc, success: succeeded, breakdown });
  if (succeeded) await releaseGrapple(cid, actor.id);
  return succeeded;
}
