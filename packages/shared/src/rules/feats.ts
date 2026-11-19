import type { AbilityKey, ArmorTraining, Character } from "../types/character.ts";
import { characterClasses, effectiveArmorTraining } from "../types/character.ts";
import type { FeatCategory } from "./classProgression.ts";
import { isSpellcaster } from "./classProgression.ts";
import type { SourceId } from "./contentSources.ts";

// 2024 PHB General feats and Epic Boons, taken at Ability Score Improvement levels and level 19.
// `source`: SRD 5.2.1 (CC-BY-4.0), or the PHB beyond it — pickers offer enabled sources only (playable() in srd.ts).
// Origin feats live in srd.ts (ORIGIN_FEATS) and Fighting Style feats in FIGHTING_STYLES — the
// level-up screen offers those alongside these when a character qualifies.
// Mechanics: only the ability increase (every feat here) and Grappler are wired so far.

export interface Feat {
  name: string;
  category: Extract<FeatCategory, "general" | "epicBoon">;
  source: SourceId;
  description: string;
  /** 2024 PHB prerequisite beyond the category's level (General 4+, Epic Boon 19+). `abilities`: any one of them at 13+. */
  prerequisite?: { abilities?: AbilityKey[]; spellcasting?: true; armor?: ArmorTraining };
  /** +1 to one of these (score max 20, Epic Boons 30). Ability Score Improvement is the one +2 / +1+1 feat — see ASI_FEAT. */
  abilityIncrease: AbilityKey[];
  repeatable?: true;
}

export const ASI_FEAT = "Ability Score Improvement";

const ALL: AbilityKey[] = ["str", "dex", "con", "int", "wis", "cha"];
const MENTAL: AbilityKey[] = ["int", "wis", "cha"];
const PHYSICAL: AbilityKey[] = ["str", "dex"];

const inSource = (inSrd: boolean): SourceId => (inSrd ? "srd" : "phb24");
const general = (name: string, description: string, abilityIncrease: AbilityKey[], prerequisite?: Feat["prerequisite"], inSrd = false): Feat =>
  ({ name, category: "general", source: inSource(inSrd), description, abilityIncrease, ...(prerequisite ? { prerequisite } : {}) });
const boon = (name: string, description: string, inSrd: boolean, abilityIncrease: AbilityKey[] = ALL, prerequisite?: Feat["prerequisite"]): Feat =>
  ({ name, category: "epicBoon", source: inSource(inSrd), description, abilityIncrease, ...(prerequisite ? { prerequisite } : {}) });

/** Epic Boon of Energy Resistance: the key its two picks are kept under (featureChoices), and the types it may pick. */
export const ENERGY_RESISTANCE = "Boon of Energy Resistance";
export const ENERGY_RESISTANCE_TYPES = ["Acid", "Cold", "Fire", "Lightning", "Necrotic", "Poison", "Psychic", "Radiant", "Thunder"];

