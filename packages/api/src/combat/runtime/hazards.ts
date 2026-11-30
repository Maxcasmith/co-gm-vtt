import { crossesObscuredArea, type Dungeon, withChosenMode } from 'shared';
import { positionsOf, dungeonOf, getStateEngine, dungeonsIn, fightOf } from '../../state.ts';
import { broadcastDungeon } from '../../dungeon/index.ts';
import { saveDungeon } from '../../storage.ts';
import { rollDice } from '../dice.ts';
import { rollSavingThrow, emitCombatRoll } from './rolls.ts';
import { applyDamageToCreature, applyDamageToPlayer } from './damage.ts';
import type { Participant } from '../../domain/encounter.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { applyCondition } from './statusEffects.ts';

/**
 * Ground that makes a creature save (Create Bonfire's burn, Grease's fall): cells of `Dungeon.hazardCells` carrying a `saveEffect`. A creature
 * that moves into one (triggerHazards(…, 'enter')) or ends its turn in one ('end') makes the spell's save against the DC frozen at cast
 * time, taking its damage and/or condition on a failure. Creatures standing there when it is cast are handled by the cast's own save pass.
 */

type Cell = { gx: number; gy: number };
export type SaveEffect = NonNullable<NonNullable<Dungeon['hazardCells']>[number]['saveEffect']> & { casterId: string; spellName: string };

/** Every save effect on this cell, once per cast (a 3x3 hazard is one hazard, not nine). */
function effectsAt(dungeon: Dungeon, cell: Cell): SaveEffect[] {
  const seen = new Map<string, SaveEffect>();
  for (const h of dungeon.hazardCells ?? []) {
    if (h.saveEffect && h.spell && h.gx === cell.gx && h.gy === cell.gy) seen.set(h.saveEffect.id, { ...h.saveEffect, casterId: h.spell.casterId, spellName: h.spell.name });
  }
  return [...seen.values()];
}

/**
 * Rolls the hazard saves `participant` owes for standing in `cell`. 'enter' = it just moved in (once per
 * hazard per turn unless the hazard says otherwise — Participant.hazardsHitThisTurn); 'end' = its turn is over (always owed).
 */
export async function triggerHazards(cid: string, participant: Participant, cell: Cell, when: 'enter' | 'start' | 'end'): Promise<void> {
  const dungeon = dungeonOf(cid, tokenKey(participant));
  if (!dungeon || participant.elevationFt > 0) return; // ground hazards don't reach a flyer aloft (it lands into them: movement.ts)
  for (const hazard of effectsAt(dungeon, cell)) {
    if (when === 'enter' && hazard.endOnly) continue;
    if ((when === 'start') !== (hazard.turnTrigger === 'start') && when !== 'enter') continue; // a turn edge it doesn't watch
    if (hazard.hookSpell && getStateEngine(cid).hasHookFromSource(participant.id, hazard.hookSpell.name)) continue; // already held by it
    if ((when !== 'end' || hazard.oncePerTurnAll) && hazard.oncePerTurn) {
      if (participant.hazardsHitThisTurn.has(hazard.id)) continue;
      participant.hazardsHitThisTurn.add(hazard.id);
    }
    if (participant.isDead()) return;
    await hazardSave(cid, participant, hazard);
  }
}

