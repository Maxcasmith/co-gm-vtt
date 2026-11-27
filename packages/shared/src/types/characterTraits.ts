import type { Item, Weapon, Armor } from "./items.ts";
import { isWeapon, isArmor } from "./items.ts";
import { type AbilityKey, type Character, characterClasses, hasClassLevel, isPactWeapon } from './character.ts';
import { deadWandBlocker } from "./wandCores.ts";
import { wildShapeForm } from "./wildShape.ts";
import { werewolfAc } from "./werewolf.ts";
import { armorLegend, armorLegendTier } from "../rules/armorLegend.ts";
import { equippedShield } from "../rules/shields.ts";
import { hasFeature, hasFightingStyle } from "../rules/features.ts";
import { itemAcFloor, itemBonusLines, itemDarkvisionFt, itemLightFt, itemResistances } from "../rules/magicItemEffects.ts";

/**
 * Every passive perception-adjacent sense the canvas lighting pipeline needs to reason about —
 * darkvision is just the one kind with real data today. Blindsight/truesight/devilsSight/
 * tremorsense exist in the type so a future feature (monster stat blocks, invocation tracking,
 * ...) can grant them without another refactor; nothing in SPECIES_SENSES populates them yet.
 */
export type SenseKind =
  | "darkvision"
  | "blindsight"
  | "truesight"
  | "devilsSight"
  | "tremorsense";
export interface Sense {
  kind: SenseKind;
  rangeFt: number;
}

/** Species-granted senses (2024 PHB). Species not listed have none. Subspecies overrides (Drow's Superior Darkvision, 120ft) aren't tracked here yet — only species is read. Activated/limited-use senses (Dwarf's Stonecunning Tremorsense) stay character-sheet flavor text only, not modeled here — they're not passive/always-on like everything else in this table. */
export const SPECIES_SENSES: Record<string, Sense[]> = {
  Aasimar: [{ kind: "darkvision", rangeFt: 60 }],
  Dragonborn: [{ kind: "darkvision", rangeFt: 60 }],
  Dwarf: [{ kind: "darkvision", rangeFt: 120 }],
  Elf: [{ kind: "darkvision", rangeFt: 60 }],
  Gnome: [{ kind: "darkvision", rangeFt: 60 }],
  Orc: [{ kind: "darkvision", rangeFt: 120 }],
  Tiefling: [{ kind: "darkvision", rangeFt: 60 }],
};

export function getSenses(species: string): Sense[] {
  return SPECIES_SENSES[species] ?? [];
}

/** Every sense a character has now: their species', and darkvision from a worn item, a potion or a spell's lasting effect
 * (rules/magicItemEffects.ts). Senses of one kind don't add up — the longest range counts (2024 PHB). */
export function characterSenses(char: Pick<Character, "species" | "inventory" | "equipment" | "attuned" | "activePotions"> & Partial<Pick<Character, "class" | "level" | "classes" | "feats">>): Sense[] {
  const all = [
    ...getSenses(char.species),
    ...(itemDarkvisionFt(char) ? [{ kind: "darkvision" as const, rangeFt: itemDarkvisionFt(char) }] : []),
    // Ranger 18 Feral Senses: Blindsight 30 feet.
    ...(char.class && hasFeature(char as Pick<Character, "class" | "level" | "classes">, "Feral Senses") ? [{ kind: "blindsight" as const, rangeFt: 30 }] : []),
    // Epic Boon of Truesight: Truesight 60 feet.
    ...(char.feats?.includes("Boon of Truesight") ? [{ kind: "truesight" as const, rangeFt: 60 }] : []),
  ];
  const best = new Map<SenseKind, number>();
  for (const s of all) best.set(s.kind, Math.max(best.get(s.kind) ?? 0, s.rangeFt));
  return [...best].map(([kind, rangeFt]) => ({ kind, rangeFt }));
}

