// ── Item class hierarchy ──────────────────────────────────────────────────────
// All item subtypes extend Item. Plain-object constructors (single props arg)
// so instances serialize cleanly to/from JSON without custom toJSON logic.

import type { WandCoreKey } from "./wandCores.ts";
import type { RuneEntry, RuneKey } from "./runeDesigns.ts";
import type { Coating, ItemDesign } from "./magicItems.ts";
import type { AmmoHeadKey } from "./ammoHeads.ts";

export interface ItemProps {
  id: string;
  name: string;
  description: string;
  quantity: number;
  type?: string;
  iconPath?: string;
  iconName?: string;
  lightEmissionRangeFt?: number;
  expiresOnLongRest?: boolean;
  expiresAtSecs?: number;
  cost?: number;
  weight?: number;
  spellcastingFocus?: boolean;
  focusKind?: "orb" | "crystal" | "rod";
  orbLegend?: number;
  orbSpellDays?: Record<string, number>;
  /** A crystal's or rod's leveled spells already cast this Long Rest. */
  focusSpent?: string[];
  wandCore?: WandCoreKey;
  respect?: number;
  keyFor?: string;
  document?: ItemDocument;
  rune?: RuneKey;
  runeBroken?: boolean;
  foodPoints?: number;
  scrollSpell?: string;
  design?: ItemDesign;
  charges?: number;
  chargedDay?: number;
  coating?: Coating;
}

/** A readable item — a note, letter, handout. `style` picks how the reader page looks (client documents/documentStyles.ts);
 * unset reads as parchment. */
export interface ItemDocument {
  title: string;
  /** A line of just "---" turns the page; a long text runs on to more pages by itself (client documents/pages.ts). */
  text: string;
  /** A closing line under the text — a letter's or notice's signature. */
  signoff?: string;
  style?: string;
}

/** Longest name a player can give an item (the weapon detail page's rename). */
export const ITEM_NAME_MAX = 60;

export class Item {
  id: string;
  name: string;
  description: string;
  quantity: number;
  type?: string;
  iconPath?: string;
  /** The name its generated icon is looked up by, once its owner renamed it (the name it had before) — unset, its name. */
  iconName?: string;
  /** Radius (ft) this item lights up while equipped — a torch. Hard cutoff, no falloff; see Dungeon.lightSources. */
  lightEmissionRangeFt?: number;
  /** Removed from inventory the next time the owner finishes a Long Rest — Tinker's Magic's crafted items. */
  expiresOnLongRest?: boolean;
  /** World-clock second the item vanishes at — what a spell conjured it for as long as it lasts (Goodberry's berries: "Uneaten berries disappear when the spell ends"). See expireSpellCreations. */
  expiresAtSecs?: number;
  /** Base market value in gold — what a shop charges to buy it and the basis for buyback pricing. */
  cost?: number;
  /** Pounds per unit (2024 PHB). Unset counts as 0 — AI/DM-granted items rarely carry one. */
  weight?: number;
  /** Stands in for a spell's Material component (2024 PHB: arcane focus, holy symbol, druidic focus, instrument, component pouch). See spellComponentBlocker. */
  spellcastingFocus?: boolean;
  /** A Wand's monster-part core — favours one school of magic while held. See wandCores.ts. */
  focusKind?: "orb" | "crystal" | "rod";
  orbLegend?: number;
  orbSpellDays?: Record<string, number>;
  focusSpent?: string[];
  wandCore?: WandCoreKey;
  /** A cored wand's respect for whoever holds it, -50..250, unset = 50 (wandCores.ts WAND_RESPECT). Moved by wandJudge (api). */
  respect?: number;
  /** A dungeon key: the loot id a locked door's `requiresKeyId` names. Set when it's picked up (dungeon/runtime.ts
   * stampKeys); only whoever carries it can unlock that door, and it's used up when they do. */
  keyFor?: string;
  /** Text a player can read from the inventory's Files section. Set when picked up (dungeon/runtime.ts stampDocuments). */
  document?: ItemDocument;
  /** A loose rune from before runes were designs (runes.ts RUNE_DESIGNS) — read as that key's design. New runes carry a
   * `design` with a rune base instead. */
  rune?: RuneKey;
  /** A rune a failed prying broke — it sets into nothing. */
  runeBroken?: boolean;
  /** What it adds to a Long Rest's food pot (rules/food.ts). Unset: looked up by name in FOOD_ITEMS. */
  foodPoints?: number;
  /** A Spell Scroll: the spell it holds, by name — looked up when read (rules/spellScrolls.ts). */
  scrollSpell?: string;
  /** A magic item built from parts (types/magicItems.ts, rules/magicItemPoints.ts). */
  design?: ItemDesign;
  /** Its charges left now; unset = full (design.charges.max). */
  charges?: number;
  /** The world day its dawn recharge was last counted (api combat/runtime/magicItems.ts recharged). */
  chargedDay?: number;
  /** A poison on a weapon or ammunition (rules/poisonCoating.ts): spent on its first hit, or gone when its minute is up. */
  coating?: Coating;

