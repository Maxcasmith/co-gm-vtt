import type { AbilityKey, Character } from 'shared';
import { hasFeature } from 'shared';
import { getCharacter } from '@/storage.ts';
import { restrictionsOf } from '@/combat/conditions/restrictions.ts';

/** Monk 7 / Rogue 7 Evasion (2024 PHB): a Dexterity save against damage halved on a success — none on a success, half on a failure, unless Incapacitated. */
export function evades(char: Character | undefined, ability: AbilityKey, halfOnSave: boolean): boolean {
  return !!char && halfOnSave && ability === 'dex' && hasFeature(char, 'Evasion') && !restrictionsOf(char.conditions).noActions;
}

/** Damage a save leaves: `full` on a failure, half or none on a success by `halfOnSave` — Evasion's, for a hero who has it. */
export async function damageAfterSave(cid: string, targetId: string, ability: AbilityKey, full: number, saved: boolean, halfOnSave: boolean): Promise<number> {
  if (evades((await getCharacter(cid, targetId)) ?? undefined, ability, halfOnSave)) return saved ? 0 : Math.floor(full / 2);
  return saved ? (halfOnSave ? Math.floor(full / 2) : 0) : full;
}