/** Dragonborn lineage → dragon → the damage type its Breath Weapon and Damage Resistance use. */
export const DRACONIC_ANCESTRIES: Record<string, Record<string, string>> = {
  Chromatic: {
    Black: "Acid",
    Blue: "Lightning",
    Green: "Poison",
    Red: "Fire",
    White: "Cold",
  },
  Gem: {
    Amethyst: "Force",
    Crystal: "Radiant",
    Emerald: "Psychic",
    Sapphire: "Thunder",
    Topaz: "Necrotic",
  },
  Metallic: {
    Brass: "Fire",
    Bronze: "Lightning",
    Copper: "Acid",
    Gold: "Fire",
    Silver: "Cold",
  },
};

export function draconicDamageType(
  character: Pick<Character, "species" | "subspecies" | "draconicAncestry">,
): string | undefined {
  if (
    character.species !== "Dragonborn" ||
    !character.subspecies ||
    !character.draconicAncestry
  )
    return undefined;
  return DRACONIC_ANCESTRIES[character.subspecies]?.[
    character.draconicAncestry
  ];
}

/** Species/lineage damage resistances (2024 PHB), keyed by species or lineage. Dragonborn's comes from draconicDamageType instead. */
/** Circle of the Land 10 Nature's Ward: the Resistance each land gives. */
export const NATURES_WARD: Record<string, string> = { Arid: "Fire", Polar: "Cold", Temperate: "Lightning", Tropical: "Poison" };

const SPECIES_RESISTANCES: Record<string, string[]> = {
  Aasimar: ["Necrotic", "Radiant"],
  Dwarf: ["Poison"],
  Abyssal: ["Poison"],
  Chthonic: ["Necrotic"],
  Infernal: ["Fire"],
};

/** 2024 PHB species traits granting Advantage on saves to avoid or end a specific condition. */
const SPECIES_CONDITION_SAVE_ADVANTAGE: Record<
  string,
  { trait: string; condition: string }
> = {
  Dwarf: { trait: "Dwarven Resilience", condition: "Poisoned" },
  Elf: { trait: "Fey Ancestry", condition: "Charmed" },
  Halfling: { trait: "Brave", condition: "Frightened" },
};

/**
 * The species trait giving this save Advantage, if any — its label for the roll breakdown.
 * `againstConditions` is what the save is avoiding or ending (empty when the caller doesn't know,
 * e.g. a plain damage save); Gnomish Cunning ignores it and keys off the ability alone.
 */
export function speciesSaveAdvantage(
  character: Pick<Character, "species">,
  ability: AbilityKey,
  againstConditions: readonly string[],
): string | undefined {
  if (
    character.species === "Gnome" &&
    (ability === "int" || ability === "wis" || ability === "cha")
  )
    return "Gnomish Cunning";
  const entry = SPECIES_CONDITION_SAVE_ADVANTAGE[character.species];
  return entry && againstConditions.includes(entry.condition)
    ? entry.trait
    : undefined;
}

/**
 * Every damage type this character resists: whatever's persisted on the sheet plus what their
 * species/lineage grants. Derived rather than persisted so existing characters pick it up too —
 * read at combat start (registerStaticDamageModifiers) and on the character sheet.
 */
