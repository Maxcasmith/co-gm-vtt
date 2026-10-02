import type { AbilityKey, CoverDegree, RollModifier } from 'shared';
import { COVER_BONUS, coverOnMap } from 'shared';
import { dungeonOf, fightOf, positionsOf } from '../../state.ts';

type Cell = { gx: number; gy: number };

/**
 * Cover `targetKey` has against something coming from `origin` (the attacker's cell, or the point
 * an area effect starts at), read off the live map: walls and shut doors are the hard obstacles
 * (any degree), every other living creature in the fight is a soft one (Half at most — 2024 PHB),
 * a shut portcullis/grate (a door you can see through) counts as soft too, and props on the map
 * (tables, crates, statues — anything with a footprint) cover by how much of the target they hide.
 * `targetKey` is a token key (a player's name, anyone else's id — see tokenKey). No map or no
 * position for either end = no cover.
 */
export function coverAt(cid: string, origin: Cell, targetKey: string, ignoreKeys: string[] = []): CoverDegree {
  const dungeon = dungeonOf(cid, targetKey);
  const target = dungeon?.positions?.[targetKey];
  if (!dungeon?.cells || !target) return 'none';

  const ignore = new Set([targetKey, ...ignoreKeys]);
  const creatureCells: Cell[] = [];
  for (const p of fightOf(cid, targetKey)?.turnOrder ?? []) {
    const key = p.isPlayer ? p.name : p.id;
    const at = dungeon.positions?.[key];
    if (at && !ignore.has(key) && !p.isDead()) creatureCells.push(at);
  }
  return coverOnMap(dungeon, origin, target, creatureCells);
}

/** Cover against an attack or effect coming from another token (its key as in tokenKey). */
export function coverFrom(cid: string, originKey: string, targetKey: string): CoverDegree {
  const origin = positionsOf(cid, targetKey)[originKey];
  return origin ? coverAt(cid, origin, targetKey, [originKey]) : 'none';
}

/** AC / Dexterity-save bonus for a degree of cover, with the label the roll breakdown shows. */
export function coverBonus(degree: CoverDegree): { value: number; label: string } {
  return { value: COVER_BONUS[degree], label: degree === 'threeQuarters' ? 'Three-Quarters Cover' : 'Half Cover' };
}

/**
 * What cover does to a saving throw against an effect that starts at `origin`: Total cover means
 * the effect never reaches the target (`blocked`); Half/Three-Quarters add their bonus to a
 * Dexterity save, unless the spell ignores cover (Sacred Flame). Other abilities are unaffected.
 */
export function coverSaveEffect(
  cid: string, origin: Cell, targetKey: string, ability: AbilityKey, ignoresCover: boolean, ignoreKeys: string[] = [],
): { blocked: boolean; modifiers: RollModifier[] } {
  const degree = coverAt(cid, origin, targetKey, ignoreKeys);
  if (degree === 'total') return { blocked: true, modifiers: [] };
  if (ability !== 'dex' || ignoresCover || degree === 'none') return { blocked: false, modifiers: [] };
  const { value, label } = coverBonus(degree);
  return { blocked: false, modifiers: [{ label, value }] };
}
