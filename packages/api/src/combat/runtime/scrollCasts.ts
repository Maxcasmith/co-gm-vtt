// The Spell Scrolls being read right now, by caster and spell — what makes the cast pay with the scroll (trySpendSpellCast)
// and use the scroll's save DC and attack bonus (spellSaveDc, spell attacks) instead of the reader's. Set and cleared by
// readScroll (scrolls.ts) around one cast. Its own module, import-free, so the DC hook can read it without a cycle.
export interface ScrollCast { itemId: string; dc: number; attack: number; /** Already used up — a second payment in the same cast is free. */ paid?: boolean }
const reading = new Map<string, ScrollCast>();
const key = (casterId: string, spellName: string) => `${casterId}|${spellName.toLowerCase()}`;
export const scrollCastFor = (casterId: string, spellName: string): ScrollCast | undefined => reading.get(key(casterId, spellName));
export const startScrollCast = (casterId: string, spellName: string, cast: ScrollCast) => reading.set(key(casterId, spellName), cast);
export const endScrollCast = (casterId: string, spellName: string) => reading.delete(key(casterId, spellName));