export function characterDamageResistances(
  character: Pick<
    Character,
    "species" | "subspecies" | "draconicAncestry" | "damageResistances"
  > & Partial<Pick<Character, "inventory" | "equipment" | "attuned" | "class" | "level" | "classes" | "featureChoices" | "feats">>,
): string[] {
  const draconic = draconicDamageType(character);
  // Draconic Sorcery 6 Elemental Affinity: Resistance to the picked type.
  const sheet = character.class ? character as Pick<Character, "class" | "level" | "classes"> : undefined;
  const affinity = sheet && hasFeature(sheet, "Elemental Affinity") ? character.featureChoices?.["Elemental Affinity"]?.[0] : undefined;
  // Fiend 10 Fiendish Resilience: the type picked at the last rest. Land 10 Nature's Ward: the land's type.
  const fiendish = sheet && hasFeature(sheet, "Fiendish Resilience") ? character.featureChoices?.["Fiendish Resilience"]?.[0] : undefined;
  const ward = sheet && hasFeature(sheet, "Nature's Ward") ? NATURES_WARD[character.featureChoices?.["Land"]?.[0] ?? ""] : undefined;
  return [
    ...new Set([
      ...(character.damageResistances ?? []),
      ...itemResistances(character),
      ...(SPECIES_RESISTANCES[character.species] ?? []),
      ...(character.subspecies
        ? (SPECIES_RESISTANCES[character.subspecies] ?? [])
        : []),
      ...(draconic ? [draconic] : []),
      ...(affinity ? [affinity] : []),
      ...(fiendish ? [fiendish] : []),
      ...(ward ? [ward] : []),
      // Epic Boon of Energy Resistance: its two picks.
      ...(character.feats?.includes("Boon of Energy Resistance") ? character.featureChoices?.["Boon of Energy Resistance"] ?? [] : []),
    ]),
  ];
}

export const CLASS_SPELLCASTING_ABILITY: Record<string, AbilityKey> = {
  Artificer: "int",
  Bard: "cha",
  Cleric: "wis",
  Druid: "wis",
  Paladin: "cha",
  Ranger: "wis",
  Sorcerer: "cha",
  Warlock: "cha",
  Wizard: "int",
};

// Canonical source — client/src/character-creation/srd.ts imports this rather than
// keeping its own (uppercase-keyed) copy.
export const CLASS_SAVING_THROWS: Record<string, [AbilityKey, AbilityKey]> = {
  Artificer: ["int", "con"],
  Barbarian: ["str", "con"],
  Bard: ["dex", "cha"],
  Cleric: ["wis", "cha"],
  Druid: ["int", "wis"],
  Fighter: ["str", "con"],
  Monk: ["str", "dex"],
  Paladin: ["wis", "cha"],
  Ranger: ["str", "dex"],
  Rogue: ["dex", "int"],
  Sorcerer: ["con", "cha"],
  Warlock: ["wis", "cha"],
  Wizard: ["int", "wis"],
};

export type WeaponProficiency = "simple" | "martial";
export type ArmorTraining = "light" | "medium" | "heavy" | "shield";

export const CLASS_WEAPON_PROFS: Record<string, WeaponProficiency[]> = {
  Artificer: ["simple"],
  Barbarian: ["simple", "martial"],
  Bard: ["simple"],
  Cleric: ["simple"],
  Druid: ["simple"],
  Fighter: ["simple", "martial"],
  Monk: ["simple"],
  Paladin: ["simple", "martial"],
  Ranger: ["simple", "martial"],
  Rogue: ["simple"],
  Sorcerer: ["simple"],
  Warlock: ["simple"],
  Wizard: ["simple"],
};

export const CLASS_ARMOR_TRAINING: Record<string, ArmorTraining[]> = {
  Artificer: ["light", "medium", "shield"],
  Barbarian: ["light", "medium", "shield"],
  Bard: ["light"],
  Cleric: ["light", "medium", "shield"],
  Druid: ["light", "medium", "shield"],
  Fighter: ["light", "medium", "heavy", "shield"],
  Monk: [],
  Paladin: ["light", "medium", "heavy", "shield"],
  Ranger: ["light", "medium", "shield"],
  Rogue: ["light"],
  Sorcerer: [],
  Warlock: ["light"],
  Wizard: [],
};

/** 2024 PHB Multiclassing — the weapon training a class adds when it isn't the first one (simple weapons every class already has). */
export const MULTICLASS_WEAPON_PROFS: Record<string, WeaponProficiency[]> = {
  Barbarian: ["martial"],
  Fighter: ["martial"],
  Paladin: ["martial"],
  Ranger: ["martial"],
};

