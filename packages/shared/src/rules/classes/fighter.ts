import type { ClassProgression, Subclass } from "./common.ts";
import { weaponMasteryChoice } from "../weaponMastery.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, steps, subclassLevel } from "./common.ts";

export const fighter: ClassProgression = {
  columns: [
    { label: "Weapon Mastery", values: steps([3, 1], [4, 4], [5, 10], [6, 16]) },
    { label: "Attacks", values: steps([1, 1], [2, 5], [3, 11], [4, 20]) },
  ],
  levels: {
    1: {
      features: [
        { name: "Fighting Style", description: "You gain a Fighting Style feat of your choice (Archery, Defense, Great Weapon Fighting, Two-Weapon Fighting, ...). Whenever you gain a Fighter level, you can replace it with a different Fighting Style feat." },
        { name: "Second Wind", description: "As a Bonus Action you can regain Hit Points equal to 1d10 + your Fighter level. Regain one use on a Short Rest, all on a Long Rest." },
        { name: "Weapon Mastery", description: "You can use the Mastery property of three kinds of weapons. You may change your choices whenever you finish a Long Rest." },
      ],
      // Only ever reached by multiclassing in — a Fighter made at creation picks its style and masteries there.
      choices: [{ kind: "fightingStyle", key: "Fighting Style" }, weaponMasteryChoice("Fighter", 3)],
    },
    2: {
      features: [
        { name: "Action Surge", description: "On your turn, you can take one additional action, except the Magic action. Once per Short or Long Rest." },
        { name: "Tactical Mind", description: "When you fail an ability check, you can expend a Second Wind use to add 1d10 to the roll; the use isn't spent if you still fail." },
      ],
    },
    3: subclassLevel("Fighter"),
    4: { ...ASI_LEVEL, choices: [...ASI_LEVEL.choices!, weaponMasteryChoice("Fighter", 1)] },
    5: {
      features: [
        { name: "Extra Attack", description: "You can attack twice instead of once whenever you take the Attack action on your turn." },
        { name: "Tactical Shift", description: "Whenever you use Second Wind, you can move up to half your Speed without provoking Opportunity Attacks." },
      ],
    },
    6: ASI_LEVEL,
    7: { features: [] },
    8: ASI_LEVEL,
    9: {
      features: [
        { name: "Indomitable", description: "If you fail a saving throw, you can reroll it with a bonus equal to your Fighter level. Once per Long Rest (twice from level 13, three times from 17)." },
        { name: "Tactical Master", description: "When you attack with a weapon whose mastery you can use, you can replace its Mastery property with Push, Sap, or Slow for that attack." },
      ],
    },
    10: { features: [], choices: [weaponMasteryChoice("Fighter", 1)] },
    11: { features: [{ name: "Two Extra Attacks", description: "You can attack three times instead of once whenever you take the Attack action on your turn." }] },
    12: ASI_LEVEL,
    13: { features: [{ name: "Studied Attacks", description: "If you miss a creature with an attack roll, you have Advantage on your next attack roll against it before the end of your next turn." }] },
    14: ASI_LEVEL,
    15: { features: [] },
    16: { ...ASI_LEVEL, choices: [...ASI_LEVEL.choices!, weaponMasteryChoice("Fighter", 1)] },
    17: { features: [{ name: "Action Surge (two uses)", description: "You can use Action Surge twice before a rest, but only once on a turn." }] },
    18: { features: [] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Three Extra Attacks", description: "You can attack four times instead of once whenever you take the Attack action on your turn." }] },
  },
};

export const champion: Subclass = {
  name: "Champion",
  short: "Champion",
  class: "Fighter",
  source: "srd",
  description: "Pursue physical excellence in combat.",
  levels: {
    3: {
      features: [
        { name: "Improved Critical", description: "Your attack rolls with weapons and Unarmed Strikes score a Critical Hit on a roll of 19 or 20." },
        { name: "Remarkable Athlete", description: "You have Advantage on Initiative rolls and Strength (Athletics) checks, and after a Critical Hit you can move up to half your Speed without provoking Opportunity Attacks." },
      ],
    },
    7: {
      features: [{ name: "Additional Fighting Style", description: "You gain another Fighting Style feat of your choice." }],
      choices: [{ kind: "fightingStyle", key: "Additional Fighting Style" }],
    },
    10: { features: [{ name: "Heroic Warrior", description: "During combat, you can give yourself Heroic Inspiration whenever you start your turn without it." }] },
    15: { features: [{ name: "Superior Critical", description: "Your attack rolls with weapons and Unarmed Strikes score a Critical Hit on a roll of 18–20." }] },
    18: { features: [{ name: "Survivor", description: "You have Advantage on Death Saving Throws, and a roll of 18-20 on one counts as a 20. At the start of each of your turns you regain 5 + Constitution modifier Hit Points if you are Bloodied (and not at 0)." }] },
  },
};
