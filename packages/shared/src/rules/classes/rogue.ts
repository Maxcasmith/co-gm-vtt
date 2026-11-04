import type { ClassProgression, Subclass } from "./common.ts";
import { weaponMasteryChoice } from "../weaponMastery.ts";
import { CLASS_SKILLS } from "../srd.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, subclassLevel } from "./common.ts";

export const rogue: ClassProgression = {
  columns: [
    { label: "Sneak Attack", values: Array.from({ length: 20 }, (_, i) => `${Math.ceil((i + 1) / 2)}d6`) },
  ],
  levels: {
    1: {
      features: [
        { name: "Expertise", description: "You gain Expertise in two skills of your choice, doubling your proficiency bonus for those skills." },
        { name: "Sneak Attack", description: "Once per turn you can deal 1d6 extra damage to one creature you hit with a Finesse or Ranged weapon if you have Advantage on the roll, or if an ally is within 5 feet of the target. The extra damage increases as you gain levels." },
        { name: "Thieves' Cant", description: "You know the secret language of rogues. You can communicate with other Rogues through seemingly innocent conversations, and you can decode most written Thieves' Cant." },
        { name: "Weapon Mastery", description: "You can use the Mastery property of two kinds of weapons. You may change your choices whenever you finish a Long Rest." },
      ],
      // Only ever reached by multiclassing in — creation asks for these itself (2024 PHB Multiclassing).
      choices: [{ kind: "skill", count: 1, skills: CLASS_SKILLS["Rogue"]!.skills }, { kind: "expertise", count: 2 }, weaponMasteryChoice("Rogue", 2)],
    },
    2: { features: [{ name: "Cunning Action", description: "You can take the Dash, Disengage, or Hide action as a Bonus Action." }] },
    3: {
      features: [
        ...subclassLevel("Rogue").features,
        { name: "Steady Aim", description: "As a Bonus Action, you give yourself Advantage on your next attack roll this turn, if you haven't moved; your Speed is 0 until the end of the turn." },
      ],
      choices: [{ kind: "subclass" }],
    },
    4: ASI_LEVEL,
    5: {
      features: [
        { name: "Cunning Strike", description: "When you deal Sneak Attack damage, you can forgo dice for Poison (1d6: Constitution save or Poisoned), Trip (1d6: Dexterity save or Prone), or Withdraw (1d6: move half Speed without Opportunity Attacks)." },
        { name: "Uncanny Dodge", description: "When an attacker you can see hits you with an attack roll, you can take a Reaction to halve the attack's damage against you." },
      ],
    },
    6: { features: [{ name: "Expertise", description: "You gain Expertise in two more of your skill proficiencies." }], choices: [{ kind: "expertise", count: 2 }] },
    7: {
      features: [
        { name: "Evasion", description: "When a Dexterity save would halve damage, you take none on a success and half on a failure, unless you're Incapacitated." },
        { name: "Reliable Talent", description: "Whenever you make an ability check that uses a skill or tool you're proficient with, you can treat a d20 roll of 9 or lower as a 10." },
      ],
    },
    8: ASI_LEVEL,
    9: { features: [] },
    10: ASI_LEVEL,
    11: { features: [{ name: "Improved Cunning Strike", description: "You can use up to two Cunning Strike effects when you deal Sneak Attack damage, paying the die cost for each." }] },
    12: ASI_LEVEL,
    13: { features: [] },
    14: { features: [{ name: "Devious Strikes", description: "New Cunning Strike options: Daze (2d6: Constitution save or only one of move/action/Bonus Action next turn), Knock Out (6d6: Constitution save or Unconscious for 1 minute), Obscure (3d6: Dexterity save or Blinded)." }] },
    15: { features: [{ name: "Slippery Mind", description: "You gain proficiency in Wisdom and Charisma saving throws." }] },
    16: ASI_LEVEL,
    17: { features: [] },
    18: { features: [{ name: "Elusive", description: "No attack roll can have Advantage against you unless you have the Incapacitated condition." }] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Stroke of Luck", description: "If you fail a D20 Test, you can turn the roll into a 20. Once per Short or Long Rest." }] },
  },
};

export const thief: Subclass = {
  name: "Thief",
  short: "Thief",
  class: "Rogue",
  source: "srd",
  description: "Hunt for treasure as a classic adventurer.",
  levels: {
    3: {
      features: [
        { name: "Fast Hands", description: "As a Bonus Action you can make a Dexterity (Sleight of Hand) check, use Thieves' Tools, or take the Utilize action or use a magic item that requires the Magic action." },
        { name: "Second-Story Work", description: "You gain a Climb Speed equal to your Speed, and you can use Dexterity instead of Strength to determine your jump distance." },
      ],
    },
    9: { features: [{ name: "Supreme Sneak", description: "New Cunning Strike option — Stealth Attack (1d6): if you have the Invisible condition, this attack doesn't end it if you finish the turn behind cover." }] },
    13: { features: [{ name: "Use Magic Device", description: "You can attune to four magic items at once, have a chance not to expend charges, and can use any Spell Scroll, reading higher-level ones with an Intelligence (Arcana) check." }] },
    17: { features: [{ name: "Thief's Reflexes", description: "In the first round of combat you take two turns: one at your normal Initiative and one at your Initiative minus 10." }] },
  },
};
