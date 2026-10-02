import type { Dungeon } from 'shared';
import { positionsOf, dungeonOf, getStateEngine, dungeonsIn } from '../../state.ts';
import { broadcastDungeon } from '../../dungeon/index.ts';
import { saveDungeon } from '../../storage.ts';
import { rollDice } from '../dice.ts';
import { rollSavingThrow, emitCombatRoll } from './rolls.ts';
import { applyDamageToCreature, applyDamageToPlayer } from './damage.ts';
import type { Participant } from '../../domain/encounter.ts';
import { tokenKey } from '../ai/planEvaluator.ts';

/**
 * Damaging ground (Create Bonfire): cells of `Dungeon.hazardCells` carrying a `damaging` spec. A creature
 * that moves into one for the first time on a turn (triggerHazards(…, 'enter')) or ends its turn in one
 * ('end') makes the spell's saving throw against the DC frozen at cast time, taking its damage on a
 * failure. Creatures standing there when it is cast are handled by the cast's own save pass.
 */

type Cell = { gx: number; gy: number };

/** Every damaging spec on this cell, once per cast (a 3x3 hazard is one hazard, not nine). */
function damagingAt(dungeon: Dungeon, cell: Cell) {
  const seen = new Map<string, NonNullable<NonNullable<Dungeon['hazardCells']>[number]['damaging']>>();
  for (const h of dungeon.hazardCells ?? []) {
    if (h.damaging && h.gx === cell.gx && h.gy === cell.gy) seen.set(h.damaging.id, h.damaging);
  }
  return [...seen.values()];
}

/**
 * Rolls the hazard saves `participant` owes for standing in `cell`. 'enter' = it just moved in (once per
 * hazard per turn — Participant.hazardsHitThisTurn); 'end' = its turn is over (always owed).
 */
export async function triggerHazards(cid: string, participant: Participant, cell: Cell, when: 'enter' | 'end'): Promise<void> {
  const dungeon = dungeonOf(cid, tokenKey(participant));
  if (!dungeon) return;
  for (const hazard of damagingAt(dungeon, cell)) {
    if (when === 'enter') {
      if (participant.hazardsHitThisTurn.has(hazard.id)) continue;
      participant.hazardsHitThisTurn.add(hazard.id);
    }
    if (participant.isDead()) return;
    const { saved, breakdown } = await rollSavingThrow(cid, participant.id, hazard.ability, hazard.dc);
    emitCombatRoll(cid, participant.id, { actorName: participant.name, label: `${hazard.ability.toUpperCase()} save vs ${hazard.spellName}`, dc: hazard.dc, success: saved, breakdown });
    if (saved) continue;
    const engine = getStateEngine(cid);
    const dmg = await engine.trigger('beforeDamage', {
      sourceId: hazard.casterId, targetId: participant.id, targetName: participant.name,
      amount: rollDice(hazard.dice), damageType: hazard.damageType, sourceName: hazard.spellName,
    });
    if (dmg.amount > 0) {
      if (participant.isPlayer) await applyDamageToPlayer(cid, participant, dmg.amount, { sourceId: hazard.casterId });
      else await applyDamageToCreature(cid, participant.id, dmg.amount, { sourceId: hazard.casterId });
      await engine.trigger('afterDamage', dmg);
    }
  }
}

/** End of `participant`'s turn: it is still standing in whatever it stopped on. */
export async function triggerHazardsAtTurnEnd(cid: string, participant: Participant): Promise<void> {
  const at = positionsOf(cid, tokenKey(participant))[tokenKey(participant)];
  if (at) await triggerHazards(cid, participant, at, 'end');
}

/** The spell ended (concentration lost): its damaging ground goes with it. */
export function clearHazardsOf(cid: string, casterId: string, spellName: string): void {
  for (const dungeon of dungeonsIn(cid)) {
    const kept = (dungeon.hazardCells ?? []).filter(h => !(h.damaging && h.damaging.casterId === casterId && h.damaging.spellName === spellName));
    if (kept.length === (dungeon.hazardCells ?? []).length) continue;
    dungeon.hazardCells = kept;
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }
}