  constructor(props: ItemProps) {
    this.id = props.id;
    this.name = props.name;
    this.description = props.description;
    this.quantity = props.quantity;
    this.type = props.type;
    this.iconPath = props.iconPath;
    this.iconName = props.iconName;
    this.lightEmissionRangeFt = props.lightEmissionRangeFt;
    this.expiresOnLongRest = props.expiresOnLongRest;
    this.expiresAtSecs = props.expiresAtSecs;
    this.cost = props.cost;
    this.weight = props.weight;
    this.spellcastingFocus = props.spellcastingFocus;
    this.focusKind = props.focusKind;
    this.orbLegend = props.orbLegend;
    this.orbSpellDays = props.orbSpellDays;
    this.focusSpent = props.focusSpent;
    this.wandCore = props.wandCore;
    this.respect = props.respect;
    this.keyFor = props.keyFor;
    this.document = props.document;
    this.rune = props.rune;
    this.runeBroken = props.runeBroken;
    this.foodPoints = props.foodPoints;
    this.scrollSpell = props.scrollSpell;
    this.design = props.design;
    this.charges = props.charges;
    this.chargedDay = props.chargedDay;
    this.coating = props.coating;
  }
}

export class Weapon extends Item {
  declare type: "weapon";
  damage: string;
  damageType: string;
  attackBonus: number;
  range: number;
  extendedRange?: number;
  properties: string[];
  isFinesse: boolean;
  /** Its Mastery property (2024 PHB) — usable only by a wielder who picked its kind (shared/rules/weaponMastery.ts). */
  mastery?: string;
  /** What kind of weapon it is ("Longsword") — the SRD_WEAPONS entry its stats are, and what a Weapon Mastery pick names. Unset on an improvised weapon. */
  baseWeapon?: string;
  twoHanded?: boolean;
  ammoSlug?: string;
  /** Its Weapon Legend meter, 0..1000 — attackBonus is always its tier (shared/rules/weaponLegend.ts). Unset = its +N's milestone. */
  legend?: number;
  /** The runes set in its slots, in order (runes.ts) — never more than its legend tier. A saved key is a built-in rune. */
  runes?: RuneEntry[];
  /** Hidden from the player: a silvered weapon's hits stop a werewolf healing (Cursed Blood). */
  silvered?: boolean;
  /** Hidden from the player: magical even without a +N — a werewolf doesn't resist it (isMagicWeapon). */
  magic?: boolean;
  /** Made magic for a while by a spell (Magic Weapon): +bonus to attack and damage until the world clock passes it
   * (api combat/runtime/magicWeapon.ts). Read through weaponPlus. */
  spellBonus?: { source: string; casterId: string; bonus: number; expiresAtSecs: number } | undefined;

  constructor(props: Omit<ItemProps, "type"> & {
    damage: string;
    damageType: string;
    attackBonus: number;
    range: number;
    extendedRange?: number;
    properties: string[];
    isFinesse?: boolean;
    mastery?: string;
    baseWeapon?: string;
    twoHanded?: boolean;
    ammoSlug?: string;
    legend?: number;
    runes?: RuneEntry[];
    silvered?: boolean;
    magic?: boolean;
  }) {
    super({ ...props, type: "weapon" as const });
    this.damage = props.damage;
    this.damageType = props.damageType;
    this.attackBonus = props.attackBonus;
    this.range = props.range;
    this.extendedRange = props.extendedRange;
    this.properties = props.properties;
    this.isFinesse = props.isFinesse ?? false;
    this.mastery = props.mastery;
    this.baseWeapon = props.baseWeapon;
    this.twoHanded = props.twoHanded;
    this.ammoSlug = props.ammoSlug;
    this.legend = props.legend;
    this.runes = props.runes;
    if (props.silvered) this.silvered = true;
    if (props.magic) this.magic = true;
  }
}

/** A magic weapon: flagged so, or carrying a +N (2024 PHB — a +1 weapon is magical). */
export function isMagicWeapon(w: Pick<Weapon, "magic" | "attackBonus" | "spellBonus">): boolean {
  return !!w.magic || weaponPlus(w) > 0;
}

/** A weapon's whole +N to attack and damage: its own (Legend tier) and a spell's while it lasts (Magic Weapon). */
export function weaponPlus(w: Pick<Weapon, "attackBonus" | "spellBonus">): number {
  return (w.attackBonus ?? 0) + (w.spellBonus?.bonus ?? 0);
}

