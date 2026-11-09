// Magic items built from parts (Max, 2026-11-07) — the way a boss setback is commands: a base (what it is) and parts
// (what it does, when, and its limits). Points per part add up to a rarity, which sets price and crafting time
// (rules/magicItemPoints.ts). Passive parts feed the shared stat functions, triggers a fight-time broker hook, powers a
// one-off spell cast through the spell engine; narrative powers are the DM's to play.
// Weapons and armour aren't built here (Max, 2026-11-09): their magic is a rune (types/runes.ts), crafted loose and set
// into a Legend slot by a Mystic or by hand.
import type { AbilityKey } from "./character.ts";
import type { Condition } from "./conditions.ts";
import type { RuneTag } from "./runeDesigns.ts";

/** Wondrous forms and the tool that makes each (2024 PHB tool Craft lists, by material). */
export const WONDROUS_FORMS = {
  ring: "Jeweler's Tools", amulet: "Jeweler's Tools", circlet: "Jeweler's Tools",
  cloak: "Weaver's Tools", robe: "Weaver's Tools",
  boots: "Leatherworker's Tools", gloves: "Leatherworker's Tools", belt: "Leatherworker's Tools", bag: "Leatherworker's Tools",
  instrument: "Woodcarver's Tools", wand: "Woodcarver's Tools", staff: "Woodcarver's Tools", figure: "Woodcarver's Tools",
  trinket: "Tinker's Tools",
} as const;
export type WondrousForm = keyof typeof WONDROUS_FORMS;
/** The Form picker's headings, matching the character sheet: accessory slots, a worn slot of its own, a hand. */
export const WONDROUS_FORM_GROUPS: { label: string; forms: WondrousForm[] }[] = [
  { label: "Accessory", forms: ["ring", "amulet", "belt", "bag", "figure", "trinket"] },
  { label: "Worn", forms: ["circlet", "cloak", "robe", "gloves", "boots"] },
  { label: "Held", forms: ["wand", "staff", "instrument"] },
];
/** What each form covers, for the builder's picker. */
export const WONDROUS_FORM_LABELS: Record<WondrousForm, string> = {
  ring: "Ring", amulet: "Amulet or pendant", circlet: "Circlet or crown", cloak: "Cloak or cape", robe: "Robe or clothing",
  boots: "Boots", gloves: "Gloves or bracers", belt: "Belt", bag: "Bag or pouch", instrument: "Musical instrument",
  wand: "Wand or rod", staff: "Staff", figure: "Figure (doll, statuette, toy)", trinket: "Trinket or gadget",
};

export type ItemBase =
  | { kind: "wondrous"; form: WondrousForm }
  /** For a weapon (offensive) or armour and shields (defensive). */
  | { kind: "rune"; tag: RuneTag };

/** Conditions an item's effect may leave — the ones the engine plays out. */
export const ITEM_CONDITIONS = ["Blinded", "Charmed", "Deafened", "Frightened", "Poisoned", "Prone", "Restrained", "Stunned", "Paralyzed", "Incapacitated"] as const satisfies readonly Condition[];
export type ItemCondition = (typeof ITEM_CONDITIONS)[number];
export const ITEM_AREAS = ["sphere", "cone", "cube", "line"] as const;

/** What a power or trigger does — a spell's shape, so it's cast through the spell engine (api magicItems). */
export interface ItemEffect {
  target: "self" | "touch" | "ranged" | "area";
  /** ranged: how far; area: how far away its point may be (0 = from you). */
  rangeFt?: number;
  area?: { shape: (typeof ITEM_AREAS)[number]; sizeFt: number };
  /** A save against the item's DC; without one an attack-free effect simply happens. */
  save?: AbilityKey;
  damage?: { dice: string; type: string };
  condition?: ItemCondition;
  /** How long the condition lasts, in rounds (10 = a minute). */
  rounds?: number;
  /** The condition ends on a save at the end of each of its turns. */
  repeatSave?: boolean;
  heal?: string;
  tempHp?: string;
  /** Stabilizes a creature at 0 HP (Periapt of Wound Closure). */
  stabilize?: boolean;
}

export const ITEM_TRIGGERS = ["turnStart", "onDown", "onKill"] as const;
export type ItemTrigger = (typeof ITEM_TRIGGERS)[number];

export type ItemPart =
  /** +N to attack and damage (a weapon), AC (armour or worn), or every saving throw. */
  | { kind: "bonus"; to: "attack" | "ac" | "saves"; amount: 1 | 2 | 3 }
  | { kind: "resistance"; damageType: string }
  | { kind: "immunity"; condition: ItemCondition }
  | { kind: "speed"; ft: number }
  | { kind: "light"; ft: number }
  /** Extra damage on each of its wielder's weapon hits. */
  | { kind: "onHit"; dice: string; damageType: string }
  /** Damage of `damageType` its wearer takes cut by `dice` (a ward rune). */
  | { kind: "ward"; dice: string; damageType: string }
  /** Damage back at whoever hits its wearer in melee. */
  | { kind: "retaliate"; dice: string; damageType: string }
  | { kind: "trigger"; when: ItemTrigger; effect: ItemEffect }
  /** Used with an action or bonus action, `cost` charges a time. */
  | { kind: "power"; name: string; action: "action" | "bonusAction"; cost: number; effect: ItemEffect }
  /** Casts a spell at `level`, `cost` charges a time — the scroll path with a charge paying (no slot). */
  | { kind: "castSpell"; spell: string; level: number; cost: number }
  /** Holds more than it weighs (Bag of Holding): pounds of capacity. */
  | { kind: "container"; lb: number }
  /** What it does in the story — free text the DM plays out; tier 1 a curiosity, 2 useful, 3 remarkable. */
  | { kind: "narrative"; text: string; tier: 1 | 2 | 3 }
  | { kind: "attunement" }
  /** Only someone proficient with this (a skill, tool or "wind instruments"), or of this class, can use it. */
  | { kind: "requires"; proficiency?: string; className?: string };
export type ItemPartKind = ItemPart["kind"];

/** What each kind of rune may carry — never a +N (Legend gives that), a holding space or a story power. */
export const RUNE_PARTS: Record<RuneTag, readonly ItemPartKind[]> = {
  offensive: ["onHit", "light", "speed", "trigger", "power", "castSpell", "attunement", "requires"],
  defensive: ["ward", "resistance", "immunity", "speed", "retaliate", "trigger", "power", "castSpell", "attunement", "requires"],
};
/** When each kind of rune's triggers may fire. */
export const RUNE_TRIGGERS: Record<RuneTag, readonly ItemTrigger[]> = { offensive: ["onKill"], defensive: ["turnStart", "onDown"] };
/** Whether a part fits this base: anything on a wondrous item, a rune only what its kind carries. */
export function partAllowed(base: ItemBase, p: Pick<ItemPart, "kind"> & { when?: ItemTrigger }): boolean {
  if (base.kind !== "rune") return p.kind !== "ward";
  return RUNE_PARTS[base.tag].includes(p.kind) && (p.kind !== "trigger" || !p.when || RUNE_TRIGGERS[base.tag].includes(p.when));
}

export interface ItemCharges {
  max: number;
  /** When spent charges come back: at dawn (rolling `dice`, all when unset), or on a rest. */
  recharge: "dawn" | "short" | "long";
  dice?: string;
}

export interface ItemDesign {
  name: string;
  base: ItemBase;
  parts: ItemPart[];
  /** The charges its powers and spells draw on. */
  charges?: ItemCharges;
  /** Save DC of its effects: 13, 15, 17 or 19. */
  dc?: number;
  /** Look and feel, shown on the item. */
  description?: string;
}
