import { OnHitBonusDamageHook } from '../stateEngine/hooks/OnHitBonusDamageHook.ts';
import { getStateEngine } from '../../state.ts';

/** Whoever has Hunter's Mark live on `targetId` (the hook ends with the spell or the fight). */
export function huntersMarkOwners(cid: string, targetId: string): string[] {
  const engine = getStateEngine(cid);
  return engine.getHooksByKind('onHitBonusDamage')
    .filter((h): h is OnHitBonusDamageHook => h instanceof OnHitBonusDamageHook && h.source === "Hunter's Mark" && h.markedTargetId === targetId && h.activeNow(engine))
    .map(h => h.ownerId);
}

/** The key a creature's move is kept under in Creature.usedMoves: seen by one Hunter while their mark was on it. */
export const seenMoveKey = (hunterId: string, moveId: string) => `${hunterId}:${moveId}`;
