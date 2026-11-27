import type { SourceId } from "./contentSources.ts";
import type { AbilityKey } from "../types/character.ts";
import { FEATS } from "./feats.ts";
import type { ChoiceOption } from "./classes/common.ts";
import { DRACONIC_ANCESTRIES } from "../types/characterTraits.ts";
import { RUNECARVERS_TOOLS } from "../types/toolCatalog.ts";

// Game content lists and pickers shared by the client (creation, level-up screen) and the server
// (level-up validation). Content outside SRD 5.2.1 stays fully defined (existing characters keep
// working) but is hidden from every picker a player can reach unless the API runs with
// Admin → Content Sources — see playable().

export const SPECIES = [
  "Aasimar",
  "Dragonborn",
  "Dwarf",
  "Elf",
  "Gnome",
  "Goliath",
  "Halfling",
  "Human",
  "Orc",
  "Tiefling",
];

/** Each species' lineages (2024 PHB), where it has any. Dragonborn's pick a draconic family; the colour is DRACONIC_ANCESTRIES. */
export const SPECIES_SUBSPECIES: Record<string, string[]> = {
  Dragonborn: ["Chromatic", "Gem", "Metallic"],
  Elf: ["Drow", "High Elf", "Wood Elf"],
  Gnome: ["Forest Gnome", "Rock Gnome"],
  Tiefling: ["Abyssal", "Chthonic", "Infernal"],
};

export const BACKGROUNDS = [
  "Acolyte",
  "Artisan",
  "Charlatan",
  "Criminal",
  "Entertainer",
  "Farmer",
  "Guard",
  "Guide",
  "Hermit",
  "Merchant",
  "Noble",
  "Sage",
  "Sailor",
  "Scribe",
  "Soldier",
  "Wayfarer",
];

/** Our own material (the "homebrew" content source) — listed apart from the 2024 PHB lists so pickers can group it under "Homebrew". */
export const HOMEBREW_BACKGROUNDS = ["Lycanthrope", "Witch Hunter"];
export const HOMEBREW_ORIGIN_FEATS = ["Cursed Blood", "Spellbreaker"];
export const HOMEBREW_CLASSES = ["Witch"];

export const CLASSES = [
  "Artificer",
  "Barbarian",
  "Bard",
  "Cleric",
  "Druid",
  "Fighter",
  "Monk",
  "Paladin",
  "Ranger",
  "Rogue",
  "Sorcerer",
  "Warlock",
  "Wizard",
];

// Content outside SRD 5.2.1 stays fully defined (existing characters keep working) but every picker a player can reach
// — creation tiles/selects and the level-up multiclass list — offers only enabled content sources (contentSources.ts,
// Admin → Content Sources). Anything not listed below is SRD.
const CLASS_SOURCES: Record<string, SourceId> = { Artificer: "efa" };
const SPECIES_SOURCES: Record<string, SourceId> = { Aasimar: "phb24" };
const SUBSPECIES_SOURCES: Record<string, SourceId> = { Gem: "ftd" };
const SRD_BACKGROUNDS = ["Acolyte", "Criminal", "Sage", "Soldier"];
const SRD_ORIGIN_FEATS = [
  "Alert",
  "Magic Initiate (Cleric)",
  "Magic Initiate (Druid)",
  "Magic Initiate (Wizard)",
  "Savage Attacker",
  "Skilled",
];
/** False for a species or lineage outside SRD 5.2.1 — the admin pages badge these so the essentials stand out. */
export const isSrdPeople = (name: string) => !SPECIES_SOURCES[name] && !SUBSPECIES_SOURCES[name];

/** What a player may pick with these content sources on: every list filtered to its enabled sources. */
export function playable(enabled: ReadonlySet<SourceId>) {
  const on = (source: SourceId) => enabled.has(source);
  return {
    classes: CLASSES.filter((c) => on(CLASS_SOURCES[c] ?? "srd")),
    species: SPECIES.filter((s) => on(SPECIES_SOURCES[s] ?? "srd")),
    subspecies: Object.fromEntries(Object.entries(SPECIES_SUBSPECIES).map(([s, subs]) => [s, subs.filter((x) => on(SUBSPECIES_SOURCES[x] ?? "srd"))])),
    backgrounds: BACKGROUNDS.filter((b) => on(SRD_BACKGROUNDS.includes(b) ? "srd" : "phb24")),
    originFeats: ORIGIN_FEATS.filter((f) => on(SRD_ORIGIN_FEATS.includes(f) ? "srd" : "phb24")),
    homebrewBackgrounds: on("homebrew") ? HOMEBREW_BACKGROUNDS : [],
    homebrewOriginFeats: on("homebrew") ? HOMEBREW_ORIGIN_FEATS : [],
    fightingStyles: FIGHTING_STYLES.filter((f) => on(f.source)),
    feats: FEATS.filter((f) => on(f.source)),
  };
}

