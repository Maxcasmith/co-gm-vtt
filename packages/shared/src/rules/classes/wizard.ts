import type { ClassProgression, LevelChoice, Subclass } from "./common.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, steps, subclassLevel } from "./common.ts";

const WIZARD_SCHOLAR_SKILLS = ["Arcana", "History", "Investigation", "Medicine", "Nature", "Religion"];

export const wizard: ClassProgression = {
  cantrips: steps([3, 1], [4, 4], [5, 10]),
  prepared: [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 18, 19, 21, 22, 23, 24, 25],
  spellbook: true,
  levels: {
    1: {
      features: [
        { name: "Spellcasting", description: "As a student of arcane magic you have a spellbook and can prepare spells from it each Long Rest. Intelligence is your spellcasting ability. You begin with six level 1 spells in your book, and add two Wizard spells to it every level." },
        { name: "Ritual Adept", description: "You can cast any spell in your spellbook that has the Ritual tag as a Ritual, without needing it prepared." },
        { name: "Arcane Recovery", description: "Once per Long Rest when you finish a Short Rest, you can recover expended spell slots with a combined level equal to or less than half your Wizard level (rounded up), none of them level 6 or higher." },
      ],
    },
    2: {
      features: [{ name: "Scholar", description: "You gain Expertise in one of Arcana, History, Investigation, Medicine, Nature, or Religion — a skill you're proficient in." }],
      choices: [{ kind: "expertise", count: 1, skills: WIZARD_SCHOLAR_SKILLS }],
    },
    3: subclassLevel("Wizard"),
    4: ASI_LEVEL,
    5: { features: [{ name: "Memorize Spell", description: "Whenever you finish a Short Rest, you can swap one of your prepared spells for another level 1+ spell in your spellbook." }] },
    6: { features: [] },
    7: { features: [] },
    8: ASI_LEVEL,
    9: { features: [] },
    10: { features: [] },
    11: { features: [] },
    12: ASI_LEVEL,
    13: { features: [] },
    14: { features: [] },
    15: { features: [] },
    16: ASI_LEVEL,
    17: { features: [] },
    18: {
      features: [{ name: "Spell Mastery", description: "Choose a level 1 and a level 2 spell in your spellbook that have a casting time of an action. You always have them prepared and can cast them at their lowest level without a slot." }],
      choices: [
        { kind: "spell", key: "Spell Mastery (1st)", label: "Spell Mastery — level 1 spell", count: 1, spellLevel: 1, actionOnly: true },
        { kind: "spell", key: "Spell Mastery (2nd)", label: "Spell Mastery — level 2 spell", count: 1, spellLevel: 2, actionOnly: true },
      ],
    },
    19: EPIC_BOON_LEVEL,
    20: {
      features: [{ name: "Signature Spells", description: "Choose two level 3 spells in your spellbook. You always have them prepared and can cast each once at level 3 without a slot, regaining them on a Short or Long Rest." }],
      choices: [{ kind: "spell", key: "Signature Spells", label: "Signature Spells", count: 2, spellLevel: 3 }],
    },
  },
};

/** Evoker 3 Evocation Savant: Wizard Evocation spells (level 1+, up to what the slots reach) into the spellbook for free. */
const EVOCATION_SAVANT = (count: number): LevelChoice => ({
  kind: "spell", key: "Evocation Savant", label: "Evocation Savant", count, spellLevel: "castable", minLevel: 1, prepare: true, school: "Evocation", toSpellbook: true,
});

export const evoker: Subclass = {
  name: "Evoker",
  short: "Evoker",
  class: "Wizard",
  source: "srd",
  description: "Create explosive elemental effects.",
  levels: {
    3: {
      features: [
        { name: "Evocation Savant", description: "Choose two Evocation spells of level 2 or lower from the Wizard list and add them to your spellbook for free; each new spell level you gain access to adds one more." },
        { name: "Potent Cantrip", description: "When you cast a cantrip at a creature and you miss with the attack roll or the target succeeds on its save, the target still takes half the cantrip's damage (if any), but no other effect of the cantrip." },
      ],
      choices: [EVOCATION_SAVANT(2)],
    },
    // "Whenever you gain access to a new level of spell slots in this class": one more, free, at each.
    ...Object.fromEntries([5, 7, 9, 11, 13, 15, 17].map(l => [l, { features: [], choices: [EVOCATION_SAVANT(1)] }])),
    6: { features: [{ name: "Sculpt Spells", description: "When you cast an Evocation spell affecting others you can see, choose up to 1 + the spell's level of them: they automatically succeed on its save and take no damage from it." }] },
    10: { features: [{ name: "Empowered Evocation", description: "Add your Intelligence modifier to one damage roll of any Wizard Evocation spell you cast." }] },
    14: { features: [{ name: "Overchannel", description: "When you cast a level 1-5 Wizard spell that deals damage, it deals maximum damage. After the first use each Long Rest, further uses deal you Necrotic damage that grows each time." }] },
  },
};
