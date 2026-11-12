// 2024 spell preparation. `Character.spells` is everything castable — cantrips, always-prepared spells and the
// prepared grid — so its many readers never change. A class's grid is its own levelled spells inside `spells`
// (spellSources label = the class), in array order, padded with empty slots to the Prepared Spells column.
// Wizards prepare from `spellbook`; every other preparing class from its whole list, up to its highest slot.
import type { Character } from "../types/character.ts";
import { characterClasses, classLevel } from "../types/character.ts";
import type { Spell } from "../types/spells.ts";
import { CLASS_PROGRESSION, maxSpellLevel } from "./classProgression.ts";

export type SpellLookup = (name: string) => Pick<Spell, "level" | "classes"> | undefined;
type PrepChar = Pick<Character, "class" | "level" | "classes" | "spells" | "spellSources" | "spellbook" | "featureChoices">;

/** Wizard picks that are always prepared by their own rule (Spell Mastery, Signature Spells), not by the grid. */
const ALWAYS_PREPARED_PICKS = ["Spell Mastery (1st)", "Spell Mastery (2nd)", "Signature Spells"];

function sourceOf(char: PrepChar, name: string): string {
  return char.spellSources?.[name] ?? char.class;
}

/** Spells a class feature keeps always prepared but off the sheet's list — cast through the feature (Favored Enemy's
 * Hunter's Mark button), never picked or prepared. */
const OFF_SHEET_SPELLS: Record<string, string[]> = { Ranger: ["Hunter's Mark"] };
export const offSheetSpells = (char: Pick<Character, "class" | "level" | "classes">): string[] =>
  characterClasses(char).flatMap(c => OFF_SHEET_SPELLS[c.class] ?? []);

/** Spells-with-slots per class level: the class's Prepared Spells column. 0 for a class that doesn't prepare. */
export function preparedLimit(char: PrepChar, cls: string): number {
  const lvl = classLevel(char, cls);
  return lvl > 0 ? CLASS_PROGRESSION[cls]?.prepared?.[lvl - 1] ?? 0 : 0;
}

/** The character's classes that have a prepared grid, in class order. */
export function preparingClasses(char: PrepChar): string[] {
  return characterClasses(char).map(c => c.class).filter(cls => preparedLimit(char, cls) > 0);
}

/** A castable levelled spell that never takes a grid slot: a subclass list, a feat, a species, Spell Mastery. */
export function isAlwaysPrepared(char: PrepChar, name: string, lookup: SpellLookup): boolean {
  if (!char.spells?.includes(name) || (lookup(name)?.level ?? 0) === 0) return false;
  if (ALWAYS_PREPARED_PICKS.some(k => char.featureChoices?.[k]?.includes(name))) return true;
  return !characterClasses(char).some(c => c.class === sourceOf(char, name));
}

/** The class's grid: its prepared spells in order, then `null` for each empty slot. */
export function preparedGrid(char: PrepChar, cls: string, lookup: SpellLookup): (string | null)[] {
  const own = (char.spells ?? []).filter(n => sourceOf(char, n) === cls && (lookup(n)?.level ?? 0) > 0 && !isAlwaysPrepared(char, n, lookup));
  return [...own, ...Array<null>(Math.max(0, preparedLimit(char, cls) - own.length)).fill(null)];
}

/** Spells the class could put in its grid but hasn't: the spellbook (Wizard) or the class list up to its top slot level. */
export function preparePool(char: PrepChar, cls: string, allSpells: Pick<Spell, "name" | "level" | "classes">[]): string[] {
  const castable = new Set([...(char.spells ?? []), ...offSheetSpells(char)]);
  if (CLASS_PROGRESSION[cls]?.spellbook) return (char.spellbook ?? []).filter(n => !castable.has(n));
  const top = maxSpellLevel(cls, classLevel(char, cls));
  return allSpells.filter(s => s.level >= 1 && s.level <= top && s.classes.includes(cls) && !castable.has(s.name)).map(s => s.name);
}

/** How many spells the new grid adds that the old one didn't have — what a one-swap rule counts. */
export function gridSwaps(before: (string | null)[], after: (string | null)[]): number {
  return after.filter(n => n !== null && !before.includes(n)).length;
}

/** `spells`/`spellSources` with the class's grid replaced by `names` — new ones take the slots dropped ones held. */
export function setPrepared(char: PrepChar, cls: string, names: string[], lookup: SpellLookup): Pick<Character, "spells" | "spellSources"> {
  const old = preparedGrid(char, cls, lookup).filter((n): n is string => n !== null);
  const spellSources = { ...char.spellSources };
  for (const n of old) if (!names.includes(n)) delete spellSources[n];
  for (const n of names) spellSources[n] = cls;
  const queue = [...names];
  const spells = (char.spells ?? []).flatMap(n => (old.includes(n) ? (queue.length ? [queue.shift()!] : []) : [n]));
  return { spells: [...spells, ...queue], spellSources };
}

/**
 * A Wizard saved before preparation existed has every spellbook spell in `spells`: the spellbook becomes those,
 * and only the first Prepared-column many stay castable. Unchanged (same object) for anyone else.
 */
export function normalizeLegacySpellbook<T extends PrepChar>(char: T, lookup: SpellLookup): T {
  if (char.spellbook || classLevel(char, "Wizard") === 0) return char;
  const own = preparedGrid(char, "Wizard", lookup).filter((n): n is string => n !== null);
  return { ...char, spellbook: own, ...setPrepared(char, "Wizard", own.slice(0, preparedLimit(char, "Wizard")), lookup) };
}