export const ORIGIN_FEATS = [
  "Alert",
  "Crafter",
  "Healer",
  "Lucky",
  "Magic Initiate (Cleric)",
  "Magic Initiate (Druid)",
  "Magic Initiate (Wizard)",
  "Musician",
  "Savage Attacker",
  "Skilled",
  "Tavern Brawler",
  "Tough",
];

/** 2024 PHB multiclass prerequisites — the ability score(s) needed in a class you don't already have levels in before you can take your first level in it. 'all' = every listed stat needs 13+, 'any' = just one of them (Fighter's Str-or-Dex). No prereq is checked against classes you already have levels in — only the new one. */
export const MULTICLASS_PREREQS: Record<
  string,
  { stats: AbilityKey[]; mode: "all" | "any" }
> = {
  Artificer: { stats: ["int"], mode: "all" },
  Barbarian: { stats: ["str"], mode: "all" },
  Bard: { stats: ["cha"], mode: "all" },
  Cleric: { stats: ["wis"], mode: "all" },
  Druid: { stats: ["wis"], mode: "all" },
  Fighter: { stats: ["str", "dex"], mode: "any" },
  Monk: { stats: ["dex", "wis"], mode: "all" },
  Paladin: { stats: ["str", "cha"], mode: "all" },
  Ranger: { stats: ["dex", "wis"], mode: "all" },
  Rogue: { stats: ["dex"], mode: "all" },
  Sorcerer: { stats: ["cha"], mode: "all" },
  Warlock: { stats: ["cha"], mode: "all" },
  Wizard: { stats: ["int"], mode: "all" },
};

export function meetsMulticlassPrereq(
  className: string,
  stats: Record<AbilityKey, number>,
): boolean {
  const req = MULTICLASS_PREREQS[className];
  if (!req) return true;
  const scores = req.stats.map((s) => stats[s]);
  return req.mode === "any"
    ? scores.some((v) => v >= 13)
    : scores.every((v) => v >= 13);
}

// ── Fighting Styles (Fighter level 1 choice; the Fighting Style feat category) ──
// 2024 PHB Fighting Style feats, by content source (SRD 5.2.1 or the PHB beyond it — playable()). Dueling/Protection/Blind Fighting/... have no mechanics yet — wired per class later.

export interface FightingStyle {
  name: string;
  description: string;
  source: SourceId;
}

export const FIGHTING_STYLES: FightingStyle[] = [
  {
    name: "Archery",
    source: "srd",
    description:
      "You gain a +2 bonus to attack rolls you make with Ranged weapons.",
  },
  {
    name: "Defense",
    source: "srd",
    description:
      "While you are wearing Armor, you gain a +1 bonus to Armor Class.",
  },
  {
    name: "Dueling",
    source: "phb24",
    description:
      "While you are wielding a Melee weapon in one hand and no other weapons, you gain a +2 bonus to damage rolls with that weapon.",
  },
  {
    name: "Great Weapon Fighting",
    source: "srd",
    description:
      "When you roll damage for an attack you make with a Melee weapon that you are holding with two hands, you can treat any 1 or 2 on a damage die as a 3. The weapon must have the Two-Handed or Versatile property to gain this benefit.",
  },
  {
    name: "Protection",
    source: "phb24",
    description:
      "When a creature you can see attacks a target other than you that is within 5 feet of you, you can take a Reaction to impose Disadvantage on the attack roll. You must be wielding a Shield.",
  },
  {
    name: "Two-Weapon Fighting",
    source: "srd",
    description:
      "When you engage in Two-Weapon Fighting, you can add your ability modifier to the damage of the second attack.",
  },
  {
    name: "Blind Fighting",
    source: "phb24",
    description: "You have Blindsight with a range of 10 feet.",
  },
  {
    name: "Interception",
    source: "phb24",
    description:
      "When a creature you can see hits another creature within 5 feet of you, you can take a Reaction to reduce the damage by 1d10 + your Proficiency Bonus. You must be holding a Shield or a Simple or Martial weapon.",
  },
  {
    name: "Thrown Weapon Fighting",
    source: "phb24",
    description:
      "When you hit with a ranged attack using a weapon that has the Thrown property, you gain a +2 bonus to the damage roll, and you can draw the weapon as part of the attack.",
  },
  {
    name: "Unarmed Fighting",
    source: "phb24",
    description:
      "Your Unarmed Strikes deal 1d6 + Strength modifier Bludgeoning damage (1d8 if you have no weapon or Shield in hand), and at the start of each of your turns you can deal 1d4 Bludgeoning damage to one creature Grappled by you.",
  },
];