/** One creature's save against one hazard: its condition and/or damage on a failure (half the damage on a success when it says so). */
export async function hazardSave(cid: string, participant: Participant, hazard: SaveEffect): Promise<void> {
  if (hazard.holdsOne && hazard.hookSpell) { // Conjure Elemental: one held at a time
    const engine = getStateEngine(cid);
    if (fightOf(cid, participant.id)?.turnOrder.some(p => engine.getHooksOwnedBy(p.id, 'recurringDamage').some(h => h.source === hazard.hookSpell!.name))) return;
  }
  if (hazard.sparesCasterSide) { // only the caster's foes (Conjure Animals)
    const fight = fightOf(cid, participant.id);
    const caster = fight?.findParticipant(hazard.casterId);
    if (!fight || !caster || !fight.hostilesOf(caster).some(p => p.id === participant.id)) {
      if (hazard.healsAllies && caster && participant.teamId === caster.teamId && !participant.isDead()) { // Conjure Celestial's Healing Light
        const amount = rollDice(hazard.healsAllies.dice) + hazard.healsAllies.mod;
        const { applyHealingToPlayer, applyHealingToCreature } = await import('@/combat/runtime/damage.ts');
        if (participant.isPlayer) applyHealingToPlayer(cid, participant, participant.id, amount, hazard.spellName, hazard.casterId);
        else applyHealingToCreature(cid, participant.id, amount);
      }
      return;
    }
  }
  const { saved, breakdown } = hazard.autoFail ? { saved: false, breakdown: undefined } // Wall of Fire: no save
    : await rollSavingThrow(cid, participant.id, hazard.ability, hazard.dc, hazard.condition ? [hazard.condition] : []);
  emitCombatRoll(cid, participant.id, { actorName: participant.name, label: `${hazard.ability.toUpperCase()} save vs ${hazard.spellName}`, dc: hazard.dc, success: saved, breakdown });
  if (saved && !hazard.halfOnSave) return;
  if (!saved && hazard.condition) await applyCondition(cid, participant.id, hazard.condition, hazard.casterId);
  if (!saved && hazard.losesActions) { participant.actionsRemaining = 0; participant.bonusActionsRemaining = 0; } // Stinking Cloud
  if (!saved && hazard.breaksConcentration) await (await import('@/combat/runtime/concentration.ts')).breakConcentration(cid, participant.id); // lazy: concentration imports this module
  if (!saved && hazard.hookSpell) await layHazardHooks(cid, participant.id, hazard);
  if (!saved && hazard.pushFt) await pushFromCaster(cid, participant, hazard.casterId, hazard.pushFt);
  if (!hazard.dice) return;
  const engine = getStateEngine(cid);
  const rolled = rollDice(hazard.dice);
  const dmg = await engine.trigger('beforeDamage', {
    sourceId: hazard.casterId, targetId: participant.id, targetName: participant.name,
    amount: saved ? Math.floor(rolled / 2) : rolled, damageType: hazard.damageType, sourceName: hazard.spellName, saved,
  });
  if (dmg.amount > 0) {
    if (hazard.capped) (await import('@/combat/runtime/rollingHazard.ts')).tallyHazardDamage(cid, hazard.id, dmg.amount); // Guardian of Faith's 60
    if (participant.isPlayer) await applyDamageToPlayer(cid, participant, dmg.amount, { sourceId: hazard.casterId, damageType: hazard.damageType });
    else await applyDamageToCreature(cid, participant.id, dmg.amount, { sourceId: hazard.casterId, damageType: hazard.damageType });
    await engine.trigger('afterDamage', dmg);
  }
}

/** A failed save against a `hookSpell` hazard: the spell's own hooks on the creature, as its cast lays them, held by the concentration. */
async function layHazardHooks(cid: string, targetId: string, hazard: SaveEffect): Promise<void> {
  const h = hazard.hookSpell!;
  const [{ findSpell }, { registerSpellHooks }, { linkConcentrationTarget }, { getWorldTimeSecs }] = await Promise.all([
    import('@/routes/spells.ts'), import('@/combat/stateEngine/registerSpellHooks.ts'), import('@/combat/runtime/concentration.ts'), import('@/combat/runtime/environment.ts'),
  ]); // lazy: those reach back into this module's neighbours
  const base = findSpell(h.name);
  const hooks = base && (h.mode ? withChosenMode(base, h.mode) : base).combat?.hooks; // the element picked (Conjure Elemental)
  if (!hooks?.length) return;
  await registerSpellHooks(getStateEngine(cid), hooks, h.name, {
    ownerId: targetId, casterId: hazard.casterId, casterLevel: h.casterLevel, slotLevel: h.slotLevel,
    currentRound: fightOf(cid, targetId)?.currentRound?.number ?? 1, currentWorldTimeSecs: await getWorldTimeSecs(cid), dc: hazard.dc,
  });
  await linkConcentrationTarget(cid, hazard.casterId, h.name, targetId);
}

