// Ground that hurts to cross (2024 Spike Growth, meta `stepDamage`): hazard cells carrying `perStep` deal its dice for every
// 5 ft a creature moves into or within them. checkMovementTriggers hands over the route it walked (a player's drag is many
// steps at once; an AI walk is one step per call); standing still, or being placed there (teleport), costs nothing.
import type { Spell } from 'shared';
import { dungeonOf, fightOf } from '@/state.ts';
import { tokenKey } from '@/combat/ai/planEvaluator.ts';
import { rollDice } from '@/combat/dice.ts';
import type { Participant } from '@/domain/encounter.ts';
import type { Encounter } from '@/domain/encounter.ts';
import { placeHazardCells } from '@/socketHandlers/combatHelpers.ts';

/** Every step of `route` that lands on spikes: one roll per spell's spikes on that cell. */
export async function spikesAlong(cid: string, mover: Participant, route: { gx: number; gy: number }[]): Promise<void> {
  const dungeon = dungeonOf(cid, tokenKey(mover));
  if (!dungeon?.hazardCells?.some(h => h.perStep) || mover.elevationFt > 0) return; // ground spikes don't reach a flyer aloft
  const { dealDamage } = await import('@/combat/ai/executor.ts'); // lazy: executor reaches back into movement
  for (const step of route) {
    const here = dungeon.hazardCells.filter(h => h.perStep && h.gx === step.gx && h.gy === step.gy);
    for (const h of new Map(here.map(c => [c.spell?.name ?? '', c])).values()) {
      if (mover.isDead()) return;
      await dealDamage(cid, h.spell?.casterId ?? '', h.spell?.name ?? 'spikes', mover, rollDice(h.perStep!.dice), h.perStep!.damageType);
    }
  }
}

/** Lays the spell's spikes (Difficult Terrain too, when it says so) over its area at `at`, for its fight. */
export function growSpikes(cid: string, casterId: string, spell: Spell, at: { gx: number; gy: number }): boolean {
  const meta = spell.combat;
  const fight: Encounter | undefined = fightOf(cid, casterId);
  if (!meta?.stepDamage || !meta.area || !fight) return false;
  placeHazardCells(cid, at, meta.area, {
    multiplier: meta.difficultTerrain?.multiplier, durationRounds: meta.difficultTerrain?.durationRounds ?? 100, perStep: meta.stepDamage,
  }, fight, { casterId, name: spell.name }, meta.hazardVisual);
  return true;
}
