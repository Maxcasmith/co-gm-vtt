// ── SRD starting-equipment catalog ────────────────────────────────────────────
// One concrete class per shop-purchasable item, extending the Weapon/Armor/
// Consumable/Ammunition base classes in items.ts. Each constructor takes a
// partial override merged over static DEFAULTS, so callers can mint variants
// later (e.g. an AI-generated `new Longsword({ name: "Deathstrike", attackBonus: 2 })`)
// without redeclaring every field.

import { Item, Weapon, Armor, Consumable, Ammunition, Container, flattenInventory } from "./items.ts";
import { srdArmor } from "./armorCatalog.ts";
import { ladderKind } from "../rules/orbLegend.ts";
import { WAND_CORES, WAND_RESPECT, type WandCoreKey } from "./wandCores.ts";

type WeaponProps = ConstructorParameters<typeof Weapon>[0];
type ArmorProps = ConstructorParameters<typeof Armor>[0];
type ConsumableProps = ConstructorParameters<typeof Consumable>[0];
type AmmunitionProps = ConstructorParameters<typeof Ammunition>[0];
type ItemProps = ConstructorParameters<typeof Item>[0];
type ContainerProps = ConstructorParameters<typeof Container>[0];

// ── SRD weapons (2024 PHB / SRD 5.2.1) ───────────────────────────────────────
// Every Simple and Martial weapon, with its Mastery property. `baseWeapon` is the kind a Weapon Mastery pick names
// (shared/rules/weaponMastery.ts); a found or magic weapon keeps its kind there while its name changes.
// Thrown melee weapons follow the catalog's convention: range is reach (5), extendedRange the long throw.