/** 2024 PHB Multiclassing — the armor training a class adds when it isn't the first one. Artificer per Eberron: Forge of the Artificer. */
export const MULTICLASS_ARMOR_TRAINING: Record<string, ArmorTraining[]> = {
  Artificer: ["light", "medium", "shield"],
  Barbarian: ["shield"],
  Bard: ["light"],
  Cleric: ["light", "medium", "shield"],
  Druid: ["light", "shield"],
  Fighter: ["light", "medium", "shield"],
  Paladin: ["light", "medium", "shield"],
  Ranger: ["light", "medium", "shield"],
  Rogue: ["light"],
  Warlock: ["light"],
};

/** The level-1 order key a class records its pick under — also its featureChoices key when taken by multiclassing. */
export const CLASS_ORDER_KEY: Record<string, string> = {
  Cleric: "Divine Order",
  Druid: "Primal Order",
};

/**
 * A Cleric's Divine Order or Druid's Primal Order pick — same split as fightingStyle: the first
 * class's pick (made at creation) is `classOrder`, one taken by multiclassing in is
 * featureChoices["Divine Order"/"Primal Order"]. Undefined without levels in that class.
 */
export function classOrderOf(
  character: Pick<Character, "class" | "classOrder" | "featureChoices">,
  className: "Cleric" | "Druid",
): string | undefined {
  return (
    character.featureChoices?.[CLASS_ORDER_KEY[className]!]?.[0] ??
    (character.class === className ? character.classOrder : undefined)
  );
}

type TrainingSource = Pick<
  Character,
  "class" | "level" | "classes" | "classOrder" | "featureChoices"
>;

/**
 * Weapon/armor proficiency across every class the character has levels in: the first class's full
 * table, each later one's multiclass grant, plus a Protector/Warden order pick (Martial weapons for
 * both, Heavy armor for Protector only). Every consumer that checks a specific character's
 * proficiency (not just "what does this class get by default") reads through these instead of the
 * raw tables, or a multiclass or order pick silently has no effect.
 */
export function effectiveWeaponProfs(
  character: TrainingSource,
): WeaponProficiency[] {
  const profs = new Set(CLASS_WEAPON_PROFS[character.class] ?? []);
  for (const c of characterClasses(character))
    if (c.class !== character.class)
      for (const p of MULTICLASS_WEAPON_PROFS[c.class] ?? []) profs.add(p);
  if (
    classOrderOf(character, "Cleric") === "Protector" ||
    classOrderOf(character, "Druid") === "Warden"
  )
    profs.add("martial");
  return [...profs];
}

export function effectiveArmorTraining(
  character: TrainingSource,
): ArmorTraining[] {
  const training = new Set(CLASS_ARMOR_TRAINING[character.class] ?? []);
  for (const c of characterClasses(character))
    if (c.class !== character.class)
      for (const t of MULTICLASS_ARMOR_TRAINING[c.class] ?? []) training.add(t);
  if (classOrderOf(character, "Cleric") === "Protector") training.add("heavy");
  return [...training];
}

/**
 * 5.5e proficiency with a weapon (simple/martial, read off the free-text properties tag) or armor
 * (its light/medium/heavy/shield training bucket). Pact of the Blade counts. Non-weapon, non-armor
 * items need no proficiency, so they're always true.
 */
export function isProficientWithItem(
  character: TrainingSource & Pick<Character, "invocations" | "pactWeapon">,
  item: Item,
): boolean {
  if (isWeapon(item))
    return isPactWeapon(character, item) ||
      effectiveWeaponProfs(character).includes(item.properties.includes("martial") ? "martial" : "simple");
  if (isArmor(item))
    return item.isShield
      ? effectiveArmorTraining(character).includes("shield")
      : item.armorType === "none" || effectiveArmorTraining(character).includes(item.armorType);
  return true;
}

/**
 * Body armor worn without its training (2024 PHB Armor Training): Disadvantage on every D20 Test that involves
 * Strength or Dexterity, and no spellcasting. An untrained Shield is the other half of the rule — it just gives
 * no AC (calcACBreakdown). Undefined for anyone without a class (creatures) or wearing armor they're trained in.
 */
