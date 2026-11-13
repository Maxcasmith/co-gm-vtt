import type { ClassProgression, Subclass } from "./common.ts";
import { DIVINE_ORDERS } from "../srd.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, FULL_CASTER_PREPARED, steps, subclassLevel } from "./common.ts";

export const cleric: ClassProgression = {
  cantrips: steps([3, 1], [4, 4], [5, 10]),
  prepared: FULL_CASTER_PREPARED,
  columns: [
    { label: "Divine Spark", values: steps(["—", 1], ["1d8", 2], ["2d8", 7], ["3d8", 13], ["4d8", 18]) },
  ],
  levels: {
    1: {
      features: [
        { name: "Divine Order", description: "You have dedicated yourself to one of two sacred roles. Protector grants proficiency with Martial weapons and Heavy armor. Thaumaturge grants one additional cantrip and extra languages from the Divine domain." },
        { name: "Spellcasting", description: "You draw magic from the divine. Wisdom is your spellcasting ability. You prepare spells from the entire Cleric spell list each long rest, choosing from spells of levels you can cast." },
      ],
      // Only ever reached by multiclassing in — creation asks for these itself (2024 PHB Multiclassing).
      choices: [{
        kind: "option", key: "Divine Order", label: "Divine Order", count: 1,
        options: DIVINE_ORDERS.map(o => o.name === "Thaumaturge"
          ? { ...o, then: { kind: "spell" as const, key: "Thaumaturge", label: "Thaumaturge Cantrip", count: 1, spellLevel: 0, prepare: true, fromClasses: ["Cleric"] } }
          : o),
      }],
    },
    2: { features: [{ name: "Channel Divinity", description: "You can channel divine energy: Divine Spark (heal or deal Necrotic/Radiant damage, 1d8 per scaling) or Turn Undead (Undead within 30 feet make a Wisdom save or are Frightened and Incapacitated for 1 minute). Regain one use on a Short Rest, all on a Long Rest." }] },
    3: subclassLevel("Cleric"),
    4: ASI_LEVEL,
    5: { features: [{ name: "Sear Undead", description: "When you Turn Undead, you can roll a number of d8s equal to your Wisdom modifier (minimum 1) and deal that much Radiant damage to each Undead that fails the save." }] },
    6: { features: [] },
    7: {
      features: [{ name: "Blessed Strikes", description: "Divine power infuses you in battle. Choose Divine Strike (once per turn, +1d8 Necrotic or Radiant weapon damage) or Potent Spellcasting (add your Wisdom modifier to Cleric cantrip damage)." }],
      choices: [{
        kind: "option", key: "Blessed Strikes", label: "Blessed Strikes", count: 1, options: [
          { name: "Divine Strike", description: "Once on each of your turns when you hit with a weapon attack, deal an extra 1d8 Necrotic or Radiant damage." },
          { name: "Potent Spellcasting", description: "Add your Wisdom modifier to the damage you deal with any Cleric cantrip." },
        ],
      }],
    },
    8: ASI_LEVEL,
    9: { features: [] },
    10: { features: [{ name: "Divine Intervention", description: "As a Magic action, you can cast any Cleric spell of level 5 or lower without a spell slot or Material components. Once per Long Rest." }] },
    11: { features: [] },
    12: ASI_LEVEL,
    13: { features: [] },
    14: { features: [{ name: "Improved Blessed Strikes", description: "Divine Strike's extra damage becomes 2d8, or Potent Spellcasting also grants Temporary Hit Points equal to twice your Wisdom modifier when you deal cantrip damage." }] },
    15: { features: [] },
    16: ASI_LEVEL,
    17: { features: [] },
    18: { features: [] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Greater Divine Intervention", description: "Your Divine Intervention can cast Wish. After you do, you can't use Divine Intervention again for 2d4 Long Rests." }] },
  },
};

export const lifeDomain: Subclass = {
  name: "Life Domain",
  short: "Life",
  class: "Cleric",
  source: "srd",
  description: "Soothe the hurts of the world.",
  levels: {
    3: {
      features: [
        { name: "Disciple of Life", description: "When a spell you cast with a spell slot restores Hit Points, the creature regains extra Hit Points equal to 2 + the slot's level." },
        { name: "Life Domain Spells", description: "You always have Aid, Bless, Cure Wounds, and Lesser Restoration prepared, and more at Cleric levels 5, 7, and 9." },
        { name: "Preserve Life", description: "As a Magic action, expend a Channel Divinity use to restore Hit Points equal to five times your Cleric level, divided among Bloodied creatures within 30 feet (which can include you), each up to half its Hit Point maximum." },
      ],
      spells: ["Aid", "Bless", "Cure Wounds", "Lesser Restoration"],
    },
    5: { features: [], spells: ["Mass Healing Word", "Revivify"] },
    6: { features: [{ name: "Blessed Healer", description: "When you cast a spell with a slot that restores Hit Points to another creature, you regain 2 + the slot's level Hit Points." }] },
    7: { features: [], spells: ["Aura of Life", "Death Ward"] },
    9: { features: [], spells: ["Greater Restoration", "Mass Cure Wounds"] },
    17: { features: [{ name: "Supreme Healing", description: "When you restore Hit Points with a spell or Channel Divinity, use the highest number possible for each die instead of rolling." }] },
  },
};