export const FEATS: Feat[] = [
  { name: ASI_FEAT, category: "general", source: "srd", repeatable: true, abilityIncrease: ALL, description: "Increase one ability score by 2, or two ability scores by 1. This can't increase a score above 20." },
  general("Actor", "Advantage on Deception and Performance checks made to pass yourself off as someone else, and you can mimic sounds and voices you've heard.", ["cha"], { abilities: ["cha"] }),
  general("Athlete", "You gain a Climb Speed equal to your Speed, stand up from Prone with only 5 feet of movement, and make running jumps after moving only 5 feet.", PHYSICAL, { abilities: PHYSICAL }),
  general("Charger", "When you take the Dash action you can make one melee attack; if you moved 10+ feet in a straight line first, it deals an extra 1d8 damage or pushes the target 10 feet (once per turn).", PHYSICAL, { abilities: PHYSICAL }),
  general("Chef", "You gain proficiency with Cook's Utensils, can cook food that heals 1d8 on a Short Rest, and bake treats that grant Temporary Hit Points.", ["con", "wis"]),
  general("Crossbow Expert", "You ignore the Loading property of crossbows, don't have Disadvantage firing them in melee, and add your ability modifier to the extra attack of a Light crossbow.", ["dex"], { abilities: ["dex"] }),
  general("Crusher", "Once per turn when you hit with Bludgeoning damage you can move the target 5 feet, and your Critical Hits with it give attacks against the target Advantage until your next turn.", ["str", "con"], { abilities: ["str", "con"] }),
  general("Defensive Duelist", "While holding a Finesse weapon, when a melee attack hits you, you can take a Reaction to add your Proficiency Bonus to your AC for that attack and until your next turn.", ["dex"], { abilities: ["dex"] }),
  general("Dual Wielder", "When you take the Attack action and attack with a Light weapon, your Bonus Action extra attack can use any Melee weapon without the Two-Handed property, and you can draw or stow two weapons at once.", PHYSICAL, { abilities: PHYSICAL }),
  general("Durable", "You have Advantage on Death Saving Throws, and as a Bonus Action you can expend a Hit Point Die to heal.", ["con"]),
  { ...general("Elemental Adept", "Choose Acid, Cold, Fire, Lightning, or Thunder. Your spells ignore Resistance to it, and you treat 1s on its damage dice as 2s.", MENTAL, { spellcasting: true }), repeatable: true },
  general("Fey Touched", "You learn Misty Step and one level 1 Divination or Enchantment spell, each castable once per Long Rest without a slot.", MENTAL),
  general("Grappler", "Punch and Grab: when you hit with an Unarmed Strike as part of the Attack action, you can use both its Damage and Grapple options, once per turn. You have Advantage on attack rolls against a creature Grappled by you, and moving a creature you've Grappled that's your size or smaller costs no extra movement.", PHYSICAL, { abilities: PHYSICAL }, true),
  general("Great Weapon Master", "When you hit with a Heavy weapon as part of the Attack action, add your Proficiency Bonus to the damage; after a Critical Hit or a kill with a melee weapon you can make one attack as a Bonus Action.", ["str"], { abilities: ["str"] }),
  general("Heavily Armored", "You gain training with Heavy armor.", ["str", "con"], { armor: "medium" }),
  general("Heavy Armor Master", "While wearing Heavy armor, Bludgeoning, Piercing, and Slashing damage you take is reduced by your Proficiency Bonus.", ["str", "con"], { armor: "heavy" }),
  general("Inspiring Leader", "When you finish a Short or Long Rest, give up to six creatures Temporary Hit Points equal to your character level + the modifier of the ability you increased.", ["wis", "cha"], { abilities: ["wis", "cha"] }),
  general("Keen Mind", "You gain proficiency (or Expertise) in one of Arcana, History, Investigation, Nature, or Religion, and can take the Study action as a Bonus Action.", ["int"], { abilities: ["int"] }),
  general("Lightly Armored", "You gain training with Light armor and Shields.", PHYSICAL),
  general("Mage Slayer", "Creatures you damage have Disadvantage on Concentration saves, and once per Long Rest you can turn a failed Intelligence, Wisdom, or Charisma save into a success.", PHYSICAL),
  general("Martial Weapon Training", "You gain proficiency with Martial weapons.", PHYSICAL),
  general("Medium Armor Master", "While wearing Medium armor, you can add up to 3 (instead of 2) from Dexterity to your AC.", PHYSICAL, { armor: "medium" }),
  general("Moderately Armored", "You gain training with Medium armor.", PHYSICAL, { armor: "light" }),
  general("Mounted Combatant", "You have Advantage on melee attacks against unmounted creatures within 5 feet of your mount, and your mount takes no damage on a successful Dexterity save.", ["str", "dex", "wis"]),
  general("Observant", "You gain proficiency (or Expertise) in Insight, Investigation, or Perception, and can take the Search action as a Bonus Action.", ["int", "wis"], { abilities: ["int", "wis"] }),
  general("Piercer", "Once per turn you can reroll one Piercing damage die, and your Critical Hits with Piercing damage roll one extra damage die.", PHYSICAL, { abilities: PHYSICAL }),
  general("Poisoner", "Your Poison damage ignores Resistance, and you can craft potent poison doses with a Poisoner's Kit.", ["dex", "int"]),
  general("Polearm Master", "After attacking with a Quarterstaff, Spear, or Heavy+Reach weapon you can make a butt-end attack as a Bonus Action, and creatures entering your reach provoke an Opportunity Attack.", PHYSICAL, { abilities: PHYSICAL }),
  general("Resilient", "Choose an ability you lack saving throw proficiency in: increase it by 1 and gain proficiency in its saving throws.", ALL),
  general("Ritual Caster", "You learn a number of level 1 Ritual spells equal to your Proficiency Bonus and can cast one of them once per Long Rest without its ritual time.", MENTAL, { abilities: MENTAL }),
  general("Sentinel", "Creatures you hit with an Opportunity Attack have Speed 0 for the turn, and you can make an Opportunity Attack when a creature within 5 feet attacks someone else or Disengages.", PHYSICAL, { abilities: PHYSICAL }),
  general("Shadow Touched", "You learn Invisibility and one level 1 Illusion or Necromancy spell, each castable once per Long Rest without a slot.", MENTAL),
  general("Sharpshooter", "Your ranged weapon attacks ignore Half and Three-Quarters Cover, have no Disadvantage in melee or at long range.", ["dex"], { abilities: ["dex"] }),
  general("Shield Master", "When you hit with a melee weapon as part of the Attack action, you can shield-bash to push the target 5 feet or knock it Prone; you can add your Shield's AC to Dexterity saves against effects targeting only you.", ["str"], { armor: "shield" }),
  general("Skill Expert", "You gain proficiency in one skill and Expertise in one skill you're proficient in.", ALL),
  general("Skulker", "You have Blindsight 10 feet, can Hide while Lightly Obscured, and missing a ranged attack doesn't reveal you.", ["dex"], { abilities: ["dex"] }),
  general("Slasher", "Once per turn when you hit with Slashing damage, reduce the target's Speed by 10 feet; your Critical Hits with it give the target Disadvantage on attacks until your next turn.", PHYSICAL, { abilities: PHYSICAL }),
  general("Speedy", "Your Speed increases by 10 feet, Dash ignores Difficult Terrain, and Opportunity Attacks against you have Disadvantage.", ["dex", "con"], { abilities: ["dex", "con"] }),
  general("Spell Sniper", "Your spell attacks ignore Half and Three-Quarters Cover, have no Disadvantage in melee, and spells with a 10+ foot range gain 60 feet.", MENTAL, { spellcasting: true }),
  general("Telekinetic", "You learn Mage Hand (invisible, +30 feet range), and as a Bonus Action can shove a creature within 30 feet 5 feet (Strength save).", MENTAL),
  general("Telepathic", "You can speak telepathically to a creature within 60 feet, and cast Detect Thoughts once per Long Rest without a slot.", MENTAL),
  general("War Caster", "You have Advantage on Concentration saves, can perform Somatic components with your hands full, and can cast a spell as an Opportunity Attack.", MENTAL, { spellcasting: true }),
  general("Weapon Master", "You gain the Mastery property of one kind of weapon you're proficient with, changeable on a Long Rest.", PHYSICAL),

  boon("Boon of Combat Prowess", "When you miss with an attack roll, you can hit instead. Once per turn.", true),
  boon("Boon of Dimensional Travel", "Immediately after you take the Attack action or the Magic action, you can teleport up to 30 feet to a space you can see.", true),
  boon("Boon of Energy Resistance", "You have Resistance to two damage types of your choice (Acid, Cold, Fire, Lightning, Necrotic, Poison, Psychic, Radiant, Thunder), and can redirect that damage type when you take it.", false),
  boon("Boon of Fate", "When you or a creature within 60 feet succeeds or fails a D20 Test, you can roll 2d4 and add or subtract it. Once per Initiative roll, or per Short or Long Rest.", true),
  boon("Boon of Fortitude", "Your Hit Point maximum increases by 40, and once per turn when you regain Hit Points you can regain an extra amount equal to your Constitution modifier.", false),
  boon("Boon of Irresistible Offense", "Your Bludgeoning, Piercing, and Slashing damage ignores Resistance, and on a natural 20 you deal extra damage equal to the ability score you increased.", true, ["str", "dex"]),
  boon("Boon of Recovery", "Once per Long Rest, when you'd drop to 0 Hit Points you drop to half your maximum instead, and you have a pool of ten d10s to heal yourself as a Bonus Action.", false),
  boon("Boon of Skill", "You gain proficiency in all skills, and Expertise in one of them.", false),
  boon("Boon of Speed", "Your Speed increases by 30 feet, and as a Bonus Action you can take the Disengage action, ending the Grappled condition on yourself.", false),
  boon("Boon of Spell Recall", "Whenever you cast a spell with a level 1-4 spell slot, roll 1d4: if it matches the slot's level, the slot isn't expended.", true, MENTAL, { spellcasting: true }),
  boon("Boon of the Night Spirit", "While in Dim Light or Darkness you can become Invisible as a Bonus Action, and you have Resistance to all damage except Psychic and Radiant.", true),
  boon("Boon of Truesight", "You have Truesight with a range of 60 feet.", true),
];

/** Whether `character` (about to be character level `level`) can take `feat` — its category's level, prerequisite, and not already taken unless repeatable. */
export function meetsFeatPrerequisite(feat: Feat, character: Character, level: number): boolean {
  if (level < (feat.category === "epicBoon" ? 19 : 4)) return false;
  if (!feat.repeatable && character.feats?.includes(feat.name)) return false;
  const p = feat.prerequisite;
  if (p?.abilities && !p.abilities.some(a => character.stats[a] >= 13)) return false;
  if (p?.spellcasting && !characterClasses(character).some(c => isSpellcaster(c.class))) return false;
  if (p?.armor && !effectiveArmorTraining(character).includes(p.armor)) return false;
  return true;
}

/** Highest a feat's ability increase can take a score. */
export function featAbilityCap(feat: Feat): number {
  return feat.category === "epicBoon" ? 30 : 20;
}
