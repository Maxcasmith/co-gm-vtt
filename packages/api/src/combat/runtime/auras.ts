import type { AuraDef, Character, Condition, RollModifier } from 'shared';
import { aurasOf } from 'shared';
import { fightOf } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { restrictionsOf } from '@/combat/conditions/restrictions.ts';
import { withinFt } from '@/combat/runtime/proximity.ts';

/**
 * Every aura (shared rules/auras.ts AURA_DEFS) covering `targetId`: each hero in the fight whose sheet radiates one, not
 * Incapacitated, within its radius (their cells, height included), and on the side it reaches. Out of a fight there are no
 * positions: only `targetId`'s own auras, if they include their holder.
 */
export async function aurasOn(cid: string, targetId: string): Promise<{ def: AuraDef; holder: Character }[]> {
  const fight = fightOf(cid, targetId);
  const target = fight?.findParticipant(targetId);
  const holders = fight && target ? fight.teams.flatMap(t => t.participants).filter(p => p.isPlayer && !p.isDown()) : [{ id: targetId, teamId: '' }];
  const out: { def: AuraDef; holder: Character }[] = [];
  for (const p of holders) {
    const char = await getCharacter(cid, p.id);
    if (!char || restrictionsOf(char.conditions).noActions) continue;
    for (const def of aurasOf(char)) {
      const self = p.id === targetId;
      if (self ? !def.includesHolder : !reaches(def, p.teamId === target?.teamId) || !withinFt(cid, p.id, targetId, def.radiusFt(char))) continue;
      out.push({ def, holder: char });
    }
  }
  return out;
}

const reaches = (def: AuraDef, sameSide: boolean): boolean => def.affects === 'all' || (def.affects === 'allies') === sameSide;

/** The save-bonus auras on `rollerId`, one line per aura name (the best holder's) — what every save path adds (rollSave's extraModifiers). */
export async function auraSaveLines(cid: string, rollerId: string): Promise<RollModifier[]> {
  const best = new Map<string, number>();
  for (const { def, holder } of await aurasOn(cid, rollerId)) {
    if (def.effect.kind === 'saveBonus') best.set(def.name, Math.max(best.get(def.name) ?? -Infinity, def.effect.value(holder)));
  }
  return [...best].filter(([, v]) => v !== 0).map(([label, value]) => ({ label, value }));
}

/** An aura on `targetId` makes it immune to `condition` (Aura of Devotion's Charmed, Aura of Courage's Frightened). */
export async function auraImmuneTo(cid: string, targetId: string, condition: Condition): Promise<boolean> {
  return (await aurasOn(cid, targetId)).some(({ def }) => def.effect.kind === 'conditionImmunity' && def.effect.conditions.includes(condition));
}
