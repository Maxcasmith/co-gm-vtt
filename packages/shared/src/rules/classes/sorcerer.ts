import type { ChoiceOption, ClassProgression, LevelChoice, Subclass } from "./common.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, steps, subclassLevel } from "./common.ts";

const METAMAGIC: ChoiceOption[] = [
  { name: "Careful Spell", description: "1 SP: when a spell forces saves, up to your Charisma modifier creatures of your choice automatically succeed and take no damage on a success." },
  { name: "Distant Spell", description: "1 SP: a spell with a range of 5+ feet has its range doubled, or a Touch spell gets a 30-foot range." },
  { name: "Empowered Spell", description: "1 SP: reroll up to your Charisma modifier damage dice of a spell and use the new rolls." },
  { name: "Extended Spell", description: "1 SP: double a spell's duration (up to 24 hours), with Advantage on Concentration saves for it." },
  { name: "Heightened Spell", description: "2 SP: one target of the spell has Disadvantage on saves against it." },
  { name: "Quickened Spell", description: "2 SP: a spell with a casting time of an action is cast as a Bonus Action instead (not if you've already cast a level 1+ spell this turn)." },
  { name: "Seeking Spell", description: "1 SP: if you miss with a spell attack roll, reroll the d20 and use the new roll." },
  { name: "Subtle Spell", description: "1 SP: cast a spell without Verbal, Somatic, or non-costly Material components." },
  { name: "Transmuted Spell", description: "1 SP: change a spell's Acid, Cold, Fire, Lightning, Poison, or Thunder damage to another of those types." },
  { name: "Twinned Spell", description: "1 SP: when you upcast a spell that can target one more creature per slot level, it targets one additional creature." },
];

const metamagic = (count: number): LevelChoice => ({ kind: "option", key: "Metamagic", label: "Metamagic", count, options: METAMAGIC });

export const sorcerer: ClassProgression = {
  cantrips: steps([4, 1], [5, 4], [6, 10]),
  prepared: [2, 4, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22],
  levels: {
    1: {
      features: [
        { name: "Innate Sorcery", description: "As a Bonus Action you can unleash the sorcerous power within for 1 minute. While active you gain Advantage on attack rolls of sorcerer spells and the saving throw DC of your spells increases by 1. Twice per Long Rest." },
        { name: "Spellcasting", description: "An innate talent for sorcery lets you cast spells. Charisma is your spellcasting ability. You can cast any of your prepared Sorcerer spells with your spell slots." },
      ],
    },
    2: {
      features: [
        { name: "Font of Magic", description: "You have Sorcery Points equal to your Sorcerer level, regained on a Long Rest. You can expend a spell slot to gain Sorcery Points equal to its level (no action), or as a Bonus Action spend points to create a slot (2 SP for level 1, 3 for 2, 5 for 3, 6 for 4, 7 for 5) that vanishes at a Long Rest." },
        { name: "Metamagic", description: "You gain two Metamagic options to twist your spells, spending Sorcery Points. You gain two more at Sorcerer levels 10 and 17." },
      ],
      choices: [metamagic(2)],
    },
    3: subclassLevel("Sorcerer"),
    4: ASI_LEVEL,
    5: { features: [{ name: "Sorcerous Restoration", description: "When you finish a Short Rest, you can regain Sorcery Points up to half your Sorcerer level (round down). Once per Long Rest." }] },
    6: { features: [] },
    7: { features: [{ name: "Sorcery Incarnate", description: "If you have no Innate Sorcery uses left, you can spend 2 Sorcery Points to activate it, and while it's active you can apply two Metamagic options to one spell." }] },
    8: ASI_LEVEL,
    9: { features: [] },
    10: { features: [{ name: "Metamagic", description: "You gain two more Metamagic options." }], choices: [metamagic(2)] },
    11: { features: [] },
    12: ASI_LEVEL,
    13: { features: [] },
    14: { features: [] },
    15: { features: [] },
    16: ASI_LEVEL,
    17: { features: [{ name: "Metamagic", description: "You gain two more Metamagic options." }], choices: [metamagic(2)] },
    18: { features: [] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Arcane Apotheosis", description: "While Innate Sorcery is active, you can use one Metamagic option on each of your turns without spending Sorcery Points." }] },
  },
};

export const draconicSorcery: Subclass = {
  name: "Draconic Sorcery",
  short: "Draconic",
  class: "Sorcerer",
  source: "srd",
  description: "Breathe the magic of dragons.",
  levels: {
    3: {
      features: [
        { name: "Draconic Resilience", description: "Your Hit Point maximum increases by 3, and by 1 for every Sorcerer level after 3. While not wearing armor, your base Armor Class is 10 + Dexterity modifier + Charisma modifier." },
        { name: "Draconic Spells", description: "You always have Alter Self, Chromatic Orb, Command, and Dragon's Breath prepared, and more at Sorcerer levels 5, 7, and 9." },
      ],
      spells: ["Alter Self", "Chromatic Orb", "Command", "Dragon's Breath"],
    },
    5: { features: [], spells: ["Fear", "Fly"] },
    6: {
      features: [{ name: "Elemental Affinity", description: "Choose Acid, Cold, Fire, Lightning, or Poison. You have Resistance to it, and you add your Charisma modifier to one damage roll of any Sorcerer spell that deals that type." }],
      choices: [{
        kind: "option", key: "Elemental Affinity", label: "Elemental Affinity", count: 1,
        options: ["Acid", "Cold", "Fire", "Lightning", "Poison"].map(type => ({ name: type, description: `Resistance to ${type} damage; add your Charisma modifier to ${type} spell damage.` })),
      }],
    },
    7: { features: [], spells: ["Arcane Eye", "Charm Monster"] },
    9: { features: [], spells: ["Legend Lore", "Summon Dragon"] },
    14: { features: [{ name: "Dragon Wings", description: "As a Bonus Action, you sprout wings for 1 hour, gaining a Fly Speed of 60 feet. Once per Long Rest, or by spending 3 Sorcery Points." }] },
    18: { features: [{ name: "Dragon Companion", description: "You can cast Summon Dragon without a Material component, once per Long Rest without a spell slot, and the dragon lasts 1 minute without Concentration when cast this way." }] },
  },
};
