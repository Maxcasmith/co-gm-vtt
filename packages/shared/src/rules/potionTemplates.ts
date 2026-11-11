// Alchemy templates: official 2024 DMG potions built from parts, BG3-style elixirs (they last until a Long Rest), the
// everyday brews a party makes again and again, and ingested poisons. Starting points in the Alchemy tab, the stock an
// Apothecary sells (Common and Uncommon), and fixtures the potion point costs are calibrated against — each must land at
// its rarity (magicItemPoints.selfcheck.ts). Poisons are rated by the same points; the 2024 DMG prices them by hand.
import { HEALING_POTION_TIERS } from "../types/itemCatalog.ts";
import type { ItemDesign } from "../types/magicItems.ts";
import type { Rarity } from "./magicItemPoints.ts";

export type PotionTemplate = ItemDesign & { rarity: Rarity; group: "Healing" | "Potions" | "Elixirs" | "Everyday" | "Poisons" };
type Spec = Omit<PotionTemplate, "base">;

const healing = (name: string, dice: string, rarity: Rarity, description: string): Spec =>
  ({ name, rarity, group: "Healing", description, parts: [{ kind: "drink", effect: { target: "self", heal: dice } }] });
const giantStrength = (giant: string, score: number, rarity: Rarity): Spec => ({
  name: `Potion of ${giant} Giant Strength`, rarity, group: "Potions", duration: "1h",
  description: "A sliver of fingernail drifts in the cloudy liquid.", parts: [{ kind: "abilityScore", ability: "str", score }],
});

