// Spell Scrolls (2024 DMG / PHB). A scroll is a consumable that names its spell (`scrollSpell`) and nothing else: reading
// it looks the spell up and casts it through the ordinary cast path, paid by the scroll instead of a slot. A Wizard can
// instead copy it into their spellbook — a study project that fills on rests (Character.projects).
import type { Character, Project } from "../types/character.ts";
import { characterClasses, classLevel, hasClassLevel, purseCp, spellSlotTable } from "../types/character.ts";
import type { Item } from "../types/items.ts";
import { Consumable, isContainer } from "../types/items.ts";
import type { Spell } from "../types/spells.ts";
import { actionCostFromCastingTime } from "../types/spells.ts";
import { hasFeature } from "./features.ts";
import { maxSpellLevel } from "./classProgression.ts";

type ScrollSpell = Pick<Spell, "name" | "level" | "classes" | "castingTime">;
export type ScrollSpellLookup = (name: string) => ScrollSpell | undefined;

/** 2024 DMG Spell Scroll table, by spell level: the scroll's own save DC and attack bonus, and its rarity's price
 * halved as a consumable (Common 50, Uncommon 200, Rare 2,000, Very Rare 20,000, Legendary 100,000 gp). */
export const SCROLL_TIERS: readonly { dc: number; attack: number; price: number }[] = [
  { dc: 13, attack: 5, price: 50 }, // cantrip
  { dc: 13, attack: 5, price: 50 },
  { dc: 13, attack: 5, price: 200 },
  { dc: 15, attack: 7, price: 200 },
  { dc: 15, attack: 7, price: 2000 },
  { dc: 17, attack: 9, price: 2000 },
  { dc: 17, attack: 9, price: 20000 },
  { dc: 18, attack: 10, price: 20000 },
  { dc: 18, attack: 10, price: 20000 },
  { dc: 19, attack: 11, price: 100000 },
];
export const scrollTier = (level: number) => SCROLL_TIERS[Math.max(0, Math.min(9, level))]!;

/** 2024 PHB Wizard, Expanding Your Spellbook: 2 hours and 50 GP per spell level. */
export const LEARN_HOURS_PER_LEVEL = 2;
export const LEARN_GP_PER_LEVEL = 50;
export const CALLIGRAPHERS_SUPPLIES = "Calligrapher's Supplies";

/** Most hours a rest leaves for study: all of a Short Rest's hour; a Long Rest's 2 hours of light activity (2024 PHB). */
export const STUDY_HOURS = { short: 1, long: 2 } as const;

const NAME_PATTERNS = [/^spell scroll\s*\((.+)\)$/i, /^(?:spell )?scroll of (.+)$/i, /^(.+?) (?:spell )?scroll$/i];

/** The spell a scroll holds: its stamped `scrollSpell`, else read off a name ("Scroll of Sleep") for scrolls made
 * before stamping. Undefined for anything that isn't a scroll of a spell the catalogue knows. */
export function scrollSpellName(item: Pick<Item, "name" | "scrollSpell">, lookup: ScrollSpellLookup): string | undefined {
  if (item.scrollSpell) return item.scrollSpell;
  for (const re of NAME_PATTERNS) {
    const m = re.exec(item.name.trim());
    const spell = m && lookup(m[1]!.trim());
    if (spell) return spell.name;
  }
  return undefined;
}

