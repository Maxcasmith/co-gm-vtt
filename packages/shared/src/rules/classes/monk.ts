import type { ClassProgression, Subclass } from "./common.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, steps, subclassLevel } from "./common.ts";

export const monk: ClassProgression = {
  columns: [
    { label: "Martial Arts", values: steps(["1d6", 1], ["1d8", 5], ["1d10", 11], ["1d12", 17]) },
    { label: "Unarmored Movement", values: steps(["—", 1], ["+10 ft.", 2], ["+15 ft.", 6], ["+20 ft.", 10], ["+25 ft.", 14], ["+30 ft.", 18]) },
  ],
  levels: {
    1: {
      features: [
        { name: "Martial Arts", description: "Your practice of martial arts gives you mastery of combat styles using unarmed strikes and Monk weapons. You can use Dexterity for attack and damage rolls with these weapons, and your unarmed strike damage die increases as you level." },
        { name: "Unarmored Defense", description: "While you aren't wearing armor or wielding a Shield, your Armor Class equals 10 + your Dexterity modifier + your Wisdom modifier." },
      ],
    },
    2: {
      features: [
        { name: "Monk's Focus", description: "You have Focus Points equal to your Monk level, regained on a Short or Long Rest. Spend 1 for Flurry of Blows (two Bonus Action Unarmed Strikes), Patient Defense (Disengage and Dodge), or Step of the Wind (Disengage and Dash, doubled jump)." },
        { name: "Unarmored Movement", description: "Your Speed increases while you aren't wearing armor or wielding a Shield (see the Unarmored Movement column)." },
        { name: "Uncanny Metabolism", description: "When you roll Initiative, you can regain all expended Focus Points and heal Hit Points equal to one roll of your Martial Arts die + your Monk level. Once per Long Rest." },
      ],
    },
    3: {
      features: [
        ...subclassLevel("Monk").features,
        { name: "Deflect Attacks", description: "When an attack roll hits you with Bludgeoning, Piercing, or Slashing damage, you can take a Reaction to reduce it by 1d10 + Dexterity modifier + Monk level; if that reduces it to 0, you can spend 1 Focus Point to redirect the attack." },
      ],
      choices: [{ kind: "subclass" }],
    },
    4: {
      features: [
        ...ASI_LEVEL.features,
        { name: "Slow Fall", description: "You can take a Reaction when you fall to reduce the falling damage by five times your Monk level." },
      ],
      choices: ASI_LEVEL.choices!,
    },
    5: {
      features: [
        { name: "Extra Attack", description: "You can attack twice instead of once whenever you take the Attack action on your turn." },
        { name: "Stunning Strike", description: "Once per turn when you hit with a Monk weapon or Unarmed Strike, spend 1 Focus Point: the target makes a Constitution save or is Stunned until your next turn (on a success its Speed is halved and your next attack against it has Advantage)." },
      ],
    },
    6: { features: [{ name: "Empowered Strikes", description: "Your Unarmed Strikes can deal Force damage instead of their normal type." }] },
    7: { features: [{ name: "Evasion", description: "When a Dexterity save would halve damage, you take none on a success and half on a failure, unless you're Incapacitated." }] },
    8: ASI_LEVEL,
    9: { features: [{ name: "Acrobatic Movement", description: "While not wearing armor or a Shield, you can move along vertical surfaces and across liquids on your turn without falling." }] },
    10: {
      features: [
        { name: "Heightened Focus", description: "Flurry of Blows makes three Unarmed Strikes, Patient Defense grants Temporary Hit Points (two Martial Arts die rolls), and Step of the Wind lets you carry a willing creature with you." },
        { name: "Self-Restoration", description: "At the end of each of your turns you can end the Charmed, Frightened, or Poisoned condition on yourself, and you suffer no Exhaustion from skipping food and drink." },
      ],
    },
    11: { features: [] },
    12: ASI_LEVEL,
    13: { features: [{ name: "Deflect Energy", description: "Deflect Attacks now works against any damage type." }] },
    14: { features: [{ name: "Disciplined Survivor", description: "You have proficiency in all saving throws, and when you fail one you can spend 1 Focus Point to reroll it." }] },
    15: { features: [{ name: "Perfect Focus", description: "When you roll Initiative and don't use Uncanny Metabolism, you regain Focus Points until you have 4 if you have 3 or fewer." }] },
    16: ASI_LEVEL,
    17: { features: [] },
    18: { features: [{ name: "Superior Defense", description: "At the start of your turn you can spend 3 Focus Points to gain Resistance to all damage except Force for 1 minute or until you have the Incapacitated condition." }] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Body and Mind", description: "Your Dexterity and Wisdom scores increase by 4, to a maximum of 25." }] },
  },
};

export const warriorOfTheOpenHand: Subclass = {
  name: "Warrior of the Open Hand",
  short: "Open Hand",
  class: "Monk",
  source: "srd",
  description: "Master unarmed combat techniques.",
  levels: {
    3: { features: [{ name: "Open Hand Technique", description: "When you hit with a Flurry of Blows attack, you can impose Addle (no Opportunity Attacks), Push (Strength save or pushed 15 feet), or Topple (Dexterity save or Prone)." }] },
    6: { features: [{ name: "Wholeness of Body", description: "As a Bonus Action, roll your Martial Arts die and regain that many Hit Points plus your Wisdom modifier. Uses equal to your Wisdom modifier (minimum 1) per Long Rest." }] },
    11: { features: [{ name: "Fleet Step", description: "When you take a Bonus Action other than Step of the Wind, you can also use Step of the Wind immediately after." }] },
    17: { features: [{ name: "Quivering Palm", description: "When you hit with an Unarmed Strike, spend 4 Focus Points to set up vibrations; later, as part of the Attack action, the target makes a Constitution save or takes 10d12 Force damage (half on success)." }] },
  },
};
