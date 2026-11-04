import type { ClassProgression, Subclass } from "./common.ts";
import { weaponMasteryChoice } from "../weaponMastery.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, steps, subclassLevel } from "./common.ts";

const PRIMAL_KNOWLEDGE_SKILLS = ["Animal Handling", "Athletics", "Intimidation", "Nature", "Perception", "Survival"];

export const barbarian: ClassProgression = {
  columns: [
    { label: "Rage Damage", values: steps(["+2", 1], ["+3", 9], ["+4", 16]) },
    { label: "Weapon Mastery", values: steps([2, 1], [3, 4], [4, 10]) },
  ],
  levels: {
    1: {
      features: [
        { name: "Rage", description: "On your turn you can enter a Rage as a Bonus Action. While raging you gain Advantage on Strength checks and saves, +2 to damage with Strength-based attacks, and Resistance to Bludgeoning, Piercing, and Slashing damage." },
        { name: "Unarmored Defense", description: "While you aren't wearing armor, your Armor Class equals 10 + your Dexterity modifier + your Constitution modifier. You can use a Shield and still gain this benefit." },
        { name: "Weapon Mastery", description: "Your training with weapons allows you to use the Mastery property of two kinds of Simple or Martial Melee weapons. You can change your chosen weapons whenever you finish a Long Rest." },
      ],
      // Only ever reached by multiclassing in — creation asks for these itself.
      choices: [weaponMasteryChoice("Barbarian", 2)],
    },
    2: {
      features: [
        { name: "Danger Sense", description: "You have Advantage on Dexterity saving throws unless you have the Incapacitated condition." },
        { name: "Reckless Attack", description: "When you make your first attack roll on your turn, you can attack recklessly: Advantage on Strength-based attack rolls until your next turn, but attack rolls against you have Advantage until then." },
      ],
    },
    3: {
      features: [
        ...subclassLevel("Barbarian").features,
        { name: "Primal Knowledge", description: "You gain proficiency in one more Barbarian skill. While raging, you can make Acrobatics, Intimidation, Perception, Stealth, or Survival checks as Strength checks." },
      ],
      choices: [{ kind: "subclass" }, { kind: "skill", count: 1, skills: PRIMAL_KNOWLEDGE_SKILLS }],
    },
    4: { ...ASI_LEVEL, choices: [...ASI_LEVEL.choices!, weaponMasteryChoice("Barbarian", 1)] },
    5: {
      features: [
        { name: "Extra Attack", description: "You can attack twice instead of once whenever you take the Attack action on your turn." },
        { name: "Fast Movement", description: "Your Speed increases by 10 feet while you aren't wearing Heavy armor." },
      ],
    },
    6: { features: [] },
    7: {
      features: [
        { name: "Feral Instinct", description: "You have Advantage on Initiative rolls." },
        { name: "Instinctive Pounce", description: "As part of the Bonus Action you take to enter your Rage, you can move up to half your Speed." },
      ],
    },
    8: ASI_LEVEL,
    9: { features: [{ name: "Brutal Strike", description: "When you use Reckless Attack, you can forgo Advantage on one Strength-based attack; if it hits, it deals an extra 1d10 damage and applies Forceful Blow (push 15 feet) or Hamstring Blow (Speed −15 feet)." }] },
    10: { features: [], choices: [weaponMasteryChoice("Barbarian", 1)] },
    11: { features: [{ name: "Relentless Rage", description: "If you drop to 0 Hit Points while raging, you can make a DC 10 Constitution save to drop to Hit Points equal to twice your Barbarian level instead. The DC rises by 5 each time, resetting on a Short or Long Rest." }] },
    12: ASI_LEVEL,
    13: { features: [{ name: "Improved Brutal Strike", description: "Your Brutal Strike gains two more options: Staggering Blow (Disadvantage on the next save, no Opportunity Attacks) and Sundering Blow (+5 to the next ally's attack against the target)." }] },
    14: { features: [] },
    15: { features: [{ name: "Persistent Rage", description: "When you roll Initiative you can regain all expended Rage uses (once per Long Rest), and your Rage lasts 10 minutes without needing to be extended." }] },
    16: ASI_LEVEL,
    17: { features: [{ name: "Improved Brutal Strike", description: "Your Brutal Strike deals 2d10 extra damage, and you can apply two of its effects at once." }] },
    18: { features: [{ name: "Indomitable Might", description: "If your total for a Strength check or Strength saving throw is less than your Strength score, you can use that score in place of the total." }] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Primal Champion", description: "Your Strength and Constitution scores increase by 4, to a maximum of 25." }] },
  },
};

export const pathOfTheBerserker: Subclass = {
  name: "Path of the Berserker",
  short: "Berserker",
  class: "Barbarian",
  source: "srd",
  description: "Channel Rage into violent fury.",
  levels: {
    3: { features: [{ name: "Frenzy", description: "If you use Reckless Attack while raging, the first target you hit on your turn with a Strength-based attack takes extra damage equal to a number of d6s equal to your Rage Damage bonus." }] },
    6: { features: [{ name: "Mindless Rage", description: "You have Immunity to the Charmed and Frightened conditions while raging, and entering a Rage ends those conditions on you." }] },
    10: { features: [{ name: "Retaliation", description: "When a creature within 5 feet damages you, you can take a Reaction to make one melee attack against it." }] },
    14: { features: [{ name: "Intimidating Presence", description: "As a Bonus Action, creatures of your choice in a 30-foot Emanation must make a Wisdom save (DC 8 + Strength modifier + Proficiency Bonus) or be Frightened for 1 minute. Once per Long Rest, or by expending a Rage use." }] },
  },
};
