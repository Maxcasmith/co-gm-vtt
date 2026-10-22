import type { AttackPreview } from 'shared';

// Mirrors resolveHit (packages/api/src/combat/dice.ts): a natural 1 always misses, a natural 20
// always hits, so the odds are never 0% or 100% — 19 of 20 faces hit at best, 1 of 20 at worst.
// The bonus may be fractional (a Bless die at its average); the faces scale with it.
export function hitChancePercent(attackBonus: number, ac: number, mode: AttackPreview['mode']): number {
  const needed = ac - attackBonus; // roll required on the d20 (before the nat1/nat20 floor/ceiling)
  const single = Math.max(1, Math.min(19, 21 - needed)) / 20; // faces 2-19 that hit on a flat roll, plus the guaranteed nat20
  const odds = mode === 'disadvantage' ? single * single : mode === 'advantage' ? 1 - (1 - single) ** 2 : single;
  return Math.round(odds * 100);
}