export class Armor extends Item {
  declare type: "armor";
  armorType: "light" | "medium" | "heavy" | "none";
  acBonus: number;
  isShield: boolean;
  slot?: "head" | "body" | "gloves" | "boots";
  /** Its Armor Legend meter, 0..3000 — its tier is +N to AC (shared/rules/armorLegend.ts). Unset = 0. */
  legend?: number;
  /** The defensive runes (wards) set in its slots, in order (runes.ts) — never more than its legend tier. */
  runes?: RuneEntry[];
  /** Shields: its SHIELD_VARIANTS kind ("Tower Shield"), kept when renamed. Unset on a shield = a Round Shield (rules/shields.ts). */
  variant?: string;
  /** Shields: a Strapped one (a rare find, never Heavy) is Free Handed — worn on the arm (rules/shields.ts). */
  strapped?: boolean;
  /** Strength minimum — below it, Speed −10 ft (2024 PHB). */
  strength?: number;
  /** Disadvantage on Dexterity (Stealth) checks while worn. */
  stealthDisadvantage?: boolean;

  constructor(props: Omit<ItemProps, "type"> & {
    armorType: "light" | "medium" | "heavy" | "none";
    acBonus: number;
    isShield: boolean;
    slot?: "head" | "body" | "gloves" | "boots";
    legend?: number;
    runes?: RuneEntry[];
    variant?: string;
    strapped?: boolean;
    strength?: number;
    stealthDisadvantage?: boolean;
  }) {
    super({ ...props, type: "armor" as const });
    this.armorType = props.armorType;
    this.acBonus = props.acBonus;
    this.isShield = props.isShield;
    this.slot = props.slot;
    this.legend = props.legend;
    this.runes = props.runes;
    this.variant = props.variant;
    this.strapped = props.strapped;
    this.strength = props.strength;
    this.stealthDisadvantage = props.stealthDisadvantage;
  }
}

export class Consumable extends Item {
  declare type: "consumable";
  effect: string;
  actionCost: "action" | "bonusAction";
  /** Dice it heals when used ("2d4+4") — what consumableHealDice reads; unset means it doesn't heal. */
  healDice?: string;

  constructor(props: Omit<ItemProps, "type"> & {
    effect: string;
    actionCost: "action" | "bonusAction";
    healDice?: string;
  }) {
    super({ ...props, type: "consumable" as const });
    this.effect = props.effect;
    this.actionCost = props.actionCost;
    this.healDice = props.healDice;
  }
}

export class Ammunition extends Item {
  declare type: "ammunition";
  usableBySlug: string;
  /** A special head (types/ammoHeads.ts): one piece, spent on firing, its effect resolved where it lands. */
  head?: AmmoHeadKey;

  constructor(props: Omit<ItemProps, "type"> & {
    usableBySlug: string;
    head?: AmmoHeadKey;
  }) {
    super({ ...props, type: "ammunition" as const });
    this.usableBySlug = props.usableBySlug;
    if (props.head) this.head = props.head;
  }
}

/**
 * Holds other items (Component Pouch). Contents are stowed: equip/use/sell/ammo only
 * look at the top-level inventory, so an item has to be dragged out before it can be used —
 * the one exception is spell materials/foci, which spellComponentBlocker finds anywhere.
 */
export class Container extends Item {
  declare type: "container";
  contents: Item[];
  maxWeight: number;

  constructor(props: Omit<ItemProps, "type"> & {
    contents?: Item[];
    maxWeight: number;
  }) {
    super({ ...props, type: "container" as const });
    this.contents = props.contents ?? [];
    this.maxWeight = props.maxWeight;
  }
}

/** A spell's Material component (SPELL_MATERIALS). `cost` doubles as the RAW "worth N+ GP" floor; `consumed` ones are burned on cast. */
export class SpellMaterial extends Item {
  declare type: "spellMaterial";
  consumed: boolean;
  /** Paid in coins (Gentle Repose's 2 CP): a purse holding this many copper pieces' worth covers it, and pays it if consumed. */
  coinCp?: number;

  constructor(props: Omit<ItemProps, "type"> & { consumed?: boolean; coinCp?: number }) {
    super({ ...props, type: "spellMaterial" as const });
    this.consumed = props.consumed ?? false;
    if (props.coinCp) this.coinCp = props.coinCp;
  }
}

// Discriminant-based guards — not instanceof, since items cross the socket/JSON
// boundary as plain objects and won't satisfy instanceof on the receiving side.
export function isWeapon(item: Item): item is Weapon {
  return item.type === "weapon";
}

