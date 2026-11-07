// What a hero's magic items built from parts (types/magicItems.ts) do for them right now. An item works when it's in use:
// a weapon held, armour worn, any other carried loose (not packed away) — and attuned, if it needs that. Its passive parts
// feed the shared stat functions (AC, saves, resistances, speed, light) and fight-time immunities; its triggers and powers
// are the server's (api magicItems).
// Kept free of rules/srd.ts: characterTraits reads this, and srd's class tables load after it.
import type { Character } from "../types/character.ts";
import type { Item } from "../types/items.ts";
import type { ItemDesign, ItemPart } from "../types/magicItems.ts";

type Holder = Pick<Character, "inventory" | "equipment" | "attuned">;

const WIND = ["Bagpipes", "Flute", "Horn", "Pan Flute", "Shawm"];
/** Whether `char` meets a "requires" part — a proficiency (skill, tool, "wind instruments") or a class. */
export function meetsRequirement(char: Partial<Pick<Character, "class" | "classes" | "skillProficiencies" | "toolProficiencies">>, p: Extract<ItemPart, { kind: "requires" }>): boolean {
  if (p.className && char.class !== p.className && !char.classes?.some(c => c.class === p.className)) return false;
  if (!p.proficiency) return true;
  const mine = [...(char.skillProficiencies ?? []), ...(char.toolProficiencies ?? [])];
  return /wind instrument/i.test(p.proficiency) ? mine.some(t => WIND.includes(t)) : mine.some(t => t.toLowerCase() === p.proficiency!.toLowerCase());
}

/** Why this item isn't working for its holder, or null: in use (held, worn or carried loose) and attuned if it asks. */
export function itemIdle(char: Holder, item: Item): string | null {
  const d = item.design;
  if (!d) return "Not a magic item";
  const loose = (char.inventory ?? []).some(i => i.id === item.id);
  const held = Object.values(char.equipment ?? {}).includes(item.id);
  if ((d.base.kind === "weapon" || d.base.kind === "armor") && !held) return "Not equipped";
  if (d.base.kind === "wondrous" && !loose) return "Packed away";
  if (d.parts.some(p => p.kind === "attunement") && !(char.attuned ?? []).includes(item.id)) return "Not attuned";
  return null;
}

/** The magic items working for this hero now. */
export const workingItems = (char: Holder): (Item & { design: ItemDesign })[] =>
  (char.inventory ?? []).filter((i): i is Item & { design: ItemDesign } => !!i.design && !itemIdle(char, i));

const partsOf = <K extends ItemPart["kind"]>(char: Holder, kind: K) =>
  workingItems(char).flatMap(i => i.design.parts.filter((p): p is Extract<ItemPart, { kind: K }> => p.kind === kind).map(p => ({ item: i, part: p })));

/** +N from worn magic items (a weapon's and armour's own +N is their Rank): AC or saving throws, one labelled line each. */
export function itemBonusLines(char: Holder, to: "ac" | "saves"): { label: string; value: number }[] {
  return partsOf(char, "bonus").filter(({ item, part }) => part.to === to && item.design.base.kind === "wondrous").map(({ item, part }) => ({ label: item.name, value: part.amount }));
}
export const itemResistances = (char: Holder): string[] => partsOf(char, "resistance").map(({ part }) => part.damageType);
export const itemImmunities = (char: Holder): string[] => partsOf(char, "immunity").map(({ part }) => part.condition);
export const itemSpeedFt = (char: Holder): number => partsOf(char, "speed").reduce((n, { part }) => n + part.ft, 0);
export const itemLightFt = (char: Holder): number => partsOf(char, "light").reduce((n, { part }) => Math.max(n, part.ft), 0);
