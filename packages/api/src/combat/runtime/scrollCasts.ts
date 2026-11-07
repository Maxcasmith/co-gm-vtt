// The items paying for a cast right now, by caster and spell: a Spell Scroll being read (scrolls.ts), or a magic item's
// power or spell drawing on its charges (magicItems.ts). It makes the cast pay with the item (trySpendSpellCast) and use
// the item's save DC and attack bonus (spellSaveDc, spell attacks) instead of the caster's. Set and cleared around one
// cast. Its own module, import-free, so the DC hook can read it without a cycle.
export interface ScrollCast {
  itemId: string; dc: number; attack: number;
  /** A charged item: charges this cast costs (0 for a trigger) — the item stays. Unset: a scroll, used up. */
  cost?: number;
  /** Already paid — a second payment in the same cast is free. */
  paid?: boolean;
}
const reading = new Map<string, ScrollCast>();
const key = (casterId: string, spellName: string) => `${casterId}|${spellName.toLowerCase()}`;
export const scrollCastFor = (casterId: string, spellName: string): ScrollCast | undefined => reading.get(key(casterId, spellName));
export const startScrollCast = (casterId: string, spellName: string, cast: ScrollCast) => reading.set(key(casterId, spellName), cast);
export const endScrollCast = (casterId: string, spellName: string) => reading.delete(key(casterId, spellName));
