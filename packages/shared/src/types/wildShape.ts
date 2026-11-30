import type { Character, CharacterStats } from "./character.ts";
import { classLevel, statMod } from "./character.ts";
import type { CreatureSize } from "./combat.ts";
import type { Item } from "./items.ts";

/**
 * A Beast form a Druid's Wild Shape can take (2024 PHB). Only what the shape swaps in: Str/Dex/Con, AC, Speed, size and
 * its attack — the druid keeps their own HP, Int/Wis/Cha, proficiencies and features.
 * ponytail: one attack per form, riders (a Wolf's Prone, a snake's grapple) left out; beast skill proficiencies not
 * granted. Add them when a player leans on a form's trick.
 */
export interface WildShapeForm {
  name: string;
  cr: number;
  size: CreatureSize;
  ac: number;
  /** The stat block's Hit Points — Polymorph's Temporary Hit Points (Wild Shape grants the Druid level instead). */
  hp: number;
  speedFt: number;
  fly?: true;
  str: number; dex: number; con: number;
  /** `bonus` is the stat block's to-hit; `dice` its damage dice before the ability modifier the engine adds. */
  attack: { name: string; bonus: number; dice: string; damageType: string };
}

const form = (name: string, hp: number, cr: number, size: CreatureSize, ac: number, speedFt: number, [str, dex, con]: [number, number, number], attack: WildShapeForm["attack"], fly?: true): WildShapeForm =>
  ({ name, hp, cr, size, ac, speedFt, str, dex, con, attack, ...(fly ? { fly } : {}) });

// SRD 5.2.1 Beasts with a land or Fly Speed (no swim-only forms): CR 1/4 at Druid 2, CR 1/2 from 4, CR 1 and flyers from 8.
// A flyer's `speedFt` is its Fly Speed — wearing it, the druid has the Flying condition (runtime/wildShape.ts).
export const WILD_SHAPE_FORMS: Record<string, WildShapeForm> = {
  Cat: form("Cat", 2, 0, "Tiny", 12, 40, [3, 15, 10], { name: "Scratch", bonus: 4, dice: "1d1", damageType: "Slashing" }),
  Mastiff: form("Mastiff", 5, 0.125, "Medium", 12, 40, [13, 14, 12], { name: "Bite", bonus: 3, dice: "1d6", damageType: "Piercing" }),
  Pony: form("Pony", 11, 0.125, "Medium", 10, 40, [15, 10, 13], { name: "Hooves", bonus: 4, dice: "1d4", damageType: "Bludgeoning" }),
  "Giant Crab": form("Giant Crab", 13, 0.125, "Medium", 15, 30, [13, 13, 11], { name: "Claw", bonus: 3, dice: "1d6", damageType: "Bludgeoning" }),
  Wolf: form("Wolf", 11, 0.25, "Medium", 12, 40, [14, 15, 12], { name: "Bite", bonus: 4, dice: "1d6", damageType: "Piercing" }),
  Boar: form("Boar", 13, 0.25, "Medium", 11, 40, [13, 11, 14], { name: "Gore", bonus: 3, dice: "1d6", damageType: "Piercing" }),
  Panther: form("Panther", 13, 0.25, "Medium", 13, 50, [14, 15, 10], { name: "Rend", bonus: 4, dice: "1d6", damageType: "Slashing" }),
  "Giant Badger": form("Giant Badger", 15, 0.25, "Medium", 13, 30, [13, 10, 15], { name: "Bite", bonus: 3, dice: "2d4", damageType: "Piercing" }),
  "Riding Horse": form("Riding Horse", 13, 0.25, "Large", 11, 60, [16, 13, 12], { name: "Hooves", bonus: 5, dice: "1d8", damageType: "Bludgeoning" }),
  Elk: form("Elk", 11, 0.25, "Large", 10, 50, [16, 10, 12], { name: "Ram", bonus: 5, dice: "1d6", damageType: "Bludgeoning" }),
  "Constrictor Snake": form("Constrictor Snake", 13, 0.25, "Large", 13, 30, [15, 14, 12], { name: "Bite", bonus: 4, dice: "1d6", damageType: "Piercing" }),
  // CR 1/2 — Druid 4+.
  Ape: form("Ape", 19, 0.5, "Medium", 12, 30, [16, 14, 14], { name: "Fist", bonus: 5, dice: "1d4", damageType: "Bludgeoning" }),
  "Black Bear": form("Black Bear", 19, 0.5, "Medium", 11, 30, [15, 12, 14], { name: "Rend", bonus: 4, dice: "1d6", damageType: "Slashing" }),
  Crocodile: form("Crocodile", 13, 0.5, "Large", 12, 20, [15, 10, 13], { name: "Bite", bonus: 4, dice: "1d8", damageType: "Piercing" }),
  "Giant Goat": form("Giant Goat", 19, 0.5, "Large", 11, 40, [17, 13, 12], { name: "Ram", bonus: 5, dice: "2d4", damageType: "Bludgeoning" }),
  Warhorse: form("Warhorse", 19, 0.5, "Large", 11, 60, [18, 12, 13], { name: "Hooves", bonus: 6, dice: "2d4", damageType: "Bludgeoning" }),
  // CR 1 — Druid 8+.
  "Brown Bear": form("Brown Bear", 22, 1, "Large", 11, 40, [17, 12, 15], { name: "Bite", bonus: 5, dice: "1d8", damageType: "Piercing" }),
  "Dire Wolf": form("Dire Wolf", 22, 1, "Large", 14, 50, [17, 15, 15], { name: "Bite", bonus: 5, dice: "1d10", damageType: "Piercing" }),
  "Giant Hyena": form("Giant Hyena", 45, 1, "Large", 12, 50, [16, 14, 14], { name: "Bite", bonus: 5, dice: "2d6", damageType: "Piercing" }),
  Lion: form("Lion", 22, 1, "Large", 12, 50, [17, 15, 13], { name: "Rend", bonus: 5, dice: "1d8", damageType: "Slashing" }),
  Tiger: form("Tiger", 30, 1, "Large", 13, 40, [17, 16, 14], { name: "Rend", bonus: 5, dice: "1d10", damageType: "Slashing" }),
  // Flyers — Druid 8+, any CR up to 1.
  Eagle: form("Eagle", 4, 0, "Small", 12, 60, [8, 15, 12], { name: "Talons", bonus: 4, dice: "1d4", damageType: "Slashing" }, true),
  Owl: form("Owl", 1, 0, "Tiny", 11, 60, [3, 13, 8], { name: "Talons", bonus: 3, dice: "1d1", damageType: "Slashing" }, true),
  "Giant Owl": form("Giant Owl", 19, 0.25, "Large", 12, 60, [13, 15, 12], { name: "Talons", bonus: 4, dice: "1d8", damageType: "Slashing" }, true),
  "Giant Eagle": form("Giant Eagle", 26, 1, "Large", 13, 80, [16, 17, 13], { name: "Rend", bonus: 5, dice: "1d8", damageType: "Slashing" }, true),
};