// ── Eldritch Invocations (Warlock level 1 choice, choose 1) ──────────────────
// The 2024 PHB's full invocation list. Only the five with no prerequisite are choosable at level
// 1; the rest carry a `prerequisite` and are hidden at creation (ClassFeaturesTab).
// None of the gated ones have mechanics yet — they'll matter once level-up grants invocations.
// Mechanics: Eldritch Mind (rollSave), Armor of Shadows / Pact of the Chain (INVOCATION_SPELLS,
// PACT_FAMILIAR_FORMS, combat:familiar:attack), Pact of the Tome (SpellsTab's tome pool), Pact of
// the Blade (isPactWeapon, combat:pact:bond).

export interface Invocation {
  name: string;
  description: string;
  /** 2024 PHB prerequisite — a Warlock level, another invocation, and/or a free-text condition. Unset = none. */
  prerequisite?: { level?: number; invocation?: string; note?: string };
}

/** "Level 5+ Warlock, Pact of the Blade" — the prerequisite as the PHB prints it. */
export function invocationPrerequisiteText(
  inv: Invocation,
): string | undefined {
  const p = inv.prerequisite;
  if (!p) return undefined;
  return [p.level && `Level ${p.level}+ Warlock`, p.invocation, p.note]
    .filter(Boolean)
    .join(", ");
}

/** Whether a Warlock of `level` with `invocations` meets inv's prerequisite. A `note` (e.g. "a damaging Warlock cantrip") isn't checked — it only ever rides alongside a level gate. */
export function invocationPrerequisiteMet(
  inv: Invocation,
  level: number,
  invocations: readonly string[],
): boolean {
  const p = inv.prerequisite;
  return (
    !p ||
    ((p.level ?? 0) <= level &&
      (!p.invocation || invocations.includes(p.invocation)))
  );
}