const WEAPON_TABLE: [name: string, damage: string, damageType: string, properties: string[], cost: number, weight: number, mastery: string, extra?: Partial<WeaponProps>][] = [
  // Simple melee
  ["Club", "1d4", "bludgeoning", ["light", "simple"], 0.1, 2, "Slow"],
  ["Dagger", "1d4", "piercing", ["finesse", "light", "thrown", "simple"], 2, 1, "Nick", { extendedRange: 60 }],
  ["Greatclub", "1d8", "bludgeoning", ["two-handed", "simple"], 0.2, 10, "Push"],
  ["Handaxe", "1d6", "slashing", ["light", "thrown", "simple"], 5, 2, "Vex", { extendedRange: 60 }],
  ["Javelin", "1d6", "piercing", ["thrown", "simple"], 0.5, 2, "Slow", { extendedRange: 120 }],
  ["Light Hammer", "1d4", "bludgeoning", ["light", "thrown", "simple"], 2, 2, "Nick", { extendedRange: 60 }],
  ["Mace", "1d6", "bludgeoning", ["simple"], 5, 4, "Sap"],
  ["Quarterstaff", "1d6", "bludgeoning", ["versatile", "simple"], 0.2, 4, "Topple"],
  ["Sickle", "1d4", "slashing", ["light", "simple"], 1, 2, "Nick"],
  ["Spear", "1d6", "piercing", ["thrown", "versatile", "simple"], 1, 3, "Sap", { extendedRange: 60 }],
  // Simple ranged
  ["Dart", "1d4", "piercing", ["finesse", "thrown", "simple"], 0.05, 0.25, "Vex", { range: 20, extendedRange: 60 }],
  ["Light Crossbow", "1d8", "piercing", ["ammunition", "loading", "two-handed", "simple"], 25, 5, "Slow", { range: 80, extendedRange: 320, ammoSlug: "bolt" }],
  ["Shortbow", "1d6", "piercing", ["ammunition", "two-handed", "simple"], 25, 2, "Vex", { range: 80, extendedRange: 320, ammoSlug: "arrow" }],
  ["Sling", "1d4", "bludgeoning", ["ammunition", "simple"], 0.1, 0, "Slow", { range: 30, extendedRange: 120, ammoSlug: "sling-bullet" }],
  // Martial melee
  ["Battleaxe", "1d8", "slashing", ["versatile", "martial"], 10, 4, "Topple"],
  ["Flail", "1d8", "bludgeoning", ["martial"], 10, 2, "Sap"],
  ["Glaive", "1d10", "slashing", ["heavy", "reach", "two-handed", "martial"], 20, 6, "Graze", { range: 10 }],
  ["Greataxe", "1d12", "slashing", ["heavy", "two-handed", "martial"], 30, 7, "Cleave"],
  ["Greatsword", "2d6", "slashing", ["heavy", "two-handed", "martial"], 50, 6, "Graze"],
  ["Halberd", "1d10", "slashing", ["heavy", "reach", "two-handed", "martial"], 20, 6, "Cleave", { range: 10 }],
  ["Lance", "1d10", "piercing", ["heavy", "reach", "two-handed", "martial"], 10, 6, "Topple", { range: 10 }],
  ["Longsword", "1d8", "slashing", ["versatile", "martial"], 15, 3, "Sap"],
  ["Maul", "2d6", "bludgeoning", ["heavy", "two-handed", "martial"], 10, 10, "Topple"],
  ["Morningstar", "1d8", "piercing", ["martial"], 15, 4, "Sap"],
  ["Pike", "1d10", "piercing", ["heavy", "reach", "two-handed", "martial"], 5, 18, "Push", { range: 10 }],
  ["Rapier", "1d8", "piercing", ["finesse", "martial"], 25, 2, "Vex"],
  ["Scimitar", "1d6", "slashing", ["finesse", "light", "martial"], 25, 3, "Nick"],
  ["Shortsword", "1d6", "piercing", ["finesse", "light", "martial"], 10, 2, "Vex"],
  ["Trident", "1d8", "piercing", ["thrown", "versatile", "martial"], 5, 4, "Topple", { extendedRange: 60 }],
  ["Warhammer", "1d8", "bludgeoning", ["versatile", "martial"], 15, 5, "Push"],
  ["War Pick", "1d8", "piercing", ["versatile", "martial"], 5, 2, "Sap"],
  ["Whip", "1d4", "slashing", ["finesse", "reach", "martial"], 2, 3, "Slow", { range: 10 }],
  // Martial ranged
  ["Blowgun", "1d1", "piercing", ["ammunition", "loading", "martial"], 10, 1, "Vex", { range: 25, extendedRange: 100, ammoSlug: "needle" }],
  ["Hand Crossbow", "1d6", "piercing", ["ammunition", "light", "loading", "martial"], 75, 3, "Vex", { range: 30, extendedRange: 120, ammoSlug: "bolt" }],
  ["Heavy Crossbow", "1d10", "piercing", ["ammunition", "heavy", "loading", "two-handed", "martial"], 50, 18, "Push", { range: 100, extendedRange: 400, ammoSlug: "bolt" }],
  ["Longbow", "1d8", "piercing", ["ammunition", "heavy", "two-handed", "martial"], 50, 2, "Slow", { range: 150, extendedRange: 600, ammoSlug: "arrow" }],
  ["Musket", "1d12", "piercing", ["ammunition", "loading", "two-handed", "martial"], 500, 10, "Slow", { range: 40, extendedRange: 120, ammoSlug: "firearm-bullet" }],
  ["Pistol", "1d10", "piercing", ["ammunition", "loading", "martial"], 250, 3, "Vex", { range: 30, extendedRange: 90, ammoSlug: "firearm-bullet" }],
];

const VERSATILE_DIE: Record<string, string> = { "1d6": "1d8", "1d8": "1d10" };
/** A thrown melee weapon's normal range — 20 ft but for the Javelin. */
const throwFt = (name: string) => (name === "Javelin" ? 30 : 20);

const RANGE_RULE = " Range is normal/long: Disadvantage beyond normal range, no attack beyond long.";
/** Each weapon property's rule (2024 PHB), as the shop's tag tooltips show it. */
export const WEAPON_PROPERTIES: Record<string, string> = {
  ammunition: "Needs ammunition to attack; each attack spends one, and you can recover half after the fight." + RANGE_RULE,
  finesse: "Use Strength or Dexterity, your choice, for the attack and damage rolls.",
  heavy: "Disadvantage on attacks with it if your Strength (melee) or Dexterity (ranged) is below 13.",
  light: "After attacking with it, you can make one extra attack as a Bonus Action with a different Light weapon, without adding your ability modifier to its damage.",
  loading: "You fire only one piece of ammunition per action, Bonus Action or Reaction, however many attacks you have.",
  reach: "Adds 5 feet to your reach when you attack with it, including Opportunity Attacks.",
  thrown: "Throw it to make a ranged attack, using the same ability as a melee attack with it." + RANGE_RULE,
  "two-handed": "Takes both hands to attack with.",
  versatile: "Use it in one hand or two; the bracketed die is its damage two-handed.",
};