/** A fresh scroll of `spell` — one stock line per spell (`scroll-<slug>`). */
export function spellScroll(spell: ScrollSpell): Consumable {
  const cost = actionCostFromCastingTime(spell.castingTime);
  return new Consumable({
    id: `scroll-${spell.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name: `Spell Scroll (${spell.name})`,
    description: `Read it to cast ${spell.name}${spell.level ? ` at level ${spell.level}` : ""}; the scroll crumbles afterwards.`,
    quantity: 1, cost: scrollTier(spell.level).price, weight: 0,
    effect: `Casts ${spell.name}.`,
    actionCost: cost === "bonusAction" ? "bonusAction" : "action",
    scrollSpell: spell.name,
  });
}

/** An item as acquired: one named as a scroll of a known spell becomes a real scroll (consumable, `scrollSpell`), keeping
 * its id, name and count. Anything else passes through. */
export function stampScroll<T extends Item>(item: T, lookup: ScrollSpellLookup): T {
  const name = scrollSpellName(item, lookup);
  const spell = name ? lookup(name) : undefined;
  if (!spell) return item;
  const made = spellScroll(spell);
  return { ...item, type: "consumable", effect: made.effect, actionCost: made.actionCost, scrollSpell: spell.name, description: item.description || made.description, cost: item.cost ?? made.cost } as T;
}

/** Highest spell level this character can cast with a slot (pact included); 0 for no slots. */
export function highestCastableLevel(char: Pick<Character, "class" | "level" | "classes">): number {
  const table = spellSlotTable(char);
  const top = table.slots.reduce((hi, n, i) => (n > 0 ? i + 1 : hi), 0);
  return Math.max(top, table.pact?.level ?? 0);
}

/** 2024 Thief 13 Use Magic Device: any Spell Scroll, reading higher-level ones with an Arcana check. */
const usesAnyScroll = (char: Pick<Character, "class" | "level" | "classes">) => hasFeature(char, "Use Magic Device");

/** Why this character can't read a scroll of `spell`, or null. `anyoneReads` is the house rule. */
export function scrollReadBlocker(char: Pick<Character, "class" | "level" | "classes">, spell: ScrollSpell, anyoneReads: boolean): string | null {
  if (anyoneReads || usesAnyScroll(char)) return null;
  const mine = characterClasses(char).map(c => c.class);
  return spell.classes.some(c => mine.includes(c)) ? null : `${spell.name} isn't on your class's spell list`;
}

/** The Arcana DC to read it (10 + spell level) when the spell is above any slot the reader has; null when no check. */
export function scrollArcanaDc(char: Pick<Character, "class" | "level" | "classes">, spell: Pick<Spell, "level">): number | null {
  return spell.level > 0 && spell.level > highestCastableLevel(char) ? 10 + spell.level : null;
}

export const learnCostGp = (spell: Pick<Spell, "level">) => spell.level * LEARN_GP_PER_LEVEL;
export const learnHours = (spell: Pick<Spell, "level">) => spell.level * LEARN_HOURS_PER_LEVEL;

/** Why this character can't start copying `spell` off a scroll into their spellbook, or null. */
export function learnBlocker(
  char: Pick<Character, "class" | "level" | "classes" | "spellbook" | "inventory" | "projects"> & Parameters<typeof purseCp>[0],
  spell: Pick<Spell, "name" | "level" | "classes">,
  inFight: boolean,
): string | null {
  if (!hasClassLevel(char, "Wizard")) return "Only a Wizard can copy a scroll into a spellbook";
  if (inFight) return "Not during a fight";
  if (spell.level <= 0) return "Cantrips can't be copied";
  if (!spell.classes.includes("Wizard")) return `${spell.name} isn't a Wizard spell`;
  if (spell.level > maxSpellLevel("Wizard", classLevel(char, "Wizard"))) return `You can't prepare level ${spell.level} spells yet`;
  if (char.spellbook?.includes(spell.name)) return `${spell.name} is already in your spellbook`;
  if (char.projects?.some(p => p.kind === "learn" && p.spell === spell.name)) return `You're already copying ${spell.name}`;
  if (!(char.inventory ?? []).some(i => i.name === CALLIGRAPHERS_SUPPLIES)) return `No ${CALLIGRAPHERS_SUPPLIES}`;
  const gp = learnCostGp(spell);
  if (purseCp(char) < gp * 100) return `Not enough gold — needs ${gp} gp`;
  return null;
}

/** The inventory with one of item `id` used up, wherever it's carried (loose or in a pack). */
export function useUpItem(inventory: Item[], id: string): Item[] {
  let done = false;
  const take = (items: Item[]): Item[] => items.flatMap(i => {
    if (done) return [i];
    if (i.id === id) { done = true; return i.quantity > 1 ? [{ ...i, quantity: i.quantity - 1 }] : []; }
    return isContainer(i) ? [{ ...i, contents: take(i.contents) }] : [i];
  });
  return take(inventory);
}

/** The study project copying `spell` into a spellbook (2 hours a level). */
export const learnProject = (id: string, spell: Pick<Spell, "name" | "level">): Project =>
  ({ id, kind: "learn", label: `Copying ${spell.name}`, spell: spell.name, hoursDone: 0, hoursNeeded: learnHours(spell) });

/** `hours` of a rest or a downtime day put into project `projectId`, capped by a rest (STUDY_HOURS) and what's left. A
 * finished project leaves the list and, copying a spell, writes it into the spellbook; `finished` is it (a craft's item is
 * the caller's to hand over). Unchanged when there's no such project, or a craft whose supplies aren't bought. */
export function study(
  char: Pick<Character, "projects" | "spellbook">, projectId: string, hours: number, restType: keyof typeof STUDY_HOURS | "downtime",
): { projects: Project[]; spellbook: string[]; finished?: Project } {
  const projects = char.projects ?? [], spellbook = char.spellbook ?? [];
  const p = projects.find(x => x.id === projectId);
  // A rest caps the hours (STUDY_HOURS); a downtime day doesn't — its total is the caller's.
  const put = Math.max(0, Math.min(Math.floor(hours) || 0, restType === "downtime" ? Infinity : STUDY_HOURS[restType]));
  // A craft waits on its supplies (rules/crafting.ts workable).
  if (!p || !put || (p.kind === "craft" && !p.supplied)) return { projects, spellbook };
  const next = { ...p, hoursDone: Math.min(p.hoursNeeded, p.hoursDone + put) };
  if (next.hoursDone < next.hoursNeeded) return { projects: projects.map(x => (x.id === p.id ? next : x)), spellbook };
  const copied = p.kind === "learn" && p.spell && !spellbook.includes(p.spell) ? [...spellbook, p.spell] : spellbook;
  return { projects: projects.filter(x => x.id !== p.id), spellbook: copied, finished: next };
}