export const ELDRITCH_INVOCATIONS: Invocation[] = [
  {
    name: "Armor of Shadows",
    description:
      "You can cast Mage Armor on yourself without expending a spell slot.",
  },
  {
    name: "Eldritch Mind",
    description:
      "You have Advantage on Constitution saving throws that you make to maintain Concentration.",
  },
  {
    name: "Pact of the Blade",
    description:
      "As a Bonus Action, you can conjure a pact weapon in your hand — a Simple or Martial Melee weapon of your choice with which you bond — or create a bond with a magic weapon you touch. Until the bond ends, you have proficiency with the weapon, and you can use it as a Spellcasting Focus. Whenever you attack with the bonded weapon, you can use your Charisma modifier for the attack and damage rolls instead of Strength or Dexterity, and you can make it deal Necrotic, Psychic, or Radiant damage instead of its normal type. The bond ends if you use this Bonus Action again, if you're more than 5 feet from the weapon for 1 minute or more, or if you die.",
  },
  {
    name: "Pact of the Chain",
    description:
      "You learn the Find Familiar spell and can cast it as a Magic action without expending a spell slot. Your familiar can take a normal form or a special one: Imp, Pseudodragon, Quasit, Skeleton, Slaad Tadpole, Sphinx of Wonder, Sprite, or Venomous Snake. When you take the Attack action, you can forgo one of your own attacks to let your familiar make one attack with its Reaction.",
  },
  {
    name: "Pact of the Tome",
    description:
      "A Book of Shadows appears in your hand at the end of a Short or Long Rest. Choose three cantrips and two level 1 spells with the Ritual tag from any class's spell list — while the book is on your person, you have them prepared as Warlock spells. You can also use the book as a Spellcasting Focus.",
  },
  // ── Gated behind Warlock level 2+ or another invocation — shown at creation, but disabled ──
  {
    name: "Agonizing Blast",
    prerequisite: { level: 2, note: "a Warlock cantrip that deals damage" },
    description:
      "Choose one of your known Warlock cantrips that deals damage. You can add your Charisma modifier to that spell's damage rolls. You can gain this invocation more than once, choosing a different eligible cantrip each time.",
  },
  {
    name: "Devil's Sight",
    prerequisite: { level: 2 },
    description:
      "You can see normally in Dim Light and Darkness — both magical and nonmagical — within 120 feet of yourself.",
  },
  {
    name: "Eldritch Spear",
    prerequisite: { level: 2, note: "a Warlock cantrip that deals damage" },
    description:
      "Choose one of your known Warlock cantrips that deals damage and has a range of 10+ feet. When you cast that spell, its range increases by a number of feet equal to 30 times your Warlock level. You can gain this invocation more than once, choosing a different eligible cantrip each time.",
  },
  {
    name: "Fiendish Vigor",
    prerequisite: { level: 2 },
    description:
      "You can cast False Life on yourself without expending a spell slot. When you cast it with this feature, you don't roll the die for the Temporary Hit Points; you automatically get the highest number on the die.",
  },
  {
    name: "Lessons of the First Ones",
    prerequisite: { level: 2 },
    description:
      "You have received knowledge from an elder entity of the multiverse, allowing you to gain one Origin feat of your choice. You can gain this invocation more than once, choosing a different Origin feat each time.",
  },
  {
    name: "Mask of Many Faces",
    prerequisite: { level: 2 },
    description: "You can cast Disguise Self without expending a spell slot.",
  },
  {
    name: "Misty Visions",
    prerequisite: { level: 2 },
    description: "You can cast Silent Image without expending a spell slot.",
  },
  {
    name: "Otherworldly Leap",
    prerequisite: { level: 2 },
    description:
      "You can cast Jump on yourself without expending a spell slot.",
  },
  {
    name: "Repelling Blast",
    prerequisite: {
      level: 2,
      note: "a Warlock cantrip that deals damage via an attack roll",
    },
    description:
      "Choose one of your known Warlock cantrips that requires an attack roll. When you hit a Large or smaller creature with that cantrip, you can push the creature up to 10 feet straight away from you. You can gain this invocation more than once, choosing a different eligible cantrip each time.",
  },
  {
    name: "Ascendant Step",
    prerequisite: { level: 5 },
    description:
      "You can cast Levitate on yourself without expending a spell slot.",
  },
  {
    name: "Eldritch Smite",
    prerequisite: { level: 5, invocation: "Pact of the Blade" },
    description:
      "Once per turn when you hit a creature with your pact weapon, you can expend a Pact Magic spell slot to deal an extra 1d8 Force damage to the target, plus another 1d8 per level of the spell slot, and you can give the target the Prone condition if it is Huge or smaller.",
  },
  {
    name: "Gaze of Two Minds",
    prerequisite: { level: 5 },
    description:
      "You can use a Bonus Action to touch a willing creature and perceive through its senses until the end of your next turn. As long as the creature is on the same plane of existence as you, you can take a Bonus Action on subsequent turns to maintain this connection. While perceiving through the other creature's senses, you benefit from any special senses it has, and you can cast spells as if you were in your space or the other creature's space if the two of you are within 60 feet of each other.",
  },
  {
    name: "Gift of the Depths",
    prerequisite: { level: 5 },
    description:
      "You can breathe underwater, and you gain a Swim Speed equal to your Speed. You can also cast Water Breathing once without expending a spell slot. You regain the ability to cast it in this way again when you finish a Long Rest.",
  },
  {
    name: "Investment of the Chain Master",
    prerequisite: { level: 5, invocation: "Pact of the Chain" },
    description:
      "Your familiar gains a Fly or Swim Speed of 40 feet, you can take a Bonus Action to command it to take the Attack action, its attacks can deal Necrotic or Radiant damage, it uses your spell save DC, and you can take a Reaction to grant it Resistance when it takes damage.",
  },
  {
    name: "Master of Myriad Forms",
    prerequisite: { level: 5 },
    description: "You can cast Alter Self without expending a spell slot.",
  },
  {
    name: "One with Shadows",
    prerequisite: { level: 5 },
    description:
      "While you're in an area of Dim Light or Darkness, you can cast Invisibility on yourself without expending a spell slot.",
  },
  {
    name: "Thirsting Blade",
    prerequisite: { level: 5, invocation: "Pact of the Blade" },
    description:
      "You gain the Extra Attack feature for your pact weapon only. With that feature, you can attack twice with the weapon instead of once when you take the Attack action on your turn.",
  },
  {
    name: "Whispers of the Grave",
    prerequisite: { level: 7 },
    description: "You can cast Speak with Dead without expending a spell slot.",
  },
  {
    name: "Gift of the Protectors",
    prerequisite: { level: 9, invocation: "Pact of the Tome" },
    description:
      "A new page appears in your Book of Shadows. With your permission, a creature can take an action to write its name on it (up to your Charisma modifier). When any creature whose name is on the page is reduced to 0 Hit Points but not killed outright, it magically drops to 1 Hit Point instead. Once triggered, it can't be used again until you finish a Long Rest.",
  },
  {
    name: "Lifedrinker",
    prerequisite: { level: 9, invocation: "Pact of the Blade" },
    description:
      "Once per turn when you hit a creature with your pact weapon, you can deal an extra 1d6 Necrotic, Psychic, or Radiant damage (your choice) to the creature, and you can expend one of your Hit Point Dice to roll it and regain Hit Points equal to the roll plus your Constitution modifier.",
  },
  {
    name: "Visions of Distant Realms",
    prerequisite: { level: 9 },
    description: "You can cast Arcane Eye without expending a spell slot.",
  },
  {
    name: "Devouring Blade",
    prerequisite: { level: 12, invocation: "Thirsting Blade" },
    description:
      "The Extra Attack of your Thirsting Blade invocation confers two extra attacks rather than one.",
  },
  {
    name: "Witch Sight",
    prerequisite: { level: 15 },
    description: "You have Truesight with a range of 30 feet.",
  },
];