/** A weapon's properties with their numbers filled in ("versatile (1d10)", "thrown (20/60 ft)") — simple/martial left out. */
export function weaponPropertyLabels(w: Pick<WeaponProps, "name" | "damage" | "properties" | "range" | "extendedRange">): { property: string; label: string }[] {
  return w.properties.filter(p => p !== "simple" && p !== "martial").map(p => ({
    property: p,
    label: p === "versatile" ? `versatile (${VERSATILE_DIE[w.damage] ?? w.damage})`
      : p === "thrown" || p === "ammunition" ? `${p} (${w.range > 10 ? w.range : throwFt(w.name)}/${w.extendedRange} ft)`
      : p === "reach" ? "reach (10 ft)" : p,
  }));
}

/** "1d8 slashing. Versatile (1d10). Mastery: Sap." — what the inventory shows. */
function weaponDescription(name: string, damage: string, damageType: string, properties: string[], mastery: string, extra: Partial<WeaponProps>): string {
  const shown = weaponPropertyLabels({ name, damage, properties, range: extra.range ?? 5, extendedRange: extra.extendedRange }).map(p => p.label);
  const props = shown.length ? ` ${shown.join(", ").replace(/^./, c => c.toUpperCase())}.` : "";
  return `${damage === "1d1" ? "1" : damage} ${damageType}.${props} Mastery: ${mastery}.`;
}

/** Every SRD weapon's stats, keyed by kind ("Longsword"). */
export const SRD_WEAPONS: Record<string, WeaponProps> = Object.fromEntries(WEAPON_TABLE.map(([name, damage, damageType, properties, cost, weight, mastery, extra = {}]) => [name, {
  id: name.toLowerCase().replace(/ /g, "-"), name, baseWeapon: name,
  description: weaponDescription(name, damage, damageType, properties, mastery, extra),
  quantity: 1, cost, weight, damage, damageType, attackBonus: 0, range: 5, properties, mastery,
  isFinesse: properties.includes("finesse"), ...(properties.includes("two-handed") ? { twoHanded: true } : {}), ...extra,
}]));

/** An SRD weapon by kind — the shop's stock, a Weapon Mastery pick's subject. */
export const srdWeapon = (kind: string): WeaponProps => SRD_WEAPONS[kind]!; // callers name a kind from WEAPON_TABLE

export class Longsword extends Weapon {
  static readonly DEFAULTS: WeaponProps = srdWeapon("Longsword");
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Longsword.DEFAULTS, ...overrides }); }
}

export class Shield extends Armor {
  static readonly DEFAULTS: ArmorProps = srdArmor("Shield");
  constructor(overrides: Partial<ArmorProps> = {}) { super({ ...Shield.DEFAULTS, ...overrides }); }
}

export class Handaxe extends Weapon {
  static readonly DEFAULTS: WeaponProps = srdWeapon("Handaxe");
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Handaxe.DEFAULTS, ...overrides }); }
}

export class LeatherArmour extends Armor {
  static readonly DEFAULTS: ArmorProps = srdArmor("Leather Armour");
  constructor(overrides: Partial<ArmorProps> = {}) { super({ ...LeatherArmour.DEFAULTS, ...overrides }); }
}

export class PotionOfHealing extends Consumable {
  static readonly DEFAULTS: ConsumableProps = {
    id: "potion-of-healing", name: "Potion of Healing", description: "Restores 2d4+4 HP.",
    quantity: 1, cost: 50, weight: 0.5, effect: "Restores 2d4+4 HP.", actionCost: "bonusAction", // 2024 PHB: drinking a potion is a Bonus Action
    healDice: "2d4+4",
  };
  constructor(overrides: Partial<ConsumableProps> = {}) { super({ ...PotionOfHealing.DEFAULTS, ...overrides }); }
}

/** Healing-potion tiers the DM picks from when it hands one out (tag-processor's PICKED_UP_HEALING).
 * The base tier keeps this catalog's 2d4+4 (Max's call), the rest are the DMG's. */
