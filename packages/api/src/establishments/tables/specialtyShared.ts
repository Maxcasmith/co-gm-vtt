import { table as t } from '@/establishments/roll.ts';

// ── Shared within specialty ──────────────────────────────────────────────────

export const SHOP_SOUND = t('Sound', '2d6', [
  [2, 2, 'Absolute quiet, thick enough that a dropped coin rings'],
  [3, 4, 'The tick of a clock somewhere behind the counter'],
  [5, 8, 'The door bell, muffled talk, a drawer sliding shut'],
  [9, 10, 'A steady working noise from the back room'],
  [11, 11, 'A caged bird whistling the same four notes'],
  [12, 12, 'Muttering from the back, in a language nobody recognises'],
]);

// ── Types ────────────────────────────────────────────────────────────────────