// Pact of the Tome's Book of Shadows: any class's cantrips + level 1 Ritual spells, learned under
// the invocation's name (SpellsTab's tome pool). They're Warlock spells, so Charisma casts them.
/** XP needed to reach each level (index = level - 1: index 1 is the 300 XP for level 2). 2024 PHB. */
export const XP_THRESHOLDS = [
  0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000,
  120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000,
];

export const PACT_OF_THE_TOME = {
  label: "Pact of the Tome",
  cantrips: 3,
  spells: 2,
} as const;

// Skill proficiencies a class lets you pick at creation — empty skills array = any skill allowed.
export const CLASS_SKILLS: Record<string, { skills: string[]; count: number }> =
{
  Artificer: {
    count: 2,
    skills: [
      "Arcana",
      "History",
      "Investigation",
      "Medicine",
      "Nature",
      "Perception",
      "Sleight of Hand",
    ],
  },
  Barbarian: {
    count: 2,
    skills: [
      "Animal Handling",
      "Athletics",
      "Intimidation",
      "Nature",
      "Perception",
      "Survival",
    ],
  },
  Bard: { count: 3, skills: [] },
  Cleric: {
    count: 2,
    skills: ["History", "Insight", "Medicine", "Persuasion", "Religion"],
  },
  Druid: {
    count: 2,
    skills: [
      "Arcana",
      "Animal Handling",
      "Insight",
      "Medicine",
      "Nature",
      "Perception",
      "Religion",
      "Survival",
    ],
  },
  Fighter: {
    count: 2,
    skills: [
      "Acrobatics",
      "Animal Handling",
      "Athletics",
      "History",
      "Insight",
      "Intimidation",
      "Perception",
      "Survival",
    ],
  },
  Monk: {
    count: 2,
    skills: [
      "Acrobatics",
      "Athletics",
      "History",
      "Insight",
      "Religion",
      "Stealth",
    ],
  },
  Paladin: {
    count: 2,
    skills: [
      "Athletics",
      "Insight",
      "Intimidation",
      "Medicine",
      "Persuasion",
      "Religion",
    ],
  },
  Ranger: {
    count: 3,
    skills: [
      "Animal Handling",
      "Athletics",
      "Insight",
      "Investigation",
      "Nature",
      "Perception",
      "Stealth",
      "Survival",
    ],
  },
  Rogue: {
    count: 4,
    skills: [
      "Acrobatics",
      "Athletics",
      "Deception",
      "Insight",
      "Intimidation",
      "Investigation",
      "Perception",
      "Performance",
      "Persuasion",
      "Sleight of Hand",
      "Stealth",
    ],
  },
  Sorcerer: {
    count: 2,
    skills: [
      "Arcana",
      "Deception",
      "Insight",
      "Intimidation",
      "Persuasion",
      "Religion",
    ],
  },
  Warlock: {
    count: 2,
    skills: [
      "Arcana",
      "Deception",
      "History",
      "Intimidation",
      "Investigation",
      "Nature",
      "Religion",
    ],
  },
  Wizard: {
    count: 2,
    skills: [
      "Arcana",
      "History",
      "Insight",
      "Investigation",
      "Medicine",
      "Religion",
    ],
  },
};

