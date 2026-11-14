import { spellVfxElement, type Spell } from 'shared';
import { Participant } from '../../domain/encounter.ts';
import { toFightOf } from '../../state.ts';

/** The cast's visual (Cinematic VFX) to the caster's fight — only for a spell with an authored `combat.vfx` and an element to draw it in. */
export function emitSpellVfx(cid: string, p: {
  casterId: string; casterName: string; spell: Spell; targetIds: string[]; chosenDamageType?: string | undefined;
  /** A leap's start (Chaos Bolt, Chromatic Orb): the target it jumped from. */
  fromId?: string | undefined;
  originGx?: number | undefined; originGy?: number | undefined; aimGx?: number | undefined; aimGy?: number | undefined;
}): void {
  const vfx = p.spell.combat?.vfx;
  const element = spellVfxElement(p.spell.combat, p.chosenDamageType);
  if (!vfx || !element) return;
  toFightOf(cid, p.casterId).emit('combat:spell:vfx', {
    casterId: p.casterId, casterName: p.casterName, shape: vfx.shape, element, targetIds: p.targetIds, fromId: p.fromId,
    originGx: p.originGx, originGy: p.originGy, aimGx: p.aimGx, aimGy: p.aimGy, fromSelf: p.spell.combat?.area?.origin === 'self', areaFt: p.spell.combat?.area?.size,
  });
}

export function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Pushes a participant's remaining action economy to the room so the combat dock can show it. */
export function emitResources(cid: string, participant: Participant): void {
  toFightOf(cid, participant.id).emit('combat:player:resources', {
    characterId: participant.id,
    actionsRemaining: participant.actionsRemaining,
    bonusActionsRemaining: participant.bonusActionsRemaining,
    reactionsRemaining: participant.reactionsRemaining,
    activeEffects: participant.activeEffects,
    cleaveFrom: participant.cleaveFrom,
    nickUsed: participant.nickUsed,
    flurryLeft: participant.flurryLeft,
    attacksLeft: participant.attacksLeft,
    fleetStepReady: participant.fleetStepReady,
  });
}