export const HEALING_POTION_TIERS = {
  healing: "2d4+4",
  greater: "4d4+4",
  superior: "8d4+8",
  supreme: "10d4+20",
} as const;
export type HealingPotionTier = keyof typeof HEALING_POTION_TIERS;

/** Every healing potion an Apothecary sells. Price is half the 2024 DMG rarity price, as for every consumable:
 * Common 50, Uncommon 200, Rare 2,000, Very Rare 20,000 gp. */
export const HEALING_POTIONS: Consumable[] = ([["healing", "Potion of Healing", 50], ["greater", "Potion of Greater Healing", 200], ["superior", "Potion of Superior Healing", 2000], ["supreme", "Potion of Supreme Healing", 20000]] as const)
  .map(([tier, name, cost]) => new PotionOfHealing({
    id: tier === "healing" ? "potion-of-healing" : `potion-of-${tier}-healing`, name, cost,
    description: `Restores ${HEALING_POTION_TIERS[tier]} HP.`, effect: `Restores ${HEALING_POTION_TIERS[tier]} HP.`, healDice: HEALING_POTION_TIERS[tier],
  }));

export class Shortbow extends Weapon {
  static readonly DEFAULTS: WeaponProps = srdWeapon("Shortbow");
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Shortbow.DEFAULTS, ...overrides }); }
}

export class Arrow extends Ammunition {
  static readonly DEFAULTS: AmmunitionProps = {
    id: "arrows", name: "Arrow", description: "Ammunition for shortbows and longbows (batch of 20).",
    quantity: 20, cost: 1, weight: 0.05, usableBySlug: "arrow",
  };
  constructor(overrides: Partial<AmmunitionProps> = {}) { super({ ...Arrow.DEFAULTS, ...overrides }); }
}

export class Bolt extends Ammunition {
  static readonly DEFAULTS: AmmunitionProps = {
    id: "bolts", name: "Bolt", description: "Ammunition for crossbows (batch of 20).",
    quantity: 20, cost: 1, weight: 0.075, usableBySlug: "bolt",
  };
  constructor(overrides: Partial<AmmunitionProps> = {}) { super({ ...Bolt.DEFAULTS, ...overrides }); }
}

export class SlingBullet extends Ammunition {
  static readonly DEFAULTS: AmmunitionProps = {
    id: "sling-bullets", name: "Sling Bullet", description: "Ammunition for slings (batch of 20).",
    quantity: 20, cost: 0.04, weight: 0.075, usableBySlug: "sling-bullet",
  };
  constructor(overrides: Partial<AmmunitionProps> = {}) { super({ ...SlingBullet.DEFAULTS, ...overrides }); }
}

export class Needle extends Ammunition {
  static readonly DEFAULTS: AmmunitionProps = {
    id: "needles", name: "Needle", description: "Ammunition for blowguns (batch of 50).",
    quantity: 50, cost: 1, weight: 0.02, usableBySlug: "needle",
  };
  constructor(overrides: Partial<AmmunitionProps> = {}) { super({ ...Needle.DEFAULTS, ...overrides }); }
}

export class FirearmBullet extends Ammunition {
  static readonly DEFAULTS: AmmunitionProps = {
    id: "firearm-bullets", name: "Firearm Bullet", description: "Ammunition for muskets and pistols (batch of 10).",
    quantity: 10, cost: 3, weight: 0.2, usableBySlug: "firearm-bullet",
  };
  constructor(overrides: Partial<AmmunitionProps> = {}) { super({ ...FirearmBullet.DEFAULTS, ...overrides }); }
}

export class Whip extends Weapon {
  static readonly DEFAULTS: WeaponProps = srdWeapon("Whip");
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Whip.DEFAULTS, ...overrides }); }
}

export class ScaleMail extends Armor {
  static readonly DEFAULTS: ArmorProps = srdArmor("Scale Mail");
  constructor(overrides: Partial<ArmorProps> = {}) { super({ ...ScaleMail.DEFAULTS, ...overrides }); }
}

export class ChainMail extends Armor {
  static readonly DEFAULTS: ArmorProps = srdArmor("Chain Mail");
  constructor(overrides: Partial<ArmorProps> = {}) { super({ ...ChainMail.DEFAULTS, ...overrides }); }
}