export function untrainedArmorWorn(
  character: Partial<TrainingSource> & Pick<Partial<Character>, "equipment" | "inventory">,
): Armor | undefined {
  const id = character.equipment?.body;
  if (!id || !character.class) return undefined;
  const armor = character.inventory?.find(i => i.id === id);
  return armor && isArmor(armor) && !armor.isShield && armor.armorType !== "none" &&
    !effectiveArmorTraining(character as TrainingSource).includes(armor.armorType) ? armor : undefined;
}

/** Why the character can't cast any spell right now because of untrained armor, or null. */
export function untrainedArmorCastBlocker(
  character: Partial<TrainingSource> & Pick<Partial<Character>, "equipment" | "inventory">,
): string | null {
  const armor = untrainedArmorWorn(character);
  return armor ? `You can't cast spells while wearing ${armor.name} without ${armor.armorType} armor training.` : null;
}

/** Why the character can't cast any spell at all right now — cantrips and reactions too: untrained armor, or a dead wand
 * in hand (wandCores.ts). Every cast gate, server and sheet, starts here. */
export function castingBlocker(
  character: Partial<TrainingSource> & Pick<Partial<Character>, "equipment" | "inventory" | "wildShape">,
): string | null {
  // Druid 18 Beast Spells: a Wild Shape that can still cast (spellComponentBlocker refuses a costly or consumed Material).
  if (character.wildShape && !(character.class && hasFeature(character as TrainingSource, "Beast Spells"))) return "You can't cast spells in Wild Shape.";
  return untrainedArmorCastBlocker(character) ?? deadWandBlocker({ inventory: character.inventory ?? [], equipment: character.equipment ?? {} });
}

/** The 5 currency denominations tracked on a Character sheet — see InventoryTab's currency block. */
export type CurrencyDenomination =
  | "platinum"
  | "gold"
  | "electrum"
  | "silver"
  | "bronze";

export function currencyAmount(
  character: Pick<Character, CurrencyDenomination>,
  denom: CurrencyDenomination,
): number {
  return character[denom] ?? 0;
}

/** Returns the character's next amount for that denomination after adding. */
export function addCurrency(
  character: Pick<Character, CurrencyDenomination>,
  denom: CurrencyDenomination,
  amount: number,
): number {
  return currencyAmount(character, denom) + amount;
}

/** Returns the character's next amount for that denomination after spending — floored at 0, never goes negative. */
export function removeCurrency(
  character: Pick<Character, CurrencyDenomination>,
  denom: CurrencyDenomination,
  amount: number,
): number {
  return Math.max(0, currencyAmount(character, denom) - amount);
}

/** Copper pieces per coin (2024 SRD: 1 pp = 10 gp, 1 gp = 2 ep = 10 sp = 100 cp). */
export const COIN_VALUE_CP: Record<CurrencyDenomination, number> = { platinum: 1000, gold: 100, electrum: 50, silver: 10, bronze: 1 };

/** A purse's worth in copper pieces. */
export const purseCp = (c: Partial<Pick<Character, CurrencyDenomination>>): number =>
  (Object.keys(COIN_VALUE_CP) as CurrencyDenomination[]).reduce((n, d) => n + (c[d] ?? 0) * COIN_VALUE_CP[d], 0);

/** The purse after paying `costCp`, or null if it can't cover it. Keeps the biggest coins it can
 * and spends the small ones first; a coin broken to pay comes back as change in gold, silver and
 * copper. */