// ── Divine Order / Primal Order (Cleric / Druid level 1 choice) ──────────────
// Only the mechanically-wired half of each description is asserted here (weapon/armor
// proficiency, the bonus cantrip) — see effectiveWeaponProfs/effectiveArmorTraining, creation's
// SpellsTab orderCantripBonus, and the Cleric/Druid level-1 choice a multiclass takes (cleric.ts, druid.ts).

export const DIVINE_ORDERS: ChoiceOption[] = [
  {
    name: "Protector",
    description:
      "You are trained for battle. You gain proficiency with Martial weapons and Heavy armor.",
  },
  {
    name: "Thaumaturge",
    description:
      "You know one extra cantrip from the Cleric spell list, on top of the cantrips granted by Spellcasting.",
  },
];

export const PRIMAL_ORDERS: ChoiceOption[] = [
  {
    name: "Magician",
    description:
      "You know one extra cantrip from the Druid spell list, on top of the cantrips granted by Spellcasting.",
  },
  {
    name: "Warden",
    description:
      "Trained for battle, you gain proficiency with Martial weapons.",
  },
];

// ── Tools (2024 PHB) ──────────────────────────────────────────────────────────

export interface Tool {
  name: string;
  kind: "ART" | "KIT" | "GAME" | "MUS";
}

const tools = (kind: Tool["kind"], names: string[]): Tool[] => names.map(name => ({ name, kind }));

export const ARTISANS_TOOLS = [
  "Alchemist's Supplies", "Brewer's Supplies", "Calligrapher's Supplies", "Carpenter's Tools",
  "Cartographer's Tools", "Cobbler's Tools", "Cook's Utensils", "Glassblower's Tools", "Jeweler's Tools",
  "Leatherworker's Tools", "Mason's Tools", "Painter's Supplies", "Potter's Tools", "Smith's Tools",
  "Tinker's Tools", "Weaver's Tools", "Woodcarver's Tools",
];
export const GAMING_SETS = ["Dice Set", "Dragonchess Set", "Playing Cards", "Three-Dragon Ante Set"];
export const MUSICAL_INSTRUMENTS = ["Bagpipes", "Drum", "Dulcimer", "Flute", "Horn", "Lute", "Lyre", "Pan Flute", "Shawm", "Viol"];

export const TOOLS: Tool[] = [
  ...tools("ART", ARTISANS_TOOLS),
  ...tools("KIT", ["Disguise Kit", "Forgery Kit", "Herbalism Kit", "Navigator's Tools", "Poisoner's Kit", "Thieves' Tools"]),
  ...tools("GAME", GAMING_SETS),
  ...tools("MUS", MUSICAL_INSTRUMENTS),
];

/** 2024 PHB background skill proficiencies — creation folds them into skillProficiencies; the server and sheet also read them for characters saved before that. */
export const BACKGROUND_SKILLS: Record<string, string[]> = {
  Acolyte: ["Insight", "Religion"],
  Artisan: ["Investigation", "Persuasion"],
  Charlatan: ["Deception", "Sleight of Hand"],
  Criminal: ["Sleight of Hand", "Stealth"],
  Entertainer: ["Acrobatics", "Performance"],
  Farmer: ["Animal Handling", "Nature"],
  Guard: ["Athletics", "Perception"],
  Guide: ["Athletics", "Survival"],
  Hermit: ["Medicine", "Religion"],
  Merchant: ["Animal Handling", "Persuasion"],
  Noble: ["History", "Persuasion"],
  Sage: ["Arcana", "History"],
  Sailor: ["Acrobatics", "Perception"],
  Scribe: ["Investigation", "Perception"],
  Soldier: ["Athletics", "Intimidation"],
  Wayfarer: ["Insight", "Stealth"],
};

