import type { ClassProgression, Subclass } from "./common.ts";
import { weaponMasteryChoice } from "../weaponMastery.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, HALF_CASTER_PREPARED, subclassLevel } from "./common.ts";

export const paladin: ClassProgression = {
  prepared: HALF_CASTER_PREPARED,
  levels: {
    1: {
      features: [
        { name: "Lay on Hands", description: "You have a pool of healing power equal to 5 x your Paladin level. As a Bonus Action you can touch a creature to restore any number of hit points from your pool, or expend 5 points to remove the Poisoned condition." },
        { name: "Spellcasting", description: "You draw divine power to cast Paladin spells. Charisma is your spellcasting ability. You prepare spells from the Paladin list each long rest." },
        { name: "Weapon Mastery", description: "You can use the Mastery property of two kinds of weapons. You may change your choices whenever you finish a Long Rest." },
      ],
      // Only ever reached by multiclassing in — creation asks for these itself.
      choices: [weaponMasteryChoice("Paladin", 2)],
    },
    2: {
      features: [
        { name: "Fighting Style", description: "You gain a Fighting Style feat of your choice, or Blessed Warrior: two Cleric cantrips that count as Paladin spells for you." },
        { name: "Paladin's Smite", description: "You always have Divine Smite prepared, and once per Long Rest you can cast it without a spell slot." },
      ],
      choices: [{
        kind: "fightingStyle", key: "Fighting Style (Paladin)", extra: [{
          name: "Blessed Warrior", description: "You learn two Cleric cantrips of your choice. They count as Paladin spells for you, and Charisma is your spellcasting ability for them.",
          then: { kind: "spell", key: "Blessed Warrior", label: "Blessed Warrior Cantrips", count: 2, spellLevel: 0, prepare: true, fromClasses: ["Cleric"] },
        }],
      }],
      spells: ["Divine Smite"],
      spellSource: "Paladin's Smite",
    },
    3: {
      features: [
        { name: "Channel Divinity", description: "You can channel divine energy. Divine Sense: for 10 minutes you know the location of Celestials, Fiends, and Undead within 60 feet. Regain one use on a Short Rest, all on a Long Rest." },
        ...subclassLevel("Paladin").features,
      ],
      choices: [{ kind: "subclass" }],
    },
    4: ASI_LEVEL,
    5: {
      features: [
        { name: "Extra Attack", description: "You can attack twice instead of once whenever you take the Attack action on your turn." },
        { name: "Faithful Steed", description: "You always have Find Steed prepared, and once per Long Rest you can cast it without a spell slot." },
      ],
      spells: ["Find Steed"],
      spellSource: "Faithful Steed",
    },
    6: { features: [{ name: "Aura of Protection", description: "You radiate a 10-foot Emanation: you and allies in it add your Charisma modifier (minimum +1) to saving throws while you aren't Incapacitated." }] },
    7: { features: [] },
    8: ASI_LEVEL,
    9: { features: [{ name: "Abjure Foes", description: "As a Magic action, expend a Channel Divinity use: a number of creatures up to your Charisma modifier within 60 feet make a Wisdom save or are Frightened for 1 minute, able to move, act, or bonus act — only one of them — each turn." }] },
    10: { features: [{ name: "Aura of Courage", description: "You and allies in your Aura of Protection have Immunity to the Frightened condition." }] },
    11: { features: [{ name: "Radiant Strikes", description: "When you hit with a Melee weapon or Unarmed Strike, the target takes an extra 1d8 Radiant damage." }] },
    12: ASI_LEVEL,
    13: { features: [] },
    14: { features: [{ name: "Restoring Touch", description: "When you use Lay on Hands, you can also spend 5 points per condition to remove Blinded, Charmed, Deafened, Frightened, Paralyzed, or Stunned." }] },
    15: { features: [] },
    16: ASI_LEVEL,
    17: { features: [] },
    18: { features: [{ name: "Aura Expansion", description: "Your Aura of Protection is now a 30-foot Emanation." }] },
    19: EPIC_BOON_LEVEL,
    20: { features: [] },
  },
};

export const oathOfDevotion: Subclass = {
  name: "Oath of Devotion",
  short: "Devotion",
  class: "Paladin",
  source: "srd",
  description: "Uphold the ideals of justice and order.",
  levels: {
    3: {
      features: [
        { name: "Oath of Devotion Spells", description: "You always have Protection from Evil and Good and Shield of Faith prepared, and more at Paladin levels 5, 9, 13, and 17." },
        { name: "Sacred Weapon", description: "When you take the Attack action, expend a Channel Divinity use to imbue a weapon for 10 minutes: add your Charisma modifier (minimum +1) to its attack rolls, it deals Radiant or its normal damage, and it sheds Bright Light." },
      ],
      spells: ["Protection from Evil and Good", "Shield of Faith"],
    },
    5: { features: [], spells: ["Aid", "Zone of Truth"] },
    7: { features: [{ name: "Aura of Devotion", description: "You and allies in your Aura of Protection have Immunity to the Charmed condition; entering the aura ends it." }] },
    9: { features: [], spells: ["Beacon of Hope", "Dispel Magic"] },
    13: { features: [], spells: ["Freedom of Movement", "Guardian of Faith"] },
    15: { features: [{ name: "Smite of Protection", description: "When you cast Divine Smite, you and allies in your aura have Half Cover until the start of your next turn." }] },
    17: { features: [], spells: ["Commune", "Flame Strike"] },
    20: { features: [{ name: "Holy Nimbus", description: "As a Bonus Action, for 10 minutes you have Advantage on saves against Fiends and Undead, enemies starting their turn in your aura take Radiant damage equal to your Charisma modifier + Proficiency Bonus, and your aura is Bright Light. Once per Long Rest, or by expending a level 5 spell slot." }] },
  },
};