export function payCoins(c: Partial<Pick<Character, CurrencyDenomination>>, costCp: number): Record<CurrencyDenomination, number> | null {
  const total = purseCp(c);
  if (costCp > total) return null;
  let left = total - costCp;
  const out = { platinum: 0, gold: 0, electrum: 0, silver: 0, bronze: 0 };
  for (const d of ["platinum", "gold", "electrum", "silver", "bronze"] as const) {
    out[d] = Math.min(c[d] ?? 0, Math.floor(left / COIN_VALUE_CP[d]));
    left -= out[d] * COIN_VALUE_CP[d];
  }
  for (const d of ["gold", "silver", "bronze"] as const) {
    const n = Math.floor(left / COIN_VALUE_CP[d]);
    out[d] += n;
    left -= n * COIN_VALUE_CP[d];
  }
  return out;
}

/** A handful of coins by denomination; absent = none. */
export type Coins = Partial<Record<CurrencyDenomination, number>>;
/** Biggest first. */
export const DENOMINATIONS: readonly CurrencyDenomination[] = ["platinum", "gold", "electrum", "silver", "bronze"];
export const COIN_ABBR: Record<CurrencyDenomination, string> = { platinum: "pp", gold: "gp", electrum: "ep", silver: "sp", bronze: "cp" };

const onlySome = (c: Coins): Coins => Object.fromEntries(DENOMINATIONS.filter(d => (c[d] ?? 0) > 0).map(d => [d, c[d]!]));
export const addCoins = (a: Coins, b: Coins): Coins => onlySome(Object.fromEntries(DENOMINATIONS.map(d => [d, (a[d] ?? 0) + (b[d] ?? 0)])));
/** `a` less `b`, floored at none of each. */
export const lessCoins = (a: Coins, b: Coins): Coins => onlySome(Object.fromEntries(DENOMINATIONS.map(d => [d, Math.max(0, (a[d] ?? 0) - (b[d] ?? 0))])));
/** Whether `purse` holds every one of `coins`, coin for coin. */
export const holdsCoins = (purse: Coins, coins: Coins): boolean => DENOMINATIONS.every(d => (coins[d] ?? 0) <= (purse[d] ?? 0));
/** "1 pp 5 sp" — the coins themselves, not their worth ("0 cp" for none). */
export const coinsText = (c: Coins): string => DENOMINATIONS.filter(d => (c[d] ?? 0) > 0).map(d => `${c[d]} ${COIN_ABBR[d]}`).join(" ") || "0 cp";
/** Change of `cp` as the fewest gold, silver and copper. */
export const changeCoins = (cp: number): Coins => onlySome({ gold: Math.floor(cp / 100), silver: Math.floor((cp % 100) / 10), bronze: cp % 10 });

/**
 * The coins to hand over from `purse` for `owedCp`: exactly it when the purse can make it, else the fewest coins that
 * cover it with the least change due back (`changeCp`). Null when the whole purse falls short.
 */
export function coinsFor(purse: Coins, owedCp: number): { coins: Coins; changeCp: number } | null {
  if (owedCp <= 0) return { coins: {}, changeCp: 0 };
  if (purseCp(purse) < owedCp) return null;
  const coins: Record<CurrencyDenomination, number> = { platinum: 0, gold: 0, electrum: 0, silver: 0, bronze: 0 };
  let left = owedCp;
  for (const d of DENOMINATIONS) {
    coins[d] = Math.min(purse[d] ?? 0, Math.floor(left / COIN_VALUE_CP[d]));
    left -= coins[d] * COIN_VALUE_CP[d];
  }
  if (left > 0) {
    // Every coin still in the purse is worth more than what's left: the smallest of them covers it.
    const up = [...DENOMINATIONS].reverse();
    coins[up.find(d => (purse[d] ?? 0) > coins[d])!]++; // purse covers owedCp, so one is left
    // Then the small coins that one made needless go back.
    for (const d of up) while (coins[d] > 0 && purseCp(coins) - COIN_VALUE_CP[d] >= owedCp) coins[d]--;
  }
  return { coins: onlySome(coins), changeCp: purseCp(coins) - owedCp };
}

export function statMod(score: number) {
  return Math.floor((score - 10) / 2);
}

export interface ACBreakdownPart {
  label: string;
  value: number;
}

