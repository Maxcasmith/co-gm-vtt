import type { ClassProgression, LevelChoice, Subclass } from "./common.ts";
import { PRIMAL_ORDERS } from "../srd.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, FULL_CASTER_PREPARED, steps, subclassLevel } from "./common.ts";
import { WILD_SHAPE_FORMS, WILD_SHAPE_KEY, wildShapeLimits } from "../../types/wildShape.ts";

/** The forms learnable at Druid `level` (Beast Shapes table). */
const formsAt = (level: number) => Object.values(WILD_SHAPE_FORMS).filter(f => f.cr <= wildShapeLimits(level).maxCr && (wildShapeLimits(level).fly || !f.fly))
  .map(f => ({ name: f.name, description: `${f.size} Beast, CR ${f.cr > 0 && f.cr < 1 ? `1/${Math.round(1 / f.cr)}` : f.cr}: AC ${f.ac}, Speed ${f.speedFt} ft${f.fly ? ", flies" : ""}, ${f.attack.name} +${f.attack.bonus}.` }));
/** The Known Forms the table adds at `level` (4 at 2, +2 at 4 and 8), from the forms that level opens up. */
const newForms = (level: number): LevelChoice => ({
  kind: "option", key: WILD_SHAPE_KEY, label: "Wild Shape Forms", count: wildShapeLimits(level).known - (level > 2 ? wildShapeLimits(level - 1).known : 0), options: formsAt(level),
});

