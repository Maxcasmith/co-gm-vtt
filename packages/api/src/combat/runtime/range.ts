import { spellRangeFeet, type Spell } from 'shared';
import type { Encounter } from '../../domain/encounter.ts';
import { cellOfId } from './proximity.ts';

/**
 * Why this cast can't reach (refused before anything is spent), or undefined if it can. "Range" is the
 * distance from the caster to the creature a spell targets, or to the point an area spell is aimed at
 * (Self, Sight and Unlimited are not a distance to check). One check for every cast path.
 */
export function spellRangeBlocker(
  encounter: Encounter, cid: string, casterId: string, spell: Spell, casterLevel: number,
  targetIds: string[], point?: { gx: number; gy: number },
): string | undefined {
  const rangeFt = spellRangeFeet(spell, casterLevel);
  if (!(rangeFt > 0) || !Number.isFinite(rangeFt) || spell.combat?.launchesObject) return undefined; // a thrown object has its own range check
  const from = cellOfId(cid, casterId);
  if (!from) return undefined;
  const feet = (to: { gx: number; gy: number }) => Math.max(Math.abs(to.gx - from.gx), Math.abs(to.gy - from.gy)) * 5;
  if (spell.combat?.area?.origin === 'point' && point) {
    const away = feet({ gx: Math.floor(point.gx), gy: Math.floor(point.gy) });
    return away > rangeFt ? `${spell.name} reaches ${rangeFt} ft — that point is ${away} ft away` : undefined;
  }
  for (const id of targetIds) {
    const p = encounter.findParticipant(id);
    const at = p && p.id !== casterId ? cellOfId(cid, p.id) : undefined;
    if (p && at && feet(at) > rangeFt) return `${p.name} is out of range — ${spell.name} reaches ${rangeFt} ft, ${feet(at)} ft away`;
  }
  return undefined;
}