const SPECS: Spec[] = [
  healing("Potion of Healing", HEALING_POTION_TIERS.healing, "Common", "A red liquid that glimmers when agitated."),
  healing("Potion of Greater Healing", HEALING_POTION_TIERS.greater, "Uncommon", "A deeper red, warm to the touch."),
  healing("Potion of Superior Healing", HEALING_POTION_TIERS.superior, "Rare", "Crimson, and it hums faintly."),
  healing("Potion of Supreme Healing", HEALING_POTION_TIERS.supreme, "Very Rare", "Dark as garnet, and heavy in the hand."),

  { name: "Potion of Climbing", rarity: "Common", group: "Potions", duration: "1h", description: "Separated brown, silver and gray layers.",
    parts: [{ kind: "movement", mode: "climb" }, { kind: "advantage", ability: "str" }] },
  { name: "Potion of Growth", rarity: "Uncommon", group: "Potions", duration: "10min", description: "A tiny bead in it swells and shrinks.",
    parts: [{ kind: "advantage", ability: "str" }, { kind: "narrative", tier: 2, text: "You're enlarged: one size larger, and your weapon attacks deal an extra 1d4 damage." }] },
  { name: "Potion of Resistance", rarity: "Uncommon", group: "Potions", duration: "1h", description: "Its colour shifts with the damage it wards.",
    parts: [{ kind: "resistance", damageType: "Fire" }] },
  { name: "Potion of Water Breathing", rarity: "Uncommon", group: "Potions", duration: "1h", description: "Cloudy green, smelling of the sea, with a bubble rising in it.",
    parts: [{ kind: "waterBreathing" }] },
  giantStrength("Hill", 21, "Uncommon"),
  { name: "Potion of Heroism", rarity: "Rare", group: "Potions", duration: "1h", description: "Blue, and it bubbles and steams as if boiling.",
    parts: [{ kind: "drink", effect: { target: "self", tempHp: "10" } }, { kind: "rollBonus", die: 4 }] },
  { name: "Potion of Invisibility", rarity: "Rare", group: "Potions", duration: "1h", description: "Its container looks empty but feels full.",
    parts: [{ kind: "invisible" }] },
  { name: "Potion of Invulnerability", rarity: "Rare", group: "Potions", duration: "1min", description: "A syrupy liquid that looks like liquefied iron.",
    parts: [{ kind: "resistance", damageType: "All" }] },
  { name: "Elixir of Health", rarity: "Rare", group: "Potions", description: "Clear red, with tiny bubbles of light in it.",
    parts: [{ kind: "cure", conditions: ["Blinded", "Deafened", "Paralyzed", "Poisoned"] }] },
  giantStrength("Frost", 23, "Rare"),
  giantStrength("Fire", 25, "Rare"),
  { name: "Potion of Speed", rarity: "Very Rare", group: "Potions", duration: "1min", description: "Yellow, streaked with black, swirling on its own.",
    parts: [{ kind: "bonus", to: "ac", amount: 2 }, { kind: "speed", ft: 30 }, { kind: "narrative", tier: 3, text: "Hasted: Advantage on Dexterity saving throws, and an extra action each turn to Attack (one attack only), Dash, Disengage, Hide or Utilize." }] },
  { name: "Potion of Flying", rarity: "Very Rare", group: "Potions", duration: "1h", description: "Clear, with white wisps floating in it.",
    parts: [{ kind: "movement", mode: "fly" }] },
  giantStrength("Cloud", 27, "Very Rare"),
  giantStrength("Storm", 29, "Legendary"),

  { name: "Elixir of Barkskin", rarity: "Uncommon", group: "Elixirs", duration: "longRest", description: "Green-brown, smelling of wet bark.",
    parts: [{ kind: "acFloor", ac: 16 }] },
  { name: "Elixir of Vigilance", rarity: "Uncommon", group: "Elixirs", duration: "longRest", description: "Bitter and black, like strong coffee.",
    parts: [{ kind: "initiative", amount: 5 }] },
  { name: "Elixir of Darkvision", rarity: "Uncommon", group: "Elixirs", duration: "longRest", description: "Ink-dark, with a pale glint at its heart.",
    parts: [{ kind: "darkvision", ft: 60 }] },
  { name: "Elixir of Fire Resistance", rarity: "Uncommon", group: "Elixirs", duration: "longRest", description: "Orange, and cool however long it's held.",
    parts: [{ kind: "resistance", damageType: "Fire" }] },

  { name: "Antidote", rarity: "Common", group: "Everyday", description: "A sharp, green tonic that burns going down.",
    parts: [{ kind: "cure", conditions: ["Poisoned"] }] },
  { name: "Draught of Fortitude", rarity: "Common", group: "Everyday", description: "Thick and salty; it settles the stomach and the nerves.",
    parts: [{ kind: "drink", effect: { target: "self", tempHp: "2d4" } }] },
  { name: "Fleetfoot Tonic", rarity: "Common", group: "Everyday", duration: "1h", description: "Fizzing, and it leaves the legs tingling.",
    parts: [{ kind: "speed", ft: 10 }] },
  { name: "Swimmer's Draught", rarity: "Common", group: "Everyday", duration: "1h", description: "Briny, with a slick of oil on top.",
    parts: [{ kind: "movement", mode: "swim" }] },
  { name: "Glowdraught", rarity: "Common", group: "Everyday", duration: "1h", description: "Your skin gives off a soft, steady light.",
    parts: [{ kind: "light", ft: 20 }] },

  { name: "Basic Poison", rarity: "Common", group: "Poisons", description: "A vial of dark, oily venom — best on a blade or an arrowhead.",
    parts: [{ kind: "drink", effect: { target: "self", damage: { dice: "1d4", type: "Poison" } } }] },
  { name: "Potion of Poison", rarity: "Uncommon", group: "Poisons", duration: "1h", dc: 13, description: "Looks, smells and tastes like a healing potion.",
    parts: [{ kind: "drink", effect: { target: "self", save: "con", damage: { dice: "3d6", type: "Poison" }, condition: "Poisoned" } }] },
  { name: "Assassin's Blood", rarity: "Uncommon", group: "Poisons", duration: "1h", dc: 13, description: "Tasteless, and it vanishes into wine.",
    parts: [{ kind: "drink", effect: { target: "self", save: "con", damage: { dice: "1d12", type: "Poison" }, condition: "Poisoned" } }] },
  { name: "Pale Tincture", rarity: "Uncommon", group: "Poisons", duration: "1h", dc: 13, description: "A pale, faintly bitter syrup.",
    parts: [{ kind: "drink", effect: { target: "self", save: "con", damage: { dice: "1d6", type: "Poison" }, condition: "Poisoned" } }] },
  { name: "Torpor", rarity: "Uncommon", group: "Poisons", duration: "1h", dc: 15, description: "A grey powder that dissolves in any drink.",
    parts: [{ kind: "drink", effect: { target: "self", save: "con", condition: "Incapacitated" } }] },
  { name: "Truth Serum", rarity: "Uncommon", group: "Poisons", duration: "1h", dc: 13, description: "Clear and odourless.",
    parts: [{ kind: "drink", effect: { target: "self", save: "con", condition: "Poisoned" } }, { kind: "narrative", tier: 2, text: "While Poisoned this way, the drinker can't knowingly tell a lie." }] },
];

export const POTION_TEMPLATES: PotionTemplate[] = SPECS.map(s => ({ ...s, base: { kind: "potion" } }));
