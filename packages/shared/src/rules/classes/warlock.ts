import type { ClassProgression, ProgressionLevel, Subclass } from "./common.ts";
import { DAMAGE_TYPES } from "../../types/combat.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, steps, subclassLevel } from "./common.ts";

/** Mystic Arcanum: one Warlock spell of `spellLevel`, cast once per Long Rest from its own pool (RESOURCE_DEFS mysticArcanumN) — the key is also its spellSources label. */
function mysticArcanum(spellLevel: number, ordinal: string): ProgressionLevel {
  const key = `Mystic Arcanum (${ordinal})`;
  return {
    features: [{ name: key, description: `Choose one level ${spellLevel} Warlock spell. You can cast it once without a spell slot, regaining the ability when you finish a Long Rest.` }],
    choices: [{ kind: "spell", key, label: key, count: 1, spellLevel, prepare: true }],
  };
}

export const warlock: ClassProgression = {
  cantrips: steps([2, 1], [3, 4], [4, 10]),
  prepared: [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15],
  invocations: [1, 3, 3, 3, 5, 5, 6, 6, 7, 7, 7, 8, 8, 8, 9, 9, 9, 10, 10, 10], // 2024 PHB: 9 at 15-17, the tenth at 18
  levels: {
    1: {
      features: [
        { name: "Eldritch Invocations", description: "In your study of occult lore you have unearthed eldritch invocations — fragments of forbidden knowledge. You gain one invocation of your choice, such as Pact of the Tome, and learn more as you gain Warlock levels." },
        { name: "Pact Magic", description: "Your arcane research and your patron's power give you a small number of high-level spell slots that refresh on a Short Rest. Charisma is your spellcasting ability." },
      ],
    },
    2: { features: [{ name: "Magical Cunning", description: "You can perform a 1-minute esoteric rite to regain expended Pact Magic slots, up to half your maximum (round up). Once per Long Rest." }] },
    3: subclassLevel("Warlock"),
    4: ASI_LEVEL,
    5: { features: [] },
    6: { features: [] },
    7: { features: [] },
    8: ASI_LEVEL,
    9: { features: [{ name: "Contact Patron", description: "You always have Contact Other Plane prepared, and once per Long Rest you can cast it without a slot to contact your patron, automatically succeeding on its save." }], spells: ["Contact Other Plane"], spellSource: "Contact Patron" },
    10: { features: [] },
    11: mysticArcanum(6, "6th"),
    12: ASI_LEVEL,
    13: mysticArcanum(7, "7th"),
    14: { features: [] },
    15: mysticArcanum(8, "8th"),
    16: ASI_LEVEL,
    17: mysticArcanum(9, "9th"),
    18: { features: [] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Eldritch Master", description: "When you use Magical Cunning, you regain all your expended Pact Magic spell slots." }] },
  },
};

export const fiendPatron: Subclass = {
  name: "Fiend Patron",
  short: "Fiend",
  class: "Warlock",
  source: "srd",
  description: "Make a deal with the Lower Planes.",
  levels: {
    3: {
      features: [
        { name: "Dark One's Blessing", description: "When you reduce an enemy to 0 Hit Points (or someone else does within 10 feet of you), you gain Temporary Hit Points equal to your Charisma modifier + Warlock level (minimum 1)." },
        { name: "Fiend Spells", description: "You always have Burning Hands, Command, Scorching Ray, and Suggestion prepared, and more at Warlock levels 5, 7, and 9." },
      ],
      spells: ["Burning Hands", "Command", "Scorching Ray", "Suggestion"],
    },
    5: { features: [], spells: ["Fireball", "Stinking Cloud"] },
    6: { features: [{ name: "Dark One's Own Luck", description: "When you make an ability check or saving throw, you can add 1d10 to the roll. Uses equal to your Charisma modifier (minimum 1) per Long Rest, no more than once per roll." }] },
    7: { features: [], spells: ["Fire Shield", "Wall of Fire"] },
    9: { features: [], spells: ["Geas", "Insect Plague"] },
    10: {
      features: [{ name: "Fiendish Resilience", description: "Choose one damage type other than Force when you finish a Short or Long Rest; you have Resistance to it until you choose another." }],
      choices: [{
        kind: "option", key: "Fiendish Resilience", label: "Fiendish Resilience", count: 1,
        options: DAMAGE_TYPES.filter(t => t !== "Force").map(type => ({ name: type, description: `Resistance to ${type} damage — changed after any Short or Long Rest.` })),
      }],
    },
    14: { features: [{ name: "Hurl Through Hell", description: "Once per turn when you hit with an attack roll, you can send the target through the Lower Planes: Charisma save or it vanishes until the end of your next turn and takes 8d10 Psychic damage on return. Once per Long Rest, or by expending a Pact Magic slot." }] },
  },
};