/** featureChoices key for the forms a druid knows. */
export const WILD_SHAPE_KEY = "Wild Shape";
/** The natural weapon the shape puts in hand. */
export const WILD_SHAPE_WEAPON_ID = "wild-shape-attack";

/** What the shape replaced on the sheet, put back when it ends. */
export interface WildShapeState {
  form: string;
  original: { str: number; dex: number; con: number; speed: number | undefined; mainHand: string | undefined };
}

/** 2024 PHB Beast Shapes: forms known 4/6/8 at 2/4/8, max CR 1/4, 1/2, 1 at 2/4/8, Fly Speed from 8. */
export function wildShapeLimits(druidLevel: number): { known: number; maxCr: number; fly: boolean } {
  return druidLevel >= 8 ? { known: 8, maxCr: 1, fly: true } : druidLevel >= 4 ? { known: 6, maxCr: 0.5, fly: false } : { known: 4, maxCr: 0.25, fly: false };
}

export function learnableWildShapeForms(character: Pick<Character, "class" | "level" | "classes">): WildShapeForm[] {
  const l = classLevel(character, "Druid");
  if (l < 2) return [];
  const lim = wildShapeLimits(l);
  return Object.values(WILD_SHAPE_FORMS).filter(f => f.cr <= lim.maxCr && (lim.fly || !f.fly));
}

/** The forms picked at level-up. A druid levelled before the pick existed has none recorded: every learnable form. */
export function knownWildShapeForms(character: Character): WildShapeForm[] {
  const learnable = learnableWildShapeForms(character);
  const picked = character.featureChoices?.[WILD_SHAPE_KEY];
  if (!picked?.length) return learnable;
  return picked.flatMap(n => learnable.filter(f => f.name === n)); // in pick order — the first is the default form
}

/** The form the character is in, if any. */
export function wildShapeForm(character: Pick<Character, "wildShape">): WildShapeForm | undefined {
  return character.wildShape ? WILD_SHAPE_FORMS[character.wildShape.form] : undefined;
}

/** The sheet in the form: the beast's Str/Dex/Con and Speed, its attack in hand. Undefined if the druid doesn't know it. */
export function enterWildShapePatch(character: Character, formName: string, anyForm = false): Pick<Character, "stats" | "speed" | "inventory" | "equipment" | "wildShape"> | undefined {
  const f = anyForm ? WILD_SHAPE_FORMS[formName] : knownWildShapeForms(character).find(k => k.name === formName); // anyForm: Polymorph's
  if (!f) return undefined;
  const base = character.wildShape ? leaveWildShapePatch(character) : character; // shaping again from a form starts from the real sheet
  const useDex = f.dex > f.str;
  const mod = statMod(useDex ? f.dex : f.str);
  const weapon = {
    id: WILD_SHAPE_WEAPON_ID, type: "weapon", name: `${f.name} ${f.attack.name}`, description: `Wild Shape (${f.name}).`, quantity: 1,
    damage: f.attack.dice, damageType: f.attack.damageType, attackBonus: f.attack.bonus - mod, range: 5, properties: ["natural"], isFinesse: useDex,
  } as unknown as Item;
  const stats: CharacterStats = { ...base.stats!, str: f.str, dex: f.dex, con: f.con };
  return {
    stats, speed: f.speedFt,
    inventory: [...(base.inventory ?? []).filter(i => i.id !== WILD_SHAPE_WEAPON_ID), weapon],
    equipment: { ...base.equipment, mainHand: WILD_SHAPE_WEAPON_ID },
    wildShape: { form: f.name, original: { str: base.stats!.str, dex: base.stats!.dex, con: base.stats!.con, speed: base.speed, mainHand: base.equipment?.mainHand } },
  };
}

/** The real sheet back: stats, Speed and main hand as they were, the natural weapon gone. */
export function leaveWildShapePatch(character: Character): Character {
  const ws = character.wildShape;
  if (!ws) return character;
  const { wildShape: _gone, ...rest } = character;
  return {
    ...rest,
    stats: { ...character.stats, str: ws.original.str, dex: ws.original.dex, con: ws.original.con },
    speed: ws.original.speed,
    inventory: (character.inventory ?? []).filter(i => i.id !== WILD_SHAPE_WEAPON_ID),
    equipment: { ...character.equipment, mainHand: ws.original.mainHand },
  } as Character;
}