/** A background's fixed tool. Backgrounds granting "one kind of" a category are in BACKGROUND_TOOL_CHOICE instead. */
export const BACKGROUND_TOOLS: Record<string, string> = {
  Acolyte: "Calligrapher's Supplies",
  Charlatan: "Forgery Kit",
  Criminal: "Thieves' Tools",
  Farmer: "Carpenter's Tools",
  Guide: "Cartographer's Tools",
  Hermit: "Herbalism Kit",
  Merchant: "Navigator's Tools",
  Sage: "Calligrapher's Supplies",
  Sailor: "Navigator's Tools",
  Scribe: "Calligrapher's Supplies",
  Wayfarer: "Thieves' Tools",
};

export const BACKGROUND_TOOL_CHOICE: Record<string, string[]> = {
  Artisan: ARTISANS_TOOLS,
  Entertainer: MUSICAL_INSTRUMENTS,
  Guard: GAMING_SETS,
  Noble: GAMING_SETS,
  Soldier: GAMING_SETS,
};

export const CLASS_TOOLS: Record<string, string[]> = {
  Artificer: ["Thieves' Tools", "Tinker's Tools"],
  Druid: ["Herbalism Kit"],
  Rogue: ["Thieves' Tools"],
};

export const CLASS_TOOL_CHOICE: Record<string, { tools: string[]; count: number }> = {
  Artificer: { tools: ARTISANS_TOOLS, count: 1 },
  Bard: { tools: MUSICAL_INSTRUMENTS, count: 3 },
  Monk: { tools: [...ARTISANS_TOOLS, ...MUSICAL_INSTRUMENTS], count: 1 },
};

/** Origin feats that grant picks — `skills`/`tools` omitted = none of that kind, empty = any. */
export const FEAT_PICKS: Record<string, { skills?: string[]; tools?: string[]; count: number }> = {
  Skilled: { skills: [], tools: [], count: 3 },
  Crafter: { tools: ARTISANS_TOOLS, count: 3 },
  Musician: { tools: MUSICAL_INSTRUMENTS, count: 3 },
};

/** Tools granted outright by background and class — tool name → what granted it. */
export function fixedTools(cls: string, background: string): Record<string, string> {
  return {
    ...Object.fromEntries((CLASS_TOOLS[cls] ?? []).map(t => [t, cls])),
    ...(BACKGROUND_TOOLS[background] ? { [BACKGROUND_TOOLS[background]!]: background } : {}),
  };
}

/** Proficient with a tool — picked at creation, or granted by class/background (covers characters saved before tools were tracked). */
export function toolProficient(char: { class: string; background: string; toolProficiencies?: string[] | undefined; skillProficiencies?: string[] | undefined }, tool: string): boolean {
  // Runecarver's Tools (homebrew, toolCatalog.ts): Arcana is the training.
  if (tool === RUNECARVERS_TOOLS) return !!char.skillProficiencies?.includes("Arcana") || (BACKGROUND_SKILLS[char.background] ?? []).includes("Arcana");
  return !!char.toolProficiencies?.includes(tool) || tool in fixedTools(char.class, char.background);
}

/**
 * The looks an NPC face set is drawn for within a species: its lineages, or for Dragonborn each dragon colour
 * (a red and a gold dragonborn look nothing alike). Empty for a species without lineages. `srd` false = badge it.
 */
export function faceLineages(species: string, enabled: ReadonlySet<SourceId>): { name: string; srd: boolean }[] {
  const subs = playable(enabled).subspecies[species] ?? [];
  return species === "Dragonborn"
    ? subs.flatMap((family) => Object.keys(DRACONIC_ANCESTRIES[family] ?? {}).map((name) => ({ name, srd: isSrdPeople(family) })))
    : subs.map((name) => ({ name, srd: isSrdPeople(name) }));
}

export interface BackgroundFeat {
  name: string;
  description: string;
}

