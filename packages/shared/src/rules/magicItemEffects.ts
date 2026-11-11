// What a hero's magic items built from parts (types/magicItems.ts) do for them right now. An item works when it's in use:
// a wondrous item carried loose (not packed away), a rune set in a weapon held or armour worn — and attuned, if it needs that. Its passive parts
// feed the shared stat functions (AC, saves, resistances, speed, light) and fight-time immunities; its triggers and powers
// are the server's (api magicItems).
// Kept free of rules/srd.ts: characterTraits reads this, and srd's class tables load after it.
import type { Character } from "../types/character.ts";
import type { Item } from "../types/items.ts";
import { isArmor, isWeapon } from "../types/items.ts";
import type { ItemDesign, ItemPart } from "../types/magicItems.ts";
import { entryDesign, type RuneEntry } from "../types/runeDesigns.ts";
import { DAMAGE_TYPES } from "../types/combat.ts";

const isRuneHolder = (i: Item) => isWeapon(i) || isArmor(i);

type Holder = Pick<Character, "inventory" | "equipment" | "attuned"> & Partial<Pick<Character, "activePotions">>;

const WIND = ["Bagpipes", "Flute", "Horn", "Pan Flute", "Shawm"];
/** Whether `char` meets a "requires" part — a proficiency (skill, tool, "wind instruments") or a class. */
export function meetsRequirement(char: Partial<Pick<Character, "class" | "classes" | "skillProficiencies" | "toolProficiencies">>, p: Extract<ItemPart, { kind: "requires" }>): boolean {
  if (p.className && char.class !== p.className && !char.classes?.some(c => c.class === p.className)) return false;
  if (!p.proficiency) return true;
  const mine = [...(char.skillProficiencies ?? []), ...(char.toolProficiencies ?? [])];
  return /wind instrument/i.test(p.proficiency) ? mine.some(t => WIND.includes(t)) : mine.some(t => t.toLowerCase() === p.proficiency!.toLowerCase());
}

/** Why this item isn't working for its holder, or null: a wondrous item carried loose (not packed away) and attuned if
 * it asks. A loose rune does nothing until it's set (workingDesigns reads set runes off their weapon or armour). */
export function itemIdle(char: Holder, item: Item): string | null {
  const d = item.design;
  if (!d) return "Not a magic item";
  if (d.base.kind === "rune") return "Not set in a weapon or armour";
  if (d.base.kind === "potion") return "Drink it to use it";
  if (!(char.inventory ?? []).some(i => i.id === item.id)) return "Packed away";
  if (needsAttunement(item) && !(char.attuned ?? []).includes(item.id)) return "Not attuned";
  return null;
}

/** Whether attuning to this item is needed for (some of) it to work: its own design asks, or a rune set in it does.
 * Attuning to a weapon or armour attunes to all its runes, and counts once. */
export const needsAttunement = (item: Pick<Item, "design"> & { runes?: RuneEntry[] }) =>
  [item.design, ...(item.runes ?? []).map(entryDesign)].some(d => d?.parts.some(p => p.kind === "attunement"));

/** One design working for a hero: a wondrous item's own, or a rune's — `item` is the weapon or armour it's set in, `slot` its place there. */
export interface WorkingDesign { item: Item; design: ItemDesign; slot?: number }

/** Every design working for this hero now: wondrous items not idle, the runes of an equipped weapon or worn armour
 * (each rune that asks for attunement only once the weapon or armour is attuned), and the potions they're under — `item`
 * a stand-in named for the potion. Pruned when they run out (api runtime/potions.ts). */
export function workingDesigns(char: Holder): WorkingDesign[] {
  const inv = char.inventory ?? [];
  const equipped = new Set(Object.values(char.equipment ?? {}));
  const attuned = new Set(char.attuned ?? []);
  const potions = (char.activePotions ?? []).map((p): WorkingDesign => ({ item: { id: p.id, name: p.name, type: "consumable", quantity: 1, description: "" } as Item, design: p.design }));
  return [...potions, ...inv.flatMap((item): WorkingDesign[] => {
    if (item.design && !itemIdle(char, item)) return [{ item, design: item.design }];
    if (!isRuneHolder(item) || !equipped.has(item.id)) return [];
    return (item.runes ?? []).flatMap((entry, slot) => {
      const design = entryDesign(entry);
      if (!design || (design.parts.some(p => p.kind === "attunement") && !attuned.has(item.id))) return [];
      return [{ item, design, slot }];
    });
  })];
}

const partsOf = <K extends ItemPart["kind"]>(char: Holder, kind: K) =>
  workingDesigns(char).flatMap(w => w.design.parts.filter((p): p is Extract<ItemPart, { kind: K }> => p.kind === kind).map(part => ({ ...w, part })));

/** +N from worn magic items (a weapon's and armour's own +N is their Rank; runes carry none): AC or saving throws, one labelled line each. */
export function itemBonusLines(char: Holder, to: "ac" | "saves"): { label: string; value: number }[] {
  return partsOf(char, "bonus").filter(({ part }) => part.to === to).map(({ item, part }) => ({ label: item.name, value: part.amount }));
}
export const itemResistances = (char: Holder): string[] =>
  partsOf(char, "resistance").flatMap(({ part }) => part.damageType === "All" ? [...DAMAGE_TYPES] : [part.damageType]);
/** A potion's "AC can't be lower than" (Barkskin): the highest, with what gives it. */
export const itemAcFloor = (char: Holder): { label: string; value: number } | undefined =>
  partsOf(char, "acFloor").map(({ item, part }) => ({ label: item.name, value: part.ac })).sort((a, b) => b.value - a.value)[0];
export const itemInitiativeLines = (char: Holder): { label: string; value: number }[] =>
  partsOf(char, "initiative").map(({ item, part }) => ({ label: item.name, value: part.amount }));
export const itemImmunities = (char: Holder): string[] => partsOf(char, "immunity").map(({ part }) => part.condition);
/** The farthest darkvision a worn item or a potion gives (Goggles of Night, Elixir of Darkvision, the Darkvision spell's entry). */
export const itemDarkvisionFt = (char: Holder): number => partsOf(char, "darkvision").reduce((n, { part }) => Math.max(n, part.ft), 0);
export const itemSpeedFt = (char: Holder): number => partsOf(char, "speed").reduce((n, { part }) => n + part.ft, 0);
export const itemLightFt = (char: Holder): number => partsOf(char, "light").reduce((n, { part }) => Math.max(n, part.ft), 0);
/** Ward runes on worn armour: dice cut off each hit of their damage type. */
export const itemWards = (char: Holder) => partsOf(char, "ward").map(({ design, part }) => ({ name: design.name, dice: part.dice, damageType: part.damageType }));
