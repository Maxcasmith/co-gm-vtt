// Tools as items (2024 PHB prices and weights). Proficiency is still its own thing (rules/srd.ts toolProficient): carrying
// a set lets you use it only if you're also proficient. Crafting needs both (rules/crafting.ts).
import { Item } from "./items.ts";

const TOOLS_TABLE: [name: string, gp: number, lb: number][] = [
  ["Alchemist's Supplies", 50, 8], ["Brewer's Supplies", 20, 9], ["Calligrapher's Supplies", 10, 5], ["Carpenter's Tools", 8, 6],
  ["Cartographer's Tools", 15, 6], ["Cobbler's Tools", 5, 5], ["Cook's Utensils", 1, 8], ["Glassblower's Tools", 30, 5],
  ["Jeweler's Tools", 25, 2], ["Leatherworker's Tools", 5, 5], ["Mason's Tools", 10, 8], ["Painter's Supplies", 10, 5],
  ["Potter's Tools", 10, 3], ["Smith's Tools", 20, 8], ["Tinker's Tools", 50, 10], ["Weaver's Tools", 1, 5],
  ["Woodcarver's Tools", 1, 5], ["Disguise Kit", 25, 3], ["Forgery Kit", 15, 5], ["Herbalism Kit", 5, 3],
  ["Navigator's Tools", 25, 2], ["Poisoner's Kit", 50, 2], ["Thieves' Tools", 25, 1],
];

export const TOOL_NAMES: readonly string[] = TOOLS_TABLE.map(([name]) => name);

/** A fresh set of `name` (one of TOOL_NAMES), its catalog id the name's slug. */
export function toolItem(name: string): Item {
  const [, gp, lb] = TOOLS_TABLE.find(([n]) => n === name) ?? [name, 0, 5];
  return new Item({ id: name.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-"), name, type: "item", description: `A set of ${name}.`, quantity: 1, cost: gp, weight: lb });
}

/** Our own tool (homebrew, not the PHB's): carving runes. Kept out of TOOL_NAMES, so no class or background offers it;
 * Arcana proficiency counts as proficiency with it (rules/srd.ts toolProficient). A Mystic sells it. */
export const RUNECARVERS_TOOLS = "Runecarver's Tools";
export const runecarversTools = (): Item =>
  new Item({ id: "runecarvers-tools", name: RUNECARVERS_TOOLS, type: "item", description: "Fine chisels and inks for cutting runes. Anyone trained in Arcana can use them.", quantity: 1, cost: 25, weight: 3 });

/** Every tool, one of each — what a general store stocks. */
export const toolItems = (): Item[] => TOOL_NAMES.map(toolItem);
