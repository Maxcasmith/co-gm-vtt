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
  | { kind: "rune"; tag: RuneTag }
  /** Drunk (Alchemy, rules/potions.ts): its instant parts happen then, its lasting ones for its duration. */
  | { kind: "potion" };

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
  /** `damageType` "All" (a potion's only — Invulnerability): every type. */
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
  // Potion-only parts (POTION_PARTS). `drink` and `cure` happen when it's drunk; the rest last for its duration.
  /** What drinking does to the drinker at once: heals, temporary HP, or — a poison — damage and a condition (save at its DC). */
  | { kind: "drink"; effect: ItemEffect }
  /** Ends these conditions on the drinker (Antidote, Elixir of Health). */
  | { kind: "cure"; conditions: ItemCondition[] }
  /** A die added to every attack roll and saving throw (Bless — Heroism). */
  | { kind: "rollBonus"; die: 4 | 6 | 8 }
  /** Advantage on ability checks with one ability (Climbing's Strength). */
  | { kind: "advantage"; ability: AbilityKey }
  /** AC can't be lower than this (Barkskin). */
  | { kind: "acFloor"; ac: number }
  | { kind: "initiative"; amount: number }
  | { kind: "invisible" }
  /** A climb, swim or fly Speed equal to your Speed. */
  | { kind: "movement"; mode: (typeof POTION_MOVES)[number] }
  | { kind: "darkvision"; ft: number }
  | { kind: "waterBreathing" }
  /** Understands every spoken language, and is understood (Tongues) — characterLanguages reads it. */
  | { kind: "tongues" }
  /** The ability's score becomes this, unless it's higher already (Giant Strength). */
  | { kind: "abilityScore"; ability: AbilityKey; score: number }
  /** Only someone proficient with this (a skill, tool or "wind instruments"), or of this class, can use it. */
  | { kind: "requires"; proficiency?: string; className?: string };
export type ItemPartKind = ItemPart["kind"];

export const POTION_MOVES = ["climb", "swim", "fly"] as const;
/** What a potion may carry — what's drunk, never worn: no charges, attunement, triggers or powers. */
export const POTION_PARTS: readonly ItemPartKind[] = [
  "drink", "cure", "resistance", "immunity", "speed", "light", "bonus", "rollBonus", "advantage", "acFloor", "initiative",
  "invisible", "movement", "darkvision", "waterBreathing", "abilityScore", "narrative",
];
/** Potion parts a wondrous item can't take — everything but these shared ones (darkvision: Goggles of Night). */
const POTION_ONLY: readonly ItemPartKind[] = POTION_PARTS.filter(k => !["resistance", "immunity", "speed", "light", "bonus", "narrative", "darkvision"].includes(k));
/** Potion parts that happen when it's drunk; every other one lasts for the potion's duration. */
export const INSTANT_POTION_PARTS: readonly ItemPartKind[] = ["drink", "cure"];
/** A potion's lasting effects — the Alchemy tab's one "Effect" part, its select switching between them. */
export const LASTING_POTION_PARTS: readonly ItemPartKind[] = POTION_PARTS.filter(k => !INSTANT_POTION_PARTS.includes(k) && k !== "narrative");
/** Parts no engine system plays yet — the DM does, from the drinker's summary (laterbase "Potion effects with no engine"). */
export const DM_POTION_PARTS: readonly ItemPartKind[] = ["movement", "darkvision", "waterBreathing", "abilityScore", "narrative"];
export const POTION_DURATIONS = ["1min", "10min", "1h", "longRest"] as const;
export type PotionDuration = (typeof POTION_DURATIONS)[number];
export const POTION_DURATION_LABELS: Record<PotionDuration, string> = { "1min": "1 minute", "10min": "10 minutes", "1h": "1 hour", longRest: "Until a Long Rest (elixir)" };
export const POTION_DURATION_SECS: Record<Exclude<PotionDuration, "longRest">, number> = { "1min": 60, "10min": 600, "1h": 3600 };

/** What each kind of rune may carry — never a +N (Legend gives that), a holding space or a story power. */
export const RUNE_PARTS: Record<RuneTag, readonly ItemPartKind[]> = {
  offensive: ["onHit", "light", "speed", "trigger", "power", "castSpell", "attunement", "requires"],
  defensive: ["ward", "resistance", "immunity", "speed", "retaliate", "trigger", "power", "castSpell", "attunement", "requires"],
};
/** When each kind of rune's triggers may fire. */
export const RUNE_TRIGGERS: Record<RuneTag, readonly ItemTrigger[]> = { offensive: ["onKill"], defensive: ["turnStart", "onDown"] };
/** Whether a part fits this base: anything on a wondrous item, a rune only what its kind carries. */
export function partAllowed(base: ItemBase, p: Pick<ItemPart, "kind"> & { when?: ItemTrigger; to?: string }): boolean {
  if (base.kind === "potion") return POTION_PARTS.includes(p.kind) && (p.kind !== "bonus" || p.to !== "attack");
  if (base.kind !== "rune") return p.kind !== "ward" && !POTION_ONLY.includes(p.kind);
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
  /** A potion's: how long its lasting parts last once drunk (1 hour when unset). */
  duration?: PotionDuration;
}

/** A poison on a weapon or ammunition (rules/poisonCoating.ts): what its first hit does to the creature hit. */
export interface Coating {
  name: string;
  /** Damage, and a condition behind a save at `dc` — the poison's drink effect, landing on whoever is hit. */
  effect: ItemEffect;
  dc: number;
  /** 2024 Basic Poison: it keeps for a minute. */
  expiresAtSecs: number;
}

/** A potion working on its drinker (Character.activePotions): until `expiresAtSecs` on the world clock, or a Long Rest. */
export interface ActivePotion {
  id: string;
  name: string;
  design: ItemDesign;
  expiresAtSecs?: number;
  untilLongRest?: boolean;
  /** Conditions it laid that end with it (Invisible, Flying, a poison's Poisoned). */
  conditions?: string[];
  /** A spell's lasting effect (Fly, Darkvision): its caster and spell, so their concentration ending ends it. */
  from?: { casterId: string; spell: string };
}