// ── Origin Feats (Human Versatile + chooseable) ───────────────────────────────

export const ORIGIN_FEAT_DETAILS: Record<string, BackgroundFeat> = {
  Alert: {
    name: "Alert",
    description:
      "You can add your Proficiency Bonus to Initiative rolls. Immediately after you roll Initiative, you can swap it with a willing ally's in the same combat (neither of you can be Incapacitated).",
  },
  Crafter: {
    name: "Crafter",
    description:
      "You gain proficiency with three Artisan's Tools of your choice, receive a 20% discount when purchasing nonmagical items, and can craft one item from the Fast Crafting table when you finish a Long Rest (if you're proficient with the tool it requires). The item lasts until you finish another Long Rest, then falls apart.",
  },
  Healer: {
    name: "Healer",
    description:
      "As a Utilize action, expend a use of a Healer's Kit to tend a creature within 5 feet. That creature spends one of its Hit Point Dice, which you roll — it regains HP equal to the roll plus your Proficiency Bonus. Any die rolled to restore HP this way or with a spell can be rerolled once if it comes up 1.",
  },
  Lucky: {
    name: "Lucky",
    description:
      "You have a number of Luck Points equal to your Proficiency Bonus. Spend one when you roll a d20 for a D20 Test to give yourself Advantage on it, or when a creature makes an attack roll against you to impose Disadvantage on it. Luck Points refresh on a Long Rest.",
  },
  "Magic Initiate (Cleric)": {
    name: "Magic Initiate (Cleric)",
    description:
      "You learn two Cleric cantrips and one 1st-level Cleric spell, castable once per Long Rest without a spell slot. Wisdom is your spellcasting ability.",
  },
  "Magic Initiate (Druid)": {
    name: "Magic Initiate (Druid)",
    description:
      "You learn two Druid cantrips and one 1st-level Druid spell, castable once per Long Rest without a spell slot. Wisdom is your spellcasting ability.",
  },
  "Magic Initiate (Wizard)": {
    name: "Magic Initiate (Wizard)",
    description:
      "You learn two Wizard cantrips and one 1st-level Wizard spell, castable once per Long Rest without a spell slot. Intelligence is your spellcasting ability.",
  },
  Musician: {
    name: "Musician",
    description:
      "You gain proficiency with three Musical Instruments. As you finish a Short or Long Rest, you can play one and give Heroic Inspiration to a number of allies who hear it equal to your Proficiency Bonus.",
  },
  "Savage Attacker": {
    name: "Savage Attacker",
    description:
      "Once per turn when you hit with a weapon, roll the damage dice twice and use either total.",
  },
  Skilled: {
    name: "Skilled",
    description:
      "You gain proficiency in any combination of three skills or tools of your choice.",
  },
  Spellbreaker: {
    name: "Spellbreaker",
    description:
      "You gain a +1 bonus to saving throws against spell attacks and effects. (This also applies to rerolls)",
  },
  "Tavern Brawler": {
    name: "Tavern Brawler",
    description:
      "Your unarmed strikes deal 1d4 + STR bludgeoning damage instead of the normal amount, and the damage die can be rerolled once if it comes up 1. You're proficient with improvised weapons. Once per turn, when you hit with an unarmed strike as part of the Attack action, you can also push the target 5 feet away.",
  },
  "Cursed Blood": {
    name: "Cursed Blood",
    description:
      "You begin play afflicted with lycanthropy. In combat, while above half your Hit Points, you can take or drop your werewolf form as a Bonus Action and stay in control. When your Hit Points fall below half, the curse takes you: you change (if you hadn't), lose control and attack the closest creature you can see, enemy or ally. In werewolf form you resist nonmagical Bludgeoning, Piercing and Slashing damage, your AC is 10 + Con + Dex, you regain Hit Points equal to your Con modifier + your level at the start of each turn, and your claws attack with your Action and your Bonus Action (1d6 + Str or Dex Slashing, Vex mastery). The form drops at 0 Hit Points, when your Hit Points rise back to half or more after the curse took you, and when the fight ends. A hit from a silvered weapon stops you regaining Hit Points until the start of the attacker's next turn.",
  },
  Tough: {
    name: "Tough",
    description:
      "Your hit point maximum increases by 2 for every character level you have, and increases by 2 again each time you gain a level.",
  },
};