export interface ACBreakdown {
  total: number;
  parts: ACBreakdownPart[];
}

/**
 * A spell holding up a character's AC right now (api combat/acEffects.ts reads it off their live hooks): Mage Armor's
 * base AC replaced (`set` + Dex, `unarmored`: only without body armor), or a flat `add` (Shield, Shield of Faith).
 * Live only — pushed to the sheet, never saved on the character.
 */
export interface SpellAcEffect {
  source: string;
  set?: number;
  unarmored?: boolean;
  add?: number;
}

/**
 * A character's AC and how it adds up: their gear and class (armorAC), then any spell holding it up. A replaced base
 * counts only when it beats theirs (an Unarmored Defense higher than Mage Armor's stays), and keeps their shield.
 * The same sum the server's AC hooks use when they're attacked (AcOverrideHook), so the sheet shows what they face.
 */
export function calcACBreakdown(character: Character, effects: SpellAcEffect[] = []): ACBreakdown {
  // Wild Shape: the Beast's own AC replaces armor; spell AC effects (Barkskin) still apply on top.
  const form = wildShapeForm(character);
  // Cursed Blood's werewolf form: 10 + Con + Dex in place of armor.
  let { total, parts } = form ? { total: form.ac, parts: [{ label: `${form.name} (Wild Shape)`, value: form.ac }] }
    : character.werewolf ? { total: werewolfAc(character), parts: [{ label: "Werewolf form (10 + Con + Dex)", value: werewolfAc(character) }] }
    : armorAC(character);
  const dex = statMod(character.stats.dex);
  const shield = parts.find(p => p.label.startsWith("Shield ("));
  for (const e of effects) {
    if (e.set === undefined || (e.unarmored && character.equipment?.body)) continue;
    const replaced = e.set + dex + (shield?.value ?? 0);
    if (replaced <= total) continue;
    total = replaced;
    parts = [{ label: `${e.source} (base)`, value: e.set }, { label: "Dex modifier", value: dex }, ...(shield ? [shield] : [])];
  }
  for (const e of effects) {
    if (!e.add) continue;
    total += e.add;
    parts = [...parts, { label: e.source, value: e.add }];
  }
  // Worn magic items' +N (a Cloak of Protection — rules/magicItemEffects.ts).
  for (const line of itemBonusLines(character, "ac")) {
    total += line.value;
    parts = [...parts, line];
  }
  // A potion's "AC can't be lower than" (Barkskin) — a floor, not a bonus.
  const floor = itemAcFloor(character);
  if (floor && floor.value > total) return { total: floor.value, parts: [{ label: `${floor.label} (minimum)`, value: floor.value }] };
  return { total, parts };
}

