// Crafting (2024 PHB): with the right tool in your pack and proficiency in it, you make an item for half its price in
// supplies and a day of 8 hours per 10 gp of its price. A Spell Scroll takes Calligrapher's Supplies, Arcana and the spell
// prepared, at the PHB's scribing table. A project is prepared anywhere, its supplies bought at a shop of the right trade,
// and the hours put in on rests and downtime (Character.projects, study in spellScrolls.ts). Commissions in a shop use the
// same recipes (api shops/).
import type { Character, Project } from "../types/character.ts";
import type { Item } from "../types/items.ts";
import { Armor, Item as ItemClass, Weapon } from "../types/items.ts";
import { Arrow, Bolt, FirearmBullet, HealersKit, Lockpick, Needle, SRD_WEAPONS, SlingBullet, Torch, TrapDisarmKit } from "../types/itemCatalog.ts";
import { SRD_ARMOR } from "../types/armorCatalog.ts";
import type { Trade } from "../types/shopGoods.ts";
import { ammoTool, specialAmmo } from "../types/ammoHeads.ts";
import type { SourceId } from "./contentSources.ts";
import type { Spell } from "../types/spells.ts";
import { TOOL_NAMES, toolItem } from "../types/toolCatalog.ts";
// spellScrolls (and through it classProgression) before srd: srd's class tables read it at load.
import { CALLIGRAPHERS_SUPPLIES, spellScroll } from "./spellScrolls.ts";
import { BACKGROUND_SKILLS, toolProficient } from "./srd.ts";
import { foodItem } from "./food.ts";

export type CraftTab = "equipment" | "consumables" | "scrolls";

export interface Recipe {
  /** The item's catalog id, or `scroll-<spell>`. */
  id: string;
  tab: CraftTab;
  name: string;
  tool: string;
  /** A second tool it needs too (a special ammunition head: Alchemist's Supplies). */
  extraTool?: string;
  /** Content source it comes from, when not the SRD — offered only with that source on. */
  source?: SourceId;
  /** Shops that sell its supplies. */
  trades: Trade[];
  /** Supplies, in gp. */
  costGp: number;
  hours: number;
  /** A Spell Scroll: Arcana proficiency and the spell prepared. */
  spell?: string;
  make: () => Item;
}

/** A day of 8 hours per 10 gp of price (2024 PHB), never under an hour. */
export const craftHours = (priceGp: number) => Math.max(1, Math.ceil(priceGp * 0.8));

const recipe = (tab: CraftTab, item: Item, tool: string, trades: Trade[]): Recipe =>
  ({ id: item.id, tab, name: item.name, tool, trades, costGp: (item.cost ?? 0) / 2, hours: craftHours(item.cost ?? 0), make: () => ({ ...item }) });

// Which tool makes which item: the 2024 PHB tools' Craft lists.
const WOOD_WEAPONS = ["Club", "Greatclub", "Quarterstaff"];
const LEATHER_WEAPONS = ["Sling", "Whip"];
const TINKER_WEAPONS = ["Musket", "Pistol"];
function weaponTool(w: Weapon): string {
  if (WOOD_WEAPONS.includes(w.name)) return "Woodcarver's Tools";
  if (LEATHER_WEAPONS.includes(w.name)) return "Leatherworker's Tools";
  if (TINKER_WEAPONS.includes(w.name)) return "Tinker's Tools";
  return w.properties.includes("ammunition") || w.name === "Dart" ? "Woodcarver's Tools" : "Smith's Tools";
}
function armorTool(a: Armor): string {
  if (/padded/i.test(a.name)) return "Weaver's Tools";
  if (/leather|hide/i.test(a.name)) return "Leatherworker's Tools";
  return "Smith's Tools";
}

/** Every recipe that doesn't depend on who's crafting: weapons, armour, gear, tools, ammunition. Potions are Alchemy designs
 * (rules/potionTemplates.ts). */