/** A failed hazard save that shoves (Gust of Wind): `ft` straight away from the caster, stopped by walls, shut doors and creatures. */
async function pushFromCaster(cid: string, participant: Participant, casterId: string, ft: number): Promise<void> {
  const { cellOfId } = await import('@/combat/runtime/proximity.ts');
  const from = cellOfId(cid, casterId);
  if (from) await pushAway(cid, participant, from, ft);
}

/** Pushes `participant` `ft` straight away from `from`, stopped by walls, shut doors and creatures; where it ends, if it moved. */
export async function pushAway(cid: string, participant: Participant, from: { gx: number; gy: number }, ft: number): Promise<{ gx: number; gy: number } | undefined> {
  const [{ resolveForcedMovement, closedDoorCells, SIZE_CELLS }, { takenCells }, { sizeOf }, { toDungeonOf }] = await Promise.all([
    import('shared'), import('@/combat/runtime/movement.ts'), import('@/combat/ai/planEvaluator.ts'), import('@/state.ts'),
  ]); // lazy: movement imports this module
  const key = tokenKey(participant);
  const positions = positionsOf(cid, key);
  const at = positions[key];
  const dungeon = dungeonOf(cid, key);
  if (!at) return undefined;
  const moved = resolveForcedMovement(dungeon?.cells, takenCells(fightOf(cid, participant.id), positions, key), at.gx, at.gy, from.gx, from.gy, ft, 'push', dungeon ? closedDoorCells(dungeon, { forMovement: true }) : undefined, SIZE_CELLS[sizeOf(participant)]);
  positions[key] = moved;
  toDungeonOf(cid, key).emit('token:moved', { tokenId: key, gx: moved.gx, gy: moved.gy });
  return moved;
}

/** Start of `participant`'s turn: a hazard that watches that edge (Web) owes its save. */
export async function triggerHazardsAtTurnStart(cid: string, participant: Participant): Promise<void> {
  const at = positionsOf(cid, tokenKey(participant))[tokenKey(participant)];
  if (at) await triggerHazards(cid, participant, at, 'start');
}

/** End of `participant`'s turn: it is still standing in whatever it stopped on. */
export async function triggerHazardsAtTurnEnd(cid: string, participant: Participant): Promise<void> {
  const at = positionsOf(cid, tokenKey(participant))[tokenKey(participant)];
  if (at) await triggerHazards(cid, participant, at, 'end');
}

/** The spell ended (concentration lost): the ground it laid goes with it — vines, fog, fire. */
export function clearHazardsOf(cid: string, casterId: string, spellName: string): void {
  for (const dungeon of dungeonsIn(cid)) {
    const kept = (dungeon.hazardCells ?? []).filter(h => !(h.spell && h.spell.casterId === casterId && h.spell.name === spellName));
    if (kept.length === (dungeon.hazardCells ?? []).length) continue;
    dungeon.hazardCells = kept;
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }
}

/** Whether a straight line between two cells crosses Heavily Obscured ground (Fog Cloud) or ends in it — every attack roll reads this, a player's or a creature's. */
/** A wall of wind (Wind Wall) lies across the line: an arrow or bolt along it is blown aside. */
export function windWallBlocks(cid: string, viewer: string, x0: number, y0: number, x1: number, y1: number): boolean {
  const wall = dungeonOf(cid, viewer)?.hazardCells?.filter(h => h.deflects) ?? [];
  return crossesObscuredArea(wall, x0, y0, x1, y1);
}

export function isLineObscured(cid: string, viewer: string, x0: number, y0: number, x1: number, y1: number): boolean {
  const obscured = dungeonOf(cid, viewer)?.hazardCells?.filter(h => h.obscures) ?? [];
  return crossesObscuredArea(obscured, x0, y0, x1, y1);
}