export class Dagger extends Weapon {
  static readonly DEFAULTS: WeaponProps = srdWeapon("Dagger");
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Dagger.DEFAULTS, ...overrides }); }
}

export class Warhammer extends Weapon {
  static readonly DEFAULTS: WeaponProps = srdWeapon("Warhammer");
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Warhammer.DEFAULTS, ...overrides }); }
}

export class Torch extends Weapon {
  static readonly DEFAULTS: WeaponProps = {
    id: "torch", name: "Torch", description: "1d4 bludgeoning. Light, simple. Sheds light in a 20-foot radius while held.",
    quantity: 1, cost: 1, weight: 1, damage: "1d4", damageType: "bludgeoning", attackBonus: 0, range: 5,
    properties: ["light", "simple"], lightEmissionRangeFt: 20,
  };
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Torch.DEFAULTS, ...overrides }); }
}

/** 2024 PHB artisan's tools, 10 GP, 5 lb. What a Wizard needs to copy a Spell Scroll into a spellbook (rules/spellScrolls.ts). */
export const calligraphersSupplies = (): Item => new Item({
  id: "calligraphers-supplies", name: "Calligrapher's Supplies", type: "item",
  description: "Inks, quills and fine paper. A Wizard needs them to copy a Spell Scroll into their spellbook.",
  quantity: 1, cost: 10, weight: 5,
});

export class HealersKit extends Consumable {
  static readonly DEFAULTS: ConsumableProps = {
    id: "healers-kit", name: "Healer's Kit", description: "Origin feat Healer: tend a creature within 5ft for HP (batch of 10 uses).",
    quantity: 10, cost: 5, weight: 0.3, effect: "Tend a creature within 5ft for HP (Origin feat Healer).", actionCost: "action",
  };
  constructor(overrides: Partial<ConsumableProps> = {}) { super({ ...HealersKit.DEFAULTS, ...overrides }); }
}

export class Lockpick extends Consumable {
  static readonly DEFAULTS: ConsumableProps = {
    id: "lockpick", name: "Lockpick",
    description: "Consumed on use. Rolls a DEX (Thieves' Tools) check against a locked door within 5ft — success unlocks it (batch of 5).",
    quantity: 5, cost: 5, weight: 0.2, effect: "DEX (Thieves' Tools) check to unlock a door within 5ft.", actionCost: "action",
  };
  constructor(overrides: Partial<ConsumableProps> = {}) { super({ ...Lockpick.DEFAULTS, ...overrides }); }
}

export class TrapDisarmKit extends Consumable {
  static readonly DEFAULTS: ConsumableProps = {
    id: "trap-disarm-kit", name: "Trap Disarm Kit",
    description: "Consumed on use. Rolls a DEX (Thieves' Tools) check against a discovered trap within 5ft — success removes it safely (batch of 3).",
    quantity: 3, cost: 10, weight: 0.5, effect: "DEX (Thieves' Tools) check to safely remove a discovered trap within 5ft.", actionCost: "action",
  };
  constructor(overrides: Partial<ConsumableProps> = {}) { super({ ...TrapDisarmKit.DEFAULTS, ...overrides }); }
}

/** Revivify's material component — consumed by the spell (reviveCharacter matches it by name, so a
 * DM-given "Diamond" counts too). Not sold in the character-creation shop — found or bought in play. */
export class Diamond extends Item {
  static readonly DEFAULTS: ItemProps = {
    id: "diamond", name: "Diamond", type: "item",
    description: "A diamond worth 300 GP. Consumed as Revivify's material component.",
    quantity: 1, cost: 300,
  };
  constructor(overrides: Partial<ItemProps> = {}) { super({ ...Diamond.DEFAULTS, ...overrides }); }
}

export class Greataxe extends Weapon {
  static readonly DEFAULTS: WeaponProps = srdWeapon("Greataxe");
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Greataxe.DEFAULTS, ...overrides }); }
}

// ── Spellcasting foci (2024 PHB) — any class may use any focus here (a deliberate simplification over RAW's per-class focus types).

