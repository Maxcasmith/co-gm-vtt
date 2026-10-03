import type { Spell, DungeonEntity, Dungeon } from 'shared';
import { closedDoorCells, spellRangeFeet, straightLine } from 'shared';
import type { Encounter } from '../../domain/encounter.ts';
import { fightDungeon, positionsOf } from '../../state.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { damageObject, findObject, moveObject } from './objects.ts';

/**
 * A thrown object (Catapult): "choose one object … that isn't being worn or carried … flies in a straight line up to 90 feet in a
 * direction you choose … stopping early if it impacts against a solid surface. If the object would strike a creature, that creature
 * must make a saving throw. On a failed save, the object strikes the target and stops moving. When the object strikes something,
 * the object and what it strikes each take [the damage]." The cast picks the prop, then a creature to aim at; the creatures in the
 * line are the spell's targets, in flight order, and the cast handler's save loop stops at the first that fails.
 *
 * Props record no weight, so a lone 1x1 prop stands for "1 to 5 pounds" (a crate or a statue does not qualify).
 */
export interface LaunchPlan {
  entity: DungeonEntity;
  dungeon: Dungeon;
  /** Creatures the object would reach, in order. */
  creatureIds: string[];
  /** The cell before each of those creatures (and before the wall, or the end of the flight), so a landing can sit next to whoever stopped it. */
  cellBefore: Record<string, { gx: number; gy: number }>;
  /** Where it comes to rest with nothing struck: the last open cell on the line. */
  restsAt: { gx: number; gy: number };
  /** The line ran into a wall, shut door or edge of the map before the flight ran out. */
  hitSolid: boolean;
}

/** Why this cast can't happen (refused before anything is spent), or undefined if it can. */
export function launchBlocker(cid: string, encounter: Encounter, casterName: string, targetIds: string[], spell: Spell, casterLevel: number): string | undefined {
  const found = findObject(cid, targetIds[0] ?? '');
  if (!found) return `${spell.name}: choose an object lying loose on the map first`;
  const { entity } = found;
  if ((entity.width ?? 1) * (entity.height ?? 1) > 1) return `The ${entity.name} is too big and heavy for ${spell.name} (1 to 5 pounds)`;
  const aim = encounter.findParticipant(targetIds[1] ?? '');
  if (!aim) return `${spell.name}: then choose the creature to throw it at`;
  const from = positionsOf(cid, casterName)[casterName];
  if (from && Math.max(Math.abs(entity.x - from.gx), Math.abs(entity.y - from.gy)) * 5 > spellRangeFeet(spell, casterLevel)) return `The ${entity.name} is out of range`;
  return undefined;
}

export function planLaunch(cid: string, encounter: Encounter, targetIds: string[], rangeFt: number): LaunchPlan | undefined {
  const found = findObject(cid, targetIds[0] ?? '');
  const aim = encounter.findParticipant(targetIds[1] ?? '');
  const dungeon = fightDungeon(cid, encounter);
  if (!found || !aim || !dungeon?.cells) return undefined;
  const { entity } = found;
  const positions = positionsOf(cid, aim.id);
  const aimAt = positions[tokenKey(aim)];
  if (!aimAt) return undefined;

  const standing = new Map<string, string>(); // "gx,gy" → participant id
  for (const p of encounter.turnOrder) {
    const at = positions[tokenKey(p)];
    if (at && !p.isDead()) standing.set(`${at.gx},${at.gy}`, p.id);
  }
  const shut = closedDoorCells(dungeon, { forMovement: true });
  const plan: LaunchPlan = { entity, dungeon, creatureIds: [], cellBefore: {}, restsAt: { gx: entity.x, gy: entity.y }, hitSolid: false };
  let last = { gx: entity.x, gy: entity.y };
  for (const cell of straightLine(entity.x, entity.y, aimAt.gx, aimAt.gy, Math.floor(rangeFt / 5))) {
    if (dungeon.cells[cell.gy]?.[cell.gx] !== 1 || shut?.has(`${cell.gx},${cell.gy}`)) { plan.hitSolid = true; break; }
    const id = standing.get(`${cell.gx},${cell.gy}`);
    if (id) { plan.creatureIds.push(id); plan.cellBefore[id] = last; }
    last = cell;
  }
  plan.restsAt = last;
  return plan;
}

/** The flight is over: the object comes to rest (beside whoever stopped it), and takes `damage` if it struck anything. */
export async function landObject(cid: string, plan: LaunchPlan, struckId: string | undefined, damage: number | undefined): Promise<void> {
  const to = struckId ? plan.cellBefore[struckId]! : plan.restsAt;
  await moveObject(cid, plan.dungeon, plan.entity, to.gx, to.gy);
  if (damage) await damageObject(cid, plan.dungeon, plan.entity, damage);
}
