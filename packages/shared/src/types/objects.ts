import type { DungeonEntity, PropHeight } from "./dungeon.ts";

// Objects as targets, 2024 DMG "Objects": Armor Class by material, hit points by size. A prop on the
// map is an object that nobody wears or carries, so a flammable one catches fire when a fire spell
// that says so (Fire Bolt) hits it. Props carry only a name and a footprint, so the material is read
// off the name and the size off the footprint.

export type ObjectMaterial = "cloth" | "wood" | "glass" | "stone" | "metal";

/** DMG Object Armor Class table: cloth/paper/rope 11, crystal/glass/ice 13, wood/bone 15, stone 17, iron/steel 19. */
export const OBJECT_AC: Record<ObjectMaterial, number> = { cloth: 11, glass: 13, wood: 15, stone: 17, metal: 19 };

/** Words in a prop's name that say what it is made of. First material with a match wins; nothing matching is stone. */
const MATERIAL_WORDS: [ObjectMaterial, RegExp][] = [
  ["metal", /\b(steel|iron|metal|pipe|drum|truck|car|sedan|bus|generator|pump|compressor|locker|safe|cauldron|anvil|cage|grate|chain)\b/i],
  ["glass", /\b(glass|window|bottle|mirror|neon|lamp|lantern|jar|flask|vial)\b/i],
  ["cloth", /\b(rug|carpet|curtain|tapestry|banner|tent|hay|straw|sack|bedroll|cloth|canvas|rope|paper|book|scroll|poster|flag)\b/i],
  ["wood", /\b(wood|wooden|oak|pine|plank|crate|barrel|cask|table|chair|bench|stool|bed|shelf|shelves|bookcase|cabinet|desk|cart|wagon|beam|log|stump|fence|ladder|chest|coffin|trestle|booth|counter|pew|podium|stall)\b/i],
];

export function objectMaterial(entity: Pick<DungeonEntity, "name" | "material">): ObjectMaterial {
  return entity.material ?? MATERIAL_WORDS.find(([, re]) => re.test(entity.name))?.[0] ?? "stone";
}

/** DMG resilient-object hit points by size: Small 10, Medium 18, Large 27, Huge 36; a 1x1 prop is Small, 2-3 cells Medium, 4-8 Large, bigger Huge. */
function objectMaxHp(cells: number): number {
  return cells <= 1 ? 10 : cells <= 3 ? 18 : cells <= 8 ? 27 : 36;
}

export interface ObjectProfile {
  material: ObjectMaterial;
  ac: number;
  maxHp: number;
  /** Wood and cloth burn. */
  flammable: boolean;
}

export function objectProfile(entity: Pick<DungeonEntity, "name" | "material" | "width" | "height">): ObjectProfile {
  const material = objectMaterial(entity);
  return {
    material,
    ac: OBJECT_AC[material],
    maxHp: objectMaxHp((entity.width ?? 1) * (entity.height ?? 1)),
    flammable: material === "wood" || material === "cloth",
  };
}

/** Whether an entity is a prop a spell can target: a decorative object, not Tenser's Floating Disk or other followers. */
export function isTargetableObject(entity: Pick<DungeonEntity, "type" | "followsId">): boolean {
  return entity.type === "object" && !entity.followsId;
}

/** The 2024 Burning hazard: a burning creature or object takes 1d4 Fire damage at the start of each of its turns. */
export const BURNING_DICE = "1d4";
export const BURNING_TYPE = "Fire";

/** Words in a prop's name that say how much of a person it hides. First height with a match wins; nothing matching is `low`. */
const HEIGHT_WORDS: [PropHeight, RegExp][] = [
  ["flat", /\b(rug|carpet|mat|puddle|stain|rubble|debris|blood|bones?|remains|corpse|hay|straw|bedroll|trapdoor|hatch|drain|grate|pit|circle|sigil|rune|map|poster|sign|papers?|spill|slick|web|moss|ashes|embers|fire|campfire|brazier|torch|candle|lamp)\b/i],
  ["wall", /\b(portcullis|bars|railing|fence|lattice|screen|partition|barricade|stacked|stack|shelving|shelves|bookcases?|rack)\b/i],
  ["tall", /\b(statue|pillar|column|obelisk|wardrobe|armoire|cabinet|locker|tree|trunk|monolith|totem|machine|machinery|generator|truck|bus|ambulance|car|sedan|wagon|cart|tent|altar|throne|sarcophagus|coffin|fridge|refrigerator|vending|tank|boiler|furnace|forge|press)\b/i],
];

/** What an object hides: its authored coverHeight, else a guess from its name (waist-high furniture if nothing says otherwise). */
export function propCoverHeight(entity: Pick<DungeonEntity, "name" | "coverHeight">): PropHeight {
  return entity.coverHeight ?? HEIGHT_WORDS.find(([, re]) => re.test(entity.name))?.[0] ?? "low";
}