/** 2024 PHB Monk "Monk weapons": Simple Melee weapons, plus Martial Melee weapons with the Light property. Melee-only (range <= 10, same convention combat code already uses for reach weapons). */
export function isMonkWeapon(weapon: Weapon): boolean {
  return weapon.range <= 10 && (weapon.properties.includes("simple") || weapon.properties.includes("light"));
}
export function isArmor(item: Item): item is Armor {
  return item.type === "armor";
}
export function isConsumable(item: Item): item is Consumable {
  return item.type === "consumable";
}
// Saves from before healDice: read the dice out of the effect text ("Restores 2d4+4 HP.", Goodberry's "Restores 1 HP").
const EFFECT_HEAL_DICE = /\b(?:heal|restore|regain)\w*\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s*(?:hp|hit points?)\b/i;

/** What a consumable heals when used — its healDice, else dice in its effect text. Never its name: a
 * DM-named "Stoppered Vial" heals as well as a "Potion of Healing". resolvePlayerItemUse (api) applies it,
 * the tactics scorer values it, the inventory's Use button aims it at an ally. */
export function consumableHealDice(item: Item): string | null {
  if (!isConsumable(item)) return null;
  if (item.healDice) return item.healDice;
  const dice = item.effect?.match(EFFECT_HEAL_DICE)?.[1]?.replace(/\s+/g, '');
  if (!dice) return null;
  return dice.includes('d') ? dice : `${dice}d1`;
}
export function isAmmunition(item: Item): item is Ammunition {
  return item.type === "ammunition";
}

export function isContainer(item: Item): item is Container {
  return item.type === "container";
}

/** Total pounds of a stack, including everything packed inside it if it's a container. */
export function itemWeight(item: Item): number {
  const own = (item.weight ?? 0) * item.quantity;
  // A magic container (a Bag of Holding — its design's container part) weighs the same however full.
  const holding = item.design?.parts.some(p => p.kind === "container");
  return isContainer(item) && !holding ? own + item.contents.reduce((sum, i) => sum + itemWeight(i), 0) : own;
}

/** Every item in an inventory, containers' contents included (depth-first). */
export function flattenInventory(items: Item[]): Item[] {
  return items.flatMap(i => (isContainer(i) ? [i, ...flattenInventory(i.contents)] : [i]));
}

/** What a character can hand over in a shop or a trade: top level only (stowed items have to come out first), not
 * equipped, not containers. */
export function looseItems(char: { inventory?: Item[] | undefined; equipment?: Partial<Record<string, string | undefined>> | undefined }): Item[] {
  const equipped = new Set(Object.values(char.equipment ?? {}).filter(Boolean));
  return (char.inventory ?? []).filter(i => !equipped.has(i.id) && !isContainer(i));
}

/** What a character can put down in a trade: everything carried, stowed items included, flattened — not equipped, not
 * containers. Stacks of one id held in more than one place (a potion loose and one in the pack) show as one, counted. */
export function tradableItems(char: { inventory?: Item[] | undefined; equipment?: Partial<Record<string, string | undefined>> | undefined }): Item[] {
  const equipped = new Set(Object.values(char.equipment ?? {}).filter(Boolean));
  const byId = new Map<string, Item>();
  for (const i of flattenInventory(char.inventory ?? [])) {
    if (equipped.has(i.id) || isContainer(i)) continue;
    const had = byId.get(i.id);
    byId.set(i.id, had ? { ...had, quantity: had.quantity + i.quantity } : i);
  }
  return [...byId.values()];
}

/**
 * `itemId` moved (whole stack) into container `toContainerId`, or out to the top level when null.
 * Returns the new inventory, or why the move is refused. Equipped items can't be stowed — unequip first.
 */
export function moveInventoryItem(inventory: Item[], itemId: string, toContainerId: string | null, equippedIds: string[] = []): Item[] | string {
  if (equippedIds.includes(itemId)) return "Unequip it first.";
  let moving: Item | undefined;
  const detach = (items: Item[]): Item[] =>
    items.flatMap(i => {
      if (i.id === itemId) { moving = i; return []; }
      return isContainer(i) ? [{ ...i, contents: detach(i.contents) }] : [i];
    });
  const rest = detach(inventory);
  if (!moving) return "No such item.";
  const item = moving;
  if (toContainerId === null) return [...rest, item];

  let placed: string | null = "Can't put a container inside itself.";
  const attach = (items: Item[]): Item[] =>
    items.map(i => {
      if (!isContainer(i)) return i;
      if (i.id !== toContainerId) return { ...i, contents: attach(i.contents) };
      const used = i.contents.reduce((sum, c) => sum + itemWeight(c), 0);
      if (used + itemWeight(item) > i.maxWeight) { placed = `${i.name} can only hold ${i.maxWeight} lb.`; return i; }
      placed = null;
      return { ...i, contents: [...i.contents, item] };
    });
  const next = attach(rest);
  return placed ?? next;
}

export type InventoryItem = Item;
