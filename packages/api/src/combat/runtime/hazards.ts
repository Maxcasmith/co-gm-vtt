import { crossesObscuredArea, type Dungeon } from 'shared';
import { positionsOf, dungeonOf, getStateEngine, dungeonsIn } from '../../state.ts';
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
type SaveEffect = NonNullable<NonNullable<Dungeon['hazardCells']>[number]['saveEffect']> & { casterId: string; spellName: string };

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
export async function triggerHazards(cid: string, participant: Participant, cell: Cell, when: 'enter' | 'end'): Promise<void> {
  const dungeon = dungeonOf(cid, tokenKey(participant));
  if (!dungeon || participant.elevationFt > 0) return; // ground hazards don't reach a flyer aloft (it lands into them: movement.ts)
  for (const hazard of effectsAt(dungeon, cell)) {
    if (when === 'enter' && hazard.oncePerTurn) {
      if (participant.hazardsHitThisTurn.has(hazard.id)) continue;
      participant.hazardsHitThisTurn.add(hazard.id);
    }
    if (participant.isDead()) return;
    const { saved, breakdown } = await rollSavingThrow(cid, participant.id, hazard.ability, hazard.dc, hazard.condition ? [hazard.condition] : []);
    emitCombatRoll(cid, participant.id, { actorName: participant.name, label: `${hazard.ability.toUpperCase()} save vs ${hazard.spellName}`, dc: hazard.dc, success: saved, breakdown });
    if (saved) continue;
    if (hazard.condition) await applyCondition(cid, participant.id, hazard.condition, hazard.casterId);
    if (!hazard.dice) continue;
    const engine = getStateEngine(cid);
    const dmg = await engine.trigger('beforeDamage', {
      sourceId: hazard.casterId, targetId: participant.id, targetName: participant.name,
      amount: rollDice(hazard.dice), damageType: hazard.damageType, sourceName: hazard.spellName,
    });
    if (dmg.amount > 0) {
      if (participant.isPlayer) await applyDamageToPlayer(cid, participant, dmg.amount, { sourceId: hazard.casterId, damageType: hazard.damageType });
      else await applyDamageToCreature(cid, participant.id, dmg.amount, { sourceId: hazard.casterId, damageType: hazard.damageType });
      await engine.trigger('afterDamage', dmg);
    }
  }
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
export function isLineObscured(cid: string, viewer: string, x0: number, y0: number, x1: number, y1: number): boolean {
  const obscured = dungeonOf(cid, viewer)?.hazardCells?.filter(h => h.obscures) ?? [];
  return crossesObscuredArea(obscured, x0, y0, x1, y1);
}
