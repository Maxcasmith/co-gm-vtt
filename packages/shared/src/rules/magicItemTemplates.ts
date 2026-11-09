// Templates: official magic items built from parts — starting points in the builder, and the fixtures the point costs are
// calibrated against (each must land at its official rarity — magicItemPoints.selfcheck.ts).
import type { ItemDesign } from "../types/magicItems.ts";
import type { Rarity } from "./magicItemPoints.ts";
import { RUNE_DESIGNS } from "../types/runeDesigns.ts";

export const ITEM_TEMPLATES: (ItemDesign & { rarity: Rarity })[] = [
  {
    name: "Talking Doll", rarity: "Common", base: { kind: "wondrous", form: "figure" },
    description: "A stuffed doll that repeats what its owner taught it.",
    parts: [{ kind: "narrative", tier: 1, text: "Taught up to six phrases during a Short Rest, it says one aloud whenever a chosen thing happens near it." }, { kind: "attunement" }],
  },
  {
    name: "Bag of Holding", rarity: "Uncommon", base: { kind: "wondrous", form: "bag" },
    description: "A cloth bag far larger inside than out.",
    parts: [{ kind: "container", lb: 500 }],
  },
  {
    name: "Cloak of Protection", rarity: "Uncommon", base: { kind: "wondrous", form: "cloak" },
    parts: [{ kind: "bonus", to: "ac", amount: 1 }, { kind: "bonus", to: "saves", amount: 1 }, { kind: "attunement" }],
  },
  {
    name: "Pipes of Haunting", rarity: "Uncommon", base: { kind: "wondrous", form: "instrument" }, dc: 15,
    charges: { max: 3, recharge: "dawn", dice: "1d3" },
    parts: [
      { kind: "requires", proficiency: "wind instruments" },
      { kind: "power", name: "Haunting Tune", action: "action", cost: 1, effect: { target: "area", area: { shape: "sphere", sizeFt: 30 }, save: "wis", condition: "Frightened", rounds: 10, repeatSave: true } },
    ],
  },
  {
    name: "Wand of Magic Missiles", rarity: "Uncommon", base: { kind: "wondrous", form: "wand" },
    charges: { max: 7, recharge: "dawn", dice: "1d6+1" },
    parts: [{ kind: "castSpell", spell: "Magic Missile", level: 1, cost: 1 }],
  },
  {
    name: "Periapt of Wound Closure", rarity: "Uncommon", base: { kind: "wondrous", form: "amulet" },
    parts: [
      { kind: "trigger", when: "onDown", effect: { target: "self", stabilize: true } },
      { kind: "narrative", tier: 2, text: "Whenever its wearer rolls a Hit Die to regain Hit Points, they regain twice as many." },
      { kind: "attunement" },
    ],
  },
  {
    name: "Ring of Resistance", rarity: "Rare", base: { kind: "wondrous", form: "ring" },
    parts: [{ kind: "resistance", damageType: "Fire" }, { kind: "attunement" }],
  },
  // A rune and a ward to start from (all ten built-in ones are RUNE_DESIGNS: loot's and a Mystic's).
  { ...RUNE_DESIGNS.fire, rarity: "Uncommon" },
  { ...RUNE_DESIGNS.fireWard, rarity: "Uncommon" },
];