export class Orb extends Item {
  static readonly DEFAULTS: ItemProps = {
    id: "orb", name: "Orb", type: "item", focusKind: "orb", orbLegend: 0,
    description: "Arcane focus. Message at will; at 250 Legend: Clairvoyance, 600: Sending, 1000: Scrying. Each leveled spell once per day, refreshing at dawn. No spell slot required. While held, spell kills and won fights each grant 1 Legend. While equipped: -1 to spell attack rolls; spell save DCs are unchanged.",
    quantity: 1, cost: 20, weight: 3, spellcastingFocus: true,
  };
  constructor(overrides: Partial<ItemProps> = {}) { super({ ...Orb.DEFAULTS, ...overrides }); }
}

/** Keep existing orbs' carried rules text current as their progression rules evolve. */
export function refreshOrbText(items: Item[] | undefined): void {
  for (const item of flattenInventory(items ?? [])) {
    if (item.focusKind === 'orb' || (item.spellcastingFocus && (item.id === 'orb' || (item.iconName ?? item.name) === 'Orb'))) {
      item.focusKind = 'orb';
      item.description = Orb.DEFAULTS.description;
    }
    const ladder = ladderKind(item);
    if (ladder) {
      item.focusKind = ladder;
      item.description = (ladder === 'rod' ? Rod : Crystal).DEFAULTS.description;
    }
  }
}

export class Wand extends Item {
  static readonly DEFAULTS: ItemProps = {
    id: "wand", name: "Wand", type: "item",
    description: "Arcane focus. Replaces free, non-consumed Material components.",
    quantity: 1, cost: 10, weight: 1, spellcastingFocus: true,
  };
  constructor(overrides: Partial<ItemProps> = {}) { super({ ...Wand.DEFAULTS, ...overrides }); }
}

/** One Wand per core — same price and weight as a plain Wand; the core's drawback pays for its boon. Numbers are at a normal
 * wand's respect (50); the tier moves them all (wandCores.ts). */
export const CORED_WANDS: Wand[] = (Object.keys(WAND_CORES) as WandCoreKey[]).map(key => {
  const core = WAND_CORES[key];
  const initiative = "initiative" in core ? ` +${core.initiative} to Initiative while held.` : "";
  const ac = "acBonus" in core ? ` ${core.school} spells you cast grant +${core.acBonus} more AC (Mage Armor, Shield).` : "";
  const damage = "damageBonus" in core ? ` +${core.damageBonus} damage on every ${core.school} damage roll (each dart, each creature in the area).` : "";
  const drain = "drain" in core ? ` You regain ${core.drain} HP for each enemy you deal necrotic damage to.` : "";
  const shift = "damageTypeTiers" in core ? ` Before casting a spell that deals damage you can change its damage type: ${core.damageTypeTiers[0]!.join(", ")} at first, more as it comes to respect you.` : "";
  const penalty = "targetPenalty" in core ? ` Every enemy you target with a ${core.school} spell, whether it saves or not, takes -${core.targetPenalty} on its attack rolls and saving throws until your next turn starts.` : "";
  const skills = "skills" in core ? ` +1 to ${core.skills.join(", ")} checks while held.` : "";
  const castTempHp = "castTempHp" in core ? ` Casting a ${core.school} spell gives you ${core.castTempHp} Temporary HP, and ${core.school} spells that grant Temporary HP grant ${core.castTempHp} more.` : "";
  return new Wand({
    id: `wand-${key}`, name: `${core.name} Wand`, wandCore: key, respect: WAND_RESPECT.start,
    description: `${core.lore} Arcane focus. While held: +1 to spell attack rolls and spell save DC for ${core.school} spells, -1 for every other school.${initiative}${ac}${damage}${drain}${castTempHp}${penalty}${skills}${shift} It respects ${core.likes}; it scorns ${core.dislikes}. Earn its respect and every bonus grows; lose it all and it won't cast for you.`,
  });
});

/** A cored wand's description as the catalogue words it now: a wand carries its text with it, so one bought before the
 * text changed would keep the old one. Mutates the items (containers' contents too); read-time repair (api storage.ts). */
export function refreshWandText(items: Item[] | undefined): void {
  for (const item of flattenInventory(items ?? [])) {
    const now = item.wandCore && CORED_WANDS.find(w => w.wandCore === item.wandCore);
    if (now) item.description = now.description;
  }
}

