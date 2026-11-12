// What each condition does, as the Shortcuts and Info overlay shows it (Max, 2026-11-12): the 2024 SRD wording in short,
// then a "Here:" line wherever this game plays it differently. Keyed by every Condition, so a new one fails typecheck
// until it is described here. Keep it true to the engine: when a condition's rules
// change (combat/conditions/, runtime/wet.ts, runtime/burning.ts...), change its line here in the same pass.
import type { Condition } from "./conditions.ts";

export interface ConditionInfo { text: string; here?: string }

export const CONDITION_INFO: Record<Condition | "Exhaustion", ConditionInfo> = {
  Blinded: { text: "You can't see, and fail any ability check that needs sight. Attack rolls against you have Advantage; yours have Disadvantage." },
  Burning: {
    text: "You take 1d4 Fire damage at the start of each of your turns. An action to drop Prone and roll on the ground puts it out, as does being doused or submerged.",
    here: "A Wet creature can't catch fire, and becoming Wet puts it out.",
  },
  Charmed: {
    text: "You can't attack the charmer or target it with damaging abilities or magical effects. The charmer has Advantage on ability checks to interact with you socially.",
    here: "In a fight, the charmer's parley roll gets the Advantage; outside one, the DM plays it.",
  },
  Concentrating: {
    text: "You're keeping a spell going. Taking damage calls for a Constitution save (DC 10, or half the damage if higher, up to 30) or the spell ends. It also ends if you're Incapacitated, die, or cast another Concentration spell.",
    here: "Shown as a condition so you can see what you're holding.",
  },
  Deafened: { text: "You can't hear, and fail any ability check that needs hearing." },
  Exhaustion: { text: "Each level gives −2 to every D20 Test and −5 ft of Speed. Level 6 kills. Finishing a Long Rest removes one level." },
  Flying: {
    text: "You're in the air. Height counts for reach, range, areas and hazards on the ground. If the flight ends while you're aloft, you fall: 1d6 Bludgeoning per 10 ft fallen.",
  },
  Frightened: { text: "While the source of your fear is in sight, you have Disadvantage on ability checks and attack rolls, and you can't willingly move closer to it." },
  Grappled: { text: "Your Speed is 0, and you have Disadvantage on attack rolls against anyone but the grappler. The grappler can drag you along. An action and an Athletics or Acrobatics check against the grapple's DC frees you." },
  Incapacitated: { text: "You can't take actions, Bonus Actions or Reactions, and your Concentration breaks. You can't speak, and have Disadvantage on Initiative." },
  Invisible: {
    text: "You can't be seen. Your attack rolls have Advantage, and attack rolls against you have Disadvantage, unless the attacker can see you somehow.",
    here: "Hiding makes you Invisible until you attack or are found.",
  },
  Paralyzed: { text: "Incapacitated, and your Speed is 0. You fail Strength and Dexterity saves. Attack rolls against you have Advantage, and a hit from within 5 ft is a Critical Hit." },
  Petrified: { text: "Turned to stone: Incapacitated, Speed 0, unaware of your surroundings. Attack rolls against you have Advantage; you fail Strength and Dexterity saves, resist all damage and are immune to Poison." },
  Poisoned: { text: "You have Disadvantage on attack rolls and ability checks." },
  Prone: { text: "You can only crawl (each foot costs 2) or stand up (half your Speed). Your attack rolls have Disadvantage. Attacks against you have Advantage from within 5 ft, Disadvantage from farther." },
  Restrained: { text: "Your Speed is 0. Attack rolls against you have Advantage; yours have Disadvantage, and so do your Dexterity saves." },
  Silenced: { text: "You can't speak, so you can't cast a spell with a Verbal component." },
  Stunned: { text: "Incapacitated. You fail Strength and Dexterity saves, and attack rolls against you have Advantage." },
  Unconscious: {
    text: "Incapacitated and Prone, Speed 0, and you drop what you're holding. You fail Strength and Dexterity saves; attack rolls against you have Advantage, and a hit from within 5 ft is a Critical Hit.",
    here: "What it holds stays in its hands.",
  },
  Wet: {
    text: "Soaked for 2 rounds. You can't burn, and Fire damage is halved and dries you. Cold damage that lands freezes you — Restrained until the end of your next turn — unless you saved against it. Lightning deals 1d4 more.",
  },
};
