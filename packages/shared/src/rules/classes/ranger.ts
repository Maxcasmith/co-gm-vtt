import type { ClassProgression, Subclass } from "./common.ts";
import { weaponMasteryChoice } from "../weaponMastery.ts";
import { CLASS_SKILLS } from "../srd.ts";
import { ASI_LEVEL, EPIC_BOON_LEVEL, HALF_CASTER_PREPARED, subclassLevel } from "./common.ts";

export const ranger: ClassProgression = {
  prepared: HALF_CASTER_PREPARED,
  levels: {
    1: {
      features: [
        { name: "Favored Enemy", description: "You always have the Hunter's Mark spell prepared and it doesn't count against your prepared spells. You can cast it without a spell slot a number of times shown in the Favored Enemy column (2 at level 1), regaining them on a Long Rest." },
        { name: "Spellcasting", description: "You have learned to channel the magic of the wilderness. Wisdom is your spellcasting ability. You prepare spells from the Ranger spell list each long rest." },
        { name: "Weapon Mastery", description: "You can use the Mastery property of two kinds of weapons. You may change your choices whenever you finish a Long Rest." },
      ],
      // Only ever reached by multiclassing in — creation asks for these itself (2024 PHB Multiclassing).
      choices: [{ kind: "skill", count: 1, skills: CLASS_SKILLS["Ranger"]!.skills }, weaponMasteryChoice("Ranger", 2)],
    },
    2: {
      features: [
        { name: "Deft Explorer", description: "You gain Expertise in one of your skill proficiencies, and you learn two languages of your choice." },
        { name: "Fighting Style", description: "You gain a Fighting Style feat of your choice, or Druidic Warrior: two Druid cantrips that count as Ranger spells for you." },
      ],
      choices: [
        { kind: "expertise", count: 1 },
        { kind: "language", count: 2 },
        {
          kind: "fightingStyle", key: "Fighting Style (Ranger)", extra: [{
            name: "Druidic Warrior", description: "You learn two Druid cantrips of your choice. They count as Ranger spells for you, and Wisdom is your spellcasting ability for them.",
            then: { kind: "spell", key: "Druidic Warrior", label: "Druidic Warrior Cantrips", count: 2, spellLevel: 0, prepare: true, fromClasses: ["Druid"] },
          }],
        },
      ],
    },
    3: subclassLevel("Ranger"),
    4: ASI_LEVEL,
    5: { features: [{ name: "Extra Attack", description: "You can attack twice instead of once whenever you take the Attack action on your turn." }] },
    6: { features: [{ name: "Roving", description: "Your Speed increases by 10 feet while you aren't wearing Heavy armor, and you gain a Climb Speed and a Swim Speed equal to your Speed." }] },
    7: { features: [] },
    8: ASI_LEVEL,
    9: { features: [{ name: "Expertise", description: "You gain Expertise in two of your skill proficiencies." }], choices: [{ kind: "expertise", count: 2 }] },
    10: { features: [{ name: "Tireless", description: "As a Magic action, gain Temporary Hit Points equal to 1d8 + your Wisdom modifier (uses equal to your Wisdom modifier per Long Rest), and a Short Rest reduces your Exhaustion by 1." }] },
    11: { features: [] },
    12: ASI_LEVEL,
    13: { features: [{ name: "Relentless Hunter", description: "Taking damage can't break your Concentration on Hunter's Mark." }] },
    14: { features: [{ name: "Nature's Veil", description: "As a Bonus Action, you become Invisible until the end of your next turn. Uses equal to your Wisdom modifier (minimum 1) per Long Rest." }] },
    15: { features: [] },
    16: ASI_LEVEL,
    17: { features: [{ name: "Precise Hunter", description: "You have Advantage on attack rolls against the creature marked by your Hunter's Mark." }] },
    18: { features: [{ name: "Feral Senses", description: "You have Blindsight with a range of 30 feet." }] },
    19: EPIC_BOON_LEVEL,
    20: { features: [{ name: "Foe Slayer", description: "The damage die of your Hunter's Mark is a d10 rather than a d6." }] },
  },
};

/** Homebrew Enemy Skill (Hunter 3, opt-in, Homebrew source): Study a foe to learn a move it has used, cast it with Favored
 * Enemy. Mechanics: rules/enemySkill.ts. Held only while "Enable" is the pick under this key (hasEnemySkill). */
export const ENEMY_SKILL_KEY = "Enemy Skill";
export const ENEMY_SKILL_CHOICE = {
  kind: "option" as const, key: ENEMY_SKILL_KEY, label: "Enemy Skill (Homebrew, optional)", count: 1, source: "homebrew" as const, options: [
    {
      name: "Enable",
      description: "Homebrew. Study an enemy in combat to learn an attack or ability you've seen it use; tougher moves are harder, and you see your odds first. "
        + "You hold as many learned moves as your Proficiency Bonus, swapping one out when full. Favored Enemy then lets you cast Hunter's Mark or any learned move "
        + "with your own attack bonus and save DC. Each cast spends a Favored Enemy use. Switch it on or off whenever you gain a Ranger level.",
    },
    { name: "Decline", description: "Play the Hunter as written. You can switch Enemy Skill on whenever you gain a Ranger level." },
  ],
};

export const hunter: Subclass = {
  name: "Hunter",
  short: "Hunter",
  class: "Ranger",
  source: "srd",
  description: "Protect nature and people from destruction.",
  levels: {
    3: {
      features: [
        { name: "Hunter's Lore", description: "While a creature is marked by your Hunter's Mark, you know whether it has any Immunities, Resistances, or Vulnerabilities." },
        { name: "Hunter's Prey", description: "Choose Colossus Slayer or Horde Breaker. You can swap your choice whenever you finish a Short or Long Rest." },
      ],
      choices: [ENEMY_SKILL_CHOICE, {
        kind: "option", key: "Hunter's Prey", label: "Hunter's Prey", count: 1, options: [
          { name: "Colossus Slayer", description: "Once per turn when you hit a creature that's missing any Hit Points with a weapon, it takes an extra 1d8 damage." },
          { name: "Horde Breaker", description: "Once on each of your turns when you attack with a weapon, you can make another attack with it against a different creature within 5 feet of the original target." },
        ],
      }],
    },
    7: {
      features: [{ name: "Defensive Tactics", description: "Choose Escape the Horde or Multiattack Defense. You can swap your choice whenever you finish a Short or Long Rest." }],
      choices: [{
        kind: "option", key: "Defensive Tactics", label: "Defensive Tactics", count: 1, options: [
          { name: "Escape the Horde", description: "Opportunity Attacks have Disadvantage against you." },
          { name: "Multiattack Defense", description: "When a creature hits you with an attack roll, it has Disadvantage on all other attack rolls against you this turn." },
        ],
      }],
    },
    11: { features: [{ name: "Superior Hunter's Prey", description: "Once per turn when you damage a creature marked by Hunter's Mark, you can deal the spell's extra damage to a different creature within 30 feet of it." }] },
    15: { features: [{ name: "Superior Hunter's Defense", description: "When you take damage, you can take a Reaction to gain Resistance to that and any other damage of the same type until the end of the turn." }] },
  },
};