export function baseRecipes(): Recipe[] {
  const weapons = Object.values(SRD_WEAPONS).map(w => new Weapon(w));
  return [
    ...weapons.map(w => recipe("equipment", w, weaponTool(w), [w.properties.includes("ammunition") ? "bowyer" : "smithy"])),
    ...Object.values(SRD_ARMOR).map(a => new Armor(a)).map(a => recipe("equipment", a, armorTool(a), ["armourer"])),
    recipe("equipment", new Torch(), "Carpenter's Tools", ["general-store"]),
    ...TOOL_NAMES.map(t => recipe("equipment", toolItem(t), "Tinker's Tools", ["general-store"])),
    ...[new Arrow(), new Bolt(), new Needle()].map(a => recipe("consumables", a, "Woodcarver's Tools", ["bowyer"])),
    ...[new SlingBullet(), new FirearmBullet()].map(a => recipe("consumables", a, "Smith's Tools", ["bowyer"])),
    ...specialAmmo().map(a => ({ ...recipe("consumables", a, ammoTool(a.usableBySlug), ["bowyer"]), extraTool: ALCHEMISTS_SUPPLIES, source: "homebrew" as const })),
    recipe("consumables", new HealersKit(), "Herbalism Kit", ["general-store"]),
    recipe("consumables", new Lockpick(), "Tinker's Tools", ["general-store"]),
    recipe("consumables", new TrapDisarmKit(), "Tinker's Tools", ["general-store"]),
    recipe("consumables", new ItemClass(foodItem("rations")), "Cook's Utensils", ["general-store"]),
  ];
}

const ALCHEMISTS_SUPPLIES = "Alchemist's Supplies";

/** Whether `recipe` is offered with these content sources on. */
export const recipeEnabled = (recipe: Pick<Recipe, "source">, enabled: ReadonlySet<SourceId>) => !recipe.source || enabled.has(recipe.source);

/** 2024 PHB, scribing a Spell Scroll: days and gp by spell level (cantrip first). */
export const SCRIBE_TABLE: readonly [days: number, gp: number][] = [
  [1, 15], [1, 25], [3, 100], [5, 150], [10, 1000], [25, 1500], [40, 10000], [50, 12500], [60, 15000], [120, 50000],
];

export function scrollRecipe(spell: Pick<Spell, "name" | "level" | "classes" | "castingTime">): Recipe {
  const [days, gp] = SCRIBE_TABLE[Math.max(0, Math.min(9, spell.level))]!;
  const item = spellScroll(spell);
  return { id: item.id, tab: "scrolls", name: item.name, tool: CALLIGRAPHERS_SUPPLIES, trades: ["bookseller"], costGp: gp, hours: days * 8, spell: spell.name, make: () => ({ ...item }) };
}

const proficientIn = (char: Pick<Character, "skillProficiencies" | "background">, skill: string) =>
  char.skillProficiencies.includes(skill) || (BACKGROUND_SKILLS[char.background] ?? []).includes(skill);

/** Why this character can't take up `recipe`, or null: the tool carried, proficiency with it, and for a scroll Arcana and
 * the spell prepared. */
export function craftBlocker(char: Pick<Character, "class" | "background" | "toolProficiencies" | "inventory" | "skillProficiencies" | "spells">, recipe: Recipe): string | null {
  if (!(char.inventory ?? []).some(i => i.name === recipe.tool)) return `No ${recipe.tool}`;
  if (!toolProficient(char, recipe.tool)) return `Not proficient with ${recipe.tool}`;
  if (recipe.extraTool && !(char.inventory ?? []).some(i => i.name === recipe.extraTool)) return `No ${recipe.extraTool}`;
  if (recipe.extraTool && !toolProficient(char, recipe.extraTool)) return `Not proficient with ${recipe.extraTool}`;
  if (recipe.spell && !proficientIn(char, "Arcana")) return "Needs Arcana proficiency";
  if (recipe.spell && !(char.spells ?? []).includes(recipe.spell)) return `${recipe.spell} isn't prepared`;
  return null;
}

/** The project making `recipe` — waiting on its supplies. */
export const craftProject = (id: string, recipe: Recipe): Project => ({
  id, kind: "craft", label: recipe.name, hoursDone: 0, hoursNeeded: recipe.hours, item: recipe.make(),
  trades: recipe.trades, costGp: recipe.costGp, supplied: false, ...(recipe.spell ? { spell: recipe.spell } : {}),
});

/** Whether a project can take hours now: a copy always, a craft once its supplies are bought. */
export const workable = (p: Project) => p.kind === "learn" || !!p.supplied;