export class Crystal extends Item {
  static readonly DEFAULTS: ItemProps = {
    id: "crystal", name: "Crystal", type: "item", focusKind: "crystal", orbLegend: 0,
    description: "Arcane focus. Ray of Frost at will; at 250 Legend: Magic Missile, 600: Scorching Ray, 1000: Lightning Bolt. Each leveled spell once per Long Rest, at its own level only (no upcasting). No spell slot required. While held, spell kills and won fights each grant 1 Legend. While equipped: -1 to spell save DCs; spell attack rolls are unchanged.",
    quantity: 1, cost: 10, weight: 1, spellcastingFocus: true,
  };
  constructor(overrides: Partial<ItemProps> = {}) { super({ ...Crystal.DEFAULTS, ...overrides }); }
}

export class Rod extends Item {
  static readonly DEFAULTS: ItemProps = {
    id: "rod", name: "Rod", type: "item", focusKind: "rod", orbLegend: 0,
    description: "Arcane focus. Shocking Grasp at will; at 250 Legend: Entangle, 600: Hold Person, 1000: Slow. Each leveled spell once per Long Rest, at its own level only (no upcasting). No spell slot required. While held, spell kills and won fights each grant 1 Legend. While equipped: -1 to spell attack rolls; spell save DCs are unchanged.",
    quantity: 1, cost: 10, weight: 2, spellcastingFocus: true,
  };
  constructor(overrides: Partial<ItemProps> = {}) { super({ ...Rod.DEFAULTS, ...overrides }); }
}

/** Arcane focus that is also a Quarterstaff — a mage staff: its wielder's spell kills count toward its legend (rules/weaponLegend.ts). */
export class Staff extends Weapon {
  static readonly DEFAULTS: WeaponProps = {
    ...srdWeapon("Quarterstaff"), id: "staff", name: "Staff",
    description: `Arcane focus. Replaces free, non-consumed Material components. ${srdWeapon("Quarterstaff").description}`,
    cost: 5, weight: 4, spellcastingFocus: true,
  };
  constructor(overrides: Partial<WeaponProps> = {}) { super({ ...Staff.DEFAULTS, ...overrides }); }
}

export class HolySymbol extends Item {
  static readonly DEFAULTS: ItemProps = {
    id: "holy-symbol", name: "Holy Symbol", type: "item",
    description: "Holy symbol (Cleric, Paladin). Replaces free, non-consumed Material components — and is Bless's 5 GP component.",
    quantity: 1, cost: 5, weight: 1, spellcastingFocus: true,
  };
  constructor(overrides: Partial<ItemProps> = {}) { super({ ...HolySymbol.DEFAULTS, ...overrides }); }
}

export class DruidicFocus extends Item {
  static readonly DEFAULTS: ItemProps = {
    id: "druidic-focus", name: "Druidic Focus", type: "item",
    description: "Sprig of mistletoe (Druid, Ranger). Replaces free, non-consumed Material components.",
    quantity: 1, cost: 1, weight: 0, spellcastingFocus: true,
  };
  constructor(overrides: Partial<ItemProps> = {}) { super({ ...DruidicFocus.DEFAULTS, ...overrides }); }
}

export class Lute extends Item {
  static readonly DEFAULTS: ItemProps = {
    id: "lute", name: "Lute", type: "item",
    description: "Musical instrument; a Bard's spellcasting focus. Replaces free, non-consumed Material components.",
    quantity: 1, cost: 35, weight: 2, spellcastingFocus: true,
  };
  constructor(overrides: Partial<ItemProps> = {}) { super({ ...Lute.DEFAULTS, ...overrides }); }
}

/** A Container that is also a focus — its Material stand-in works for every class. Not sold — granted at character creation holding every material the picked spells need (see grantComponentPouch). */
export class ComponentPouch extends Container {
  static readonly DEFAULTS: ContainerProps = {
    id: "component-pouch", name: "Component Pouch",
    description: "Spellcasting focus for any class. Holds spell materials.",
    quantity: 1, cost: 25, weight: 2, spellcastingFocus: true, maxWeight: 5,
  };
  constructor(overrides: Partial<ContainerProps> = {}) { super({ ...ComponentPouch.DEFAULTS, ...overrides }); }
}

/** Pact of the Blade's conjurable Simple/Martial Melee weapons — every SRD melee weapon (the Torch is a light source first). */
export const PACT_WEAPON_CHOICES: WeaponProps[] = Object.values(SRD_WEAPONS).filter(w => w.range <= 10);
