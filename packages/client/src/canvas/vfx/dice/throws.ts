import type { RollBreakdown } from 'shared';
import type { DieThrow } from '../types.ts';

const SIDES = new Set([4, 6, 8, 10, 12, 20, 100]);

/** Every d20 a roll used (both for advantage/disadvantage, a Lucky reroll's replaced die included). */
export function d20Throws(b: RollBreakdown | undefined): DieThrow[] {
  if (!b) return [];
  return [...(b.rerolledFrom !== undefined ? [b.rerolledFrom] : []), ...b.dice].map(value => ({ sides: 20, value }));
}

/** "2d6+1d8+3" → its dice sizes (one entry per die) and flat part; null when it isn't plain dice notation. */
export function parseFormula(formula: string): { dice: DieThrow['sides'][]; flat: number } | null {
  const terms = formula.replace(/\s+/g, '').match(/[+-]?[^+-]+/g);
  if (!terms) return null;
  const dice: DieThrow['sides'][] = [];
  let flat = 0;
  for (const term of terms) {
    const m = term.match(/^([+-]?)(\d*)d(\d+)$/i);
    if (m) {
      const sides = Number(m[3]);
      if (m[1] === '-' || !SIDES.has(sides)) return null;
      for (let i = 0; i < Number(m[2] || 1); i++) dice.push(sides as DieThrow['sides']);
    } else if (/^[+-]?\d+$/.test(term)) flat += Number(term);
    else return null;
  }
  return { dice, flat };
}

/**
 * Faces for `dice` that add up to `sum` (clamped into what the dice can show). The server sends damage as a total,
 * so the split is invented — but the dice always add up to the number on the log.
 */
export function splitSum(dice: DieThrow['sides'][], sum: number, random = Math.random): DieThrow[] {
  const max = (s: DieThrow['sides']) => (s === 100 ? 10 : s);
  const faces = dice.map(() => 1);
  let left = Math.min(Math.max(sum, dice.length), dice.reduce((a, s) => a + max(s), 0)) - dice.length;
  while (left > 0) {
    const open = faces.flatMap((f, i) => (f < max(dice[i]!) ? [i] : []));
    const i = open[Math.floor(random() * open.length)]!;
    faces[i]!++;
    left--;
  }
  return dice.map((sides, i) => ({ sides, value: faces[i]! }));
}

/**
 * The damage dice of a hit: `roll` is the dice total plus the formula's flat part (AttackResult.damageRoll /
 * SpellAttackResult.damageRoll); a crit's `critRolls` are the two passes' dice-only totals.
 */
export function damageThrows(formula: string | undefined, roll: number | undefined, critRolls?: number[]): DieThrow[] {
  const parsed = formula ? parseFormula(formula) : null;
  if (!parsed?.dice.length || roll === undefined) return [];
  if (critRolls?.length) return critRolls.flatMap(pass => splitSum(parsed.dice, pass));
  return splitSum(parsed.dice, roll - parsed.flat);
}
