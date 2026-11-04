import type { ClassProgression, Subclass } from "./common.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, FULL_CASTER_PREPARED, steps, subclassLevel } from "./common.ts";

export const bard: ClassProgression = {
  cantrips: steps([2, 1], [3, 4], [4, 10]),
  prepared: FULL_CASTER_PREPARED,
  columns: [
    { label: "Bardic Die", values: steps(["d6", 1], ["d8", 5], ["d10", 10], ["d12", 15]) },
  ],
  levels: {
    1: {
      features: [
        { name: "Bardic Inspiration", description: "As a Bonus Action you can give one creature within 60 feet a Bardic Inspiration die (d6, growing with level). The creature can add the die to one ability check, attack roll, or saving throw within the next hour. Uses equal to your Charisma modifier (minimum 1) per Long Rest." },
        { name: "Spellcasting", description: "You have learned to cast spells through your bardic arts. Charisma is your spellcasting ability. You can cast any of your prepared Bard spells using your spell slots." },
      ],
      // Only ever reached by multiclassing in — creation asks for these itself (2024 PHB Multiclassing).
      choices: [{ kind: "skill", count: 1, skills: [] }],
    },
    2: {
      features: [
        { name: "Expertise", description: "You gain Expertise in two of your skill proficiencies of your choice." },
        { name: "Jack of All Trades", description: "You can add half your Proficiency Bonus (round down) to any ability check that uses a skill you lack proficiency in." },
      ],
      choices: [{ kind: "expertise", count: 2 }],
    },
    3: subclassLevel("Bard"),
    4: ASI_LEVEL,
    5: { features: [{ name: "Font of Inspiration", description: "You regain all expended Bardic Inspiration uses when you finish a Short or Long Rest, and you can expend a spell slot to regain one use." }] },
    6: { features: [] },
    7: { features: [{ name: "Countercharm", description: "When you or a creature within 30 feet fails a save against the Charmed or Frightened condition, you can take a Reaction to let them reroll it with Advantage." }] },
    8: ASI_LEVEL,
    9: { features: [{ name: "Expertise", description: "You gain Expertise in two more of your skill proficiencies." }], choices: [{ kind: "expertise", count: 2 }] },
    10: { features: [{ name: "Magical Secrets", description: "Whenever you prepare Bard spells, you can choose them from the Bard, Cleric, Druid, and Wizard spell lists." }] },
    11: { features: [] },
    12: ASI_LEVEL,
    13: { features: [] },
    14: { features: [] },
    15: { features: [] },
    16: ASI_LEVEL,
    17: { features: [] },
    18: { features: [{ name: "Superior Inspiration", description: "When you roll Initiative, you regain expended Bardic Inspiration uses until you have two." }] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Words of Creation", description: "You always have Power Word Heal and Power Word Kill prepared, and can target a second creature within 10 feet of the first when you cast either." }], spells: ["Power Word Heal", "Power Word Kill"], spellSource: "Words of Creation" },
  },
};

export const collegeOfLore: Subclass = {
  name: "College of Lore",
  short: "Lore",
  class: "Bard",
  source: "srd",
  description: "Plumb the depths of magical knowledge.",
  levels: {
    3: {
      features: [
        { name: "Bonus Proficiencies", description: "You gain proficiency with three skills of your choice." },
        { name: "Cutting Words", description: "When a creature you can see within 60 feet damages you or succeeds on an ability check or attack roll, you can take a Reaction to expend a Bardic Inspiration use and subtract the die from the roll." },
      ],
      choices: [{ kind: "skill", count: 3, skills: [] }],
    },
    6: {
      features: [{ name: "Magical Discoveries", description: "You learn two spells of your choice from the Cleric, Druid, or Wizard spell lists. They're always prepared." }],
      choices: [{ kind: "spell", key: "Magical Discoveries", label: "Magical Discoveries", count: 2, spellLevel: "castable", prepare: true, fromClasses: ["Cleric", "Druid", "Wizard"] }],
    },
    14: { features: [{ name: "Peerless Skill", description: "When you fail an ability check or attack roll, you can expend a Bardic Inspiration use to add the die; the use isn't expended if you still fail." }] },
  },
};