/** A character's AC breakdown from their equipped armor, applying D&D 5e dex-mod rules per armor type. */
function armorAC(character: Character): ACBreakdown {
  const dex = statMod(character.stats.dex);
  const inv = character.inventory ?? [];

  // Only what's actually equipped counts — body armor slot, shield in the off hand or strapped to the arm.
  const bodyArmorId = character.equipment?.body;
  const bodyArmor = inv.find(
    (i): i is Armor =>
      i.id === bodyArmorId && i.type === "armor" && !(i as Armor).isShield,
  ) as Armor | undefined;
  const shield = equippedShield(character);
  // 2024 PHB: a Shield you lack training with gives no AC — still listed, at 0, so the sheet shows why.
  const shieldTrained = effectiveArmorTraining(character).includes("shield");
  // Armor Legend (rules/armorLegend.ts): each piece's tier is +N to AC — a Shield's rides its own part, so an untrained
  // one still gives nothing and an AC-setting spell (Mage Armor) carries it along with the shield.
  const shieldRank = shield ? armorLegendTier(armorLegend(shield)) : 0;
  const shieldAc = shield && shieldTrained ? (shield as Armor).acBonus + shieldRank : 0;

  const parts: ACBreakdownPart[] = [];
  if (shield) parts.push({ label: `Shield (${shield.name}${shieldRank ? ` +${shieldRank}` : ""}${shieldTrained ? "" : ", untrained"})`, value: shieldAc });

  if (!bodyArmor) {
    // Unarmored — class special cases. Checked against every class the character has levels
    // in, not just their primary one — Unarmored Defense is a passive feature you keep from
    // any class it came from.
    // More than one (a Barbarian/Monk, a Draconic Sorcerer/Barbarian): the best of them counts — they don't stack.
    const unarmored = [
      hasClassLevel(character, "Barbarian") && { label: "Con modifier (Unarmored Defense)", value: statMod(character.stats.con), shield: shieldAc },
      // The Monk's isn't with a Shield (and no Shield AC with it).
      hasClassLevel(character, "Monk") && !shield && { label: "Wis modifier (Unarmored Defense)", value: statMod(character.stats.wis), shield: 0 },
      // Draconic Sorcery 3, Draconic Resilience: base AC 10 + Dex + Cha without armor; a Shield still adds.
      hasFeature(character, "Draconic Resilience") && { label: "Cha modifier (Draconic Resilience)", value: statMod(character.stats.cha), shield: shieldAc },
    ].filter((u): u is { label: string; value: number; shield: number } => !!u).sort((a, b) => b.value + b.shield - (a.value + a.shield))[0];
    if (unarmored) {
      parts.unshift({ label: unarmored.label, value: unarmored.value }, { label: "Dex modifier", value: dex }, { label: "Base", value: 10 });
      return { total: 10 + dex + unarmored.value + unarmored.shield, parts };
    }
    parts.unshift(
      { label: "Dex modifier", value: dex },
      { label: "Base", value: 10 },
    );
    return { total: 10 + dex + shieldAc, parts };
  }

  const rank = armorLegendTier(armorLegend(bodyArmor));
  const base = (bodyArmor as Armor).acBonus + rank;
  parts.unshift({ label: `Armor (${bodyArmor.name}${rank ? ` +${rank}` : ""})`, value: base });
  // Fighting Style: Defense — +1 AC while wearing armor. Mirrors AcModifierHook's requiresArmor
  // check (combat/stateEngine/passiveClassHooks.ts), which applies this same bonus live in combat.
  const defenseBonus = hasFightingStyle(character, "Defense") ? 1 : 0;
  if (defenseBonus)
    parts.push({ label: "Fighting Style: Defense", value: defenseBonus });
  switch ((bodyArmor as Armor).armorType) {
    case "light":
      parts.push({ label: "Dex modifier", value: dex });
      return { total: base + dex + shieldAc + defenseBonus, parts };
    case "medium": {
      const cappedDex = Math.min(dex, 2);
      parts.push({ label: "Dex modifier (max +2)", value: cappedDex });
      return { total: base + cappedDex + shieldAc + defenseBonus, parts };
    }
    case "heavy":
      return { total: base + shieldAc + defenseBonus, parts };
    default:
      parts.push({ label: "Dex modifier", value: dex });
      return { total: base + dex + shieldAc + defenseBonus, parts };
  }
}

/** Compute a character's AC from their inventory armor, applying D&D 5e dex-mod rules per armor type. */
export function calcAC(character: Character): number {
  return calcACBreakdown(character).total;
}

/** Light radius (ft) from whatever's equipped in either hand (a torch) — 0 if nothing's lit. Both hands checked and maxed rather than just one, in case a light item ever ends up off-hand. */
export function characterLightRangeFt(character: Character): number {
  const heldIds = [
    character.equipment?.mainHand,
    character.equipment?.offHand,
  ].filter((id): id is string => !!id);
  const heldItems = heldIds
    .map((id) => character.inventory?.find((i) => i.id === id))
    .filter((i): i is NonNullable<typeof i> => !!i);
  return heldItems.reduce(
    (max, i) => Math.max(max, i.lightEmissionRangeFt ?? 0),
    itemLightFt(character),
  );
}