export const druid: ClassProgression = {
  cantrips: steps([2, 1], [3, 4], [4, 10]),
  prepared: FULL_CASTER_PREPARED,
  levels: {
    1: {
      features: [
        { name: "Primal Order", description: "You align yourself with one of two primal roles at 1st level. Magician grants an extra cantrip and access to the Druidic Focus spellcasting. Warden grants proficiency with Martial weapons and the Druidic language." },
        { name: "Spellcasting", description: "Attuned to the natural world, you can cast Druid spells. Wisdom is your spellcasting ability. You prepare spells each long rest from the full Druid spell list." },
        { name: "Druidic", description: "You know Druidic, the secret language of Druids. You can speak it and use it to leave hidden messages, which require a DC 15 Perception check to find and a DC 15 Arcana check to decode." },
      ],
      // Only ever reached by multiclassing in — creation asks for these itself (2024 PHB Multiclassing).
      choices: [{
        kind: "option", key: "Primal Order", label: "Primal Order", count: 1,
        options: PRIMAL_ORDERS.map(o => o.name === "Magician"
          ? { ...o, then: { kind: "spell" as const, key: "Magician", label: "Magician Cantrip", count: 1, spellLevel: 0, prepare: true, fromClasses: ["Druid"] } }
          : o),
      }],
    },
    2: {
      features: [
        { name: "Wild Shape", description: "As a Bonus Action you shape-shift into a Beast form you've learned (CR 1/4 at first, rising with level) for hours equal to half your Druid level, gaining Temporary Hit Points equal to your Druid level. Regain one use on a Short Rest, all on a Long Rest." },
        { name: "Wild Companion", description: "You can expend a spell slot or a Wild Shape use to cast Find Familiar without Material components; the familiar is a Fey and vanishes after a Long Rest." },
      ],
      choices: [newForms(2)],
      // Wild Companion: Find Familiar, paid with a Wild Shape use (freeCastKeyForSpell) or a slot, no Material component.
      spells: ["Find Familiar"],
      spellSource: "Wild Companion",
    },
    3: subclassLevel("Druid"),
    4: {
      features: [...ASI_LEVEL.features, { name: "Wild Shape Improvement", description: "You know two more Beast forms (six), and can turn into a Beast of Challenge Rating 1/2 or lower." }],
      choices: [...ASI_LEVEL.choices!, newForms(4)],
    },
    5: { features: [{ name: "Wild Resurgence", description: "Once per turn, if you have no Wild Shape uses left you can expend a spell slot to regain one, and once per Long Rest you can expend a Wild Shape use to regain a level 1 spell slot." }] },
    6: { features: [] },
    7: {
      features: [{ name: "Elemental Fury", description: "Choose Potent Spellcasting (add your Wisdom modifier to Druid cantrip damage) or Primal Strike (once per turn, +1d8 Cold, Fire, Lightning, or Thunder damage on a weapon or Beast-form hit)." }],
      choices: [{
        kind: "option", key: "Elemental Fury", label: "Elemental Fury", count: 1, options: [
          { name: "Potent Spellcasting", description: "Add your Wisdom modifier to the damage you deal with any Druid cantrip." },
          { name: "Primal Strike", description: "Once on each of your turns when you hit with a weapon or a Beast form's attack, deal an extra 1d8 Cold, Fire, Lightning, or Thunder damage (your choice)." },
        ],
      }],
    },
    8: { ...ASI_LEVEL, choices: [...ASI_LEVEL.choices!, newForms(8)] }, // two more forms: CR 1 and flyers open up
    9: { features: [] },
    10: { features: [] },
    11: { features: [] },
    12: ASI_LEVEL,
    13: { features: [] },
    14: { features: [] },
    15: { features: [{ name: "Improved Elemental Fury", description: "Potent Spellcasting extends the range of your 10-foot-or-more cantrips by 300 feet, or Primal Strike's extra damage becomes 2d8." }] },
    16: ASI_LEVEL,
    17: { features: [] },
    18: { features: [{ name: "Beast Spells", description: "While in Wild Shape, you can cast spells that don't have a Material component with a cost or that's consumed." }] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Archdruid", description: "Whenever you roll Initiative you regain one expended Wild Shape use. Once per Long Rest you can turn Wild Shape uses into one spell slot (2 spell levels per use), and you age only one year for every ten." }] },
  },
};

// Circle of the Land: always-prepared spells follow the land picked at level 3. Only that land's
// lists are granted (at 3/5/7/9); re-picked on a Long Rest via the after-rest overlay (rules/restChoices.ts).
const LAND_SPELLS: Record<string, Record<number, string[]>> = {
  Arid: { 3: ["Blur", "Burning Hands", "Fire Bolt"], 5: ["Fireball"], 7: ["Blight"], 9: ["Wall of Stone"] },
  Polar: { 3: ["Fog Cloud", "Hold Person", "Ray of Frost"], 5: ["Sleet Storm"], 7: ["Ice Storm"], 9: ["Cone of Cold"] },
  Temperate: { 3: ["Misty Step", "Shocking Grasp", "Sleep"], 5: ["Lightning Bolt"], 7: ["Freedom of Movement"], 9: ["Tree Stride"] },
  Tropical: { 3: ["Acid Splash", "Ray of Sickness", "Web"], 5: ["Stinking Cloud"], 7: ["Polymorph"], 9: ["Insect Plague"] },
};

/** The Circle of the Land spells a Druid of `druidLevel` has, from the land they picked. */
export function landCircleSpells(land: string | undefined, druidLevel: number): string[] {
  const lists = land ? LAND_SPELLS[land] : undefined;
  return lists ? Object.entries(lists).filter(([lvl]) => Number(lvl) <= druidLevel).flatMap(([, s]) => s) : [];
}

export const circleOfTheLand: Subclass = {
  name: "Circle of the Land",
  short: "Land",
  class: "Druid",
  source: "srd",
  description: "Celebrate connection to the natural world.",
  levels: {
    3: {
      features: [
        { name: "Circle of the Land Spells", description: "Choose a land — Arid, Polar, Temperate, or Tropical. You always have that land's circle spells prepared, gaining more at Druid levels 5, 7, and 9." },
        { name: "Land's Aid", description: "As a Magic action, expend a Wild Shape use: creatures in a 10-foot Sphere within 60 feet make a Constitution save or take 2d6 Necrotic damage (half on success), and one creature you choose regains 2d6 Hit Points. Scales at levels 10 and 14." },
      ],
      choices: [{
        kind: "option", key: "Land", label: "Circle Land", count: 1, options: Object.keys(LAND_SPELLS).map(land => ({
          name: land, description: Object.values(LAND_SPELLS[land]!).flat().join(", "),
        })),
      }],
    },
    6: { features: [{ name: "Natural Recovery", description: "You can cast one of your circle spells without a slot once per Long Rest, and when you finish a Short Rest you can recover spell slots totalling up to half your Druid level (none 6th level or higher), once per Long Rest." }] },
    10: { features: [{ name: "Nature's Ward", description: "You're immune to the Poisoned condition, and you have Resistance to a damage type tied to your land (Fire, Cold, Lightning, or Poison)." }] },
    14: { features: [{ name: "Nature's Sanctuary", description: "As a Magic action, expend a Wild Shape use to create a 15-foot Cube of spectral trees for 1 minute: you and allies in it have Half Cover and your Nature's Ward resistance." }] },
  },
};
