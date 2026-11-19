import { actionCostFromCastingTime, type Spell } from "shared";

// Beginner explanations for the spell details' hover tooltips (2024 rules). Plain text; "\n" starts a new line.

const SCHOOLS: Record<string, string> = {
  Abjuration: "The Abjuration school focuses on spells that protect. Think magical shields, wards and barriers that block harm, and spells that end or undo other magic. Pick these to keep yourself and your friends safe.",
  Conjuration: "The Conjuration school focuses on spells that bring things into the world. They summon creatures, create objects or magical effects out of thin air, or move someone from one place to another.",
  Divination: "The Divination school focuses on spells that reveal information. They let you find hidden things, detect danger, learn secrets, or glimpse what is about to happen. They are rarely for fighting, and often save you from a bad surprise.",
  Enchantment: "The Enchantment school focuses on spells that affect minds. They charm creatures into being friendly, command them, or calm or scare them. They work by influencing how someone thinks or feels, not by hurting them.",
  Evocation: "The Evocation school focuses on spells that shape raw magical energy into fire, lightning, cold, thunder, force or light. It is the school of blasts and bolts, so most direct damage spells are here.",
  Illusion: "The Illusion school focuses on spells that trick the senses. They create false sights, sounds and images, or hide and disguise things. Nothing they make is real, but creatures that believe it will act as if it is.",
  Necromancy: "The Necromancy school focuses on spells that deal with life and death. They drain life force, weaken the living, or command the undead, and some mend the living instead.",
  Transmutation: "The Transmutation school focuses on spells that change things. They alter the shape, size or nature of a creature or object, such as making you stronger or faster, or turning one thing into another.",
};

export const schoolTip = (school: string): string =>
  `${school} (school of magic)\n${SCHOOLS[school] ?? "A school of magic: a way of grouping spells by what they do."}\n\nEvery spell belongs to one of eight schools of magic, which sort spells by what they do.`.trim();

export const levelTip = (spell: Pick<Spell, "level" | "levelLabel">): string =>
  spell.level === 0
    ? "Cantrip\nA simple spell you can cast as often as you like. It never uses a spell slot."
    : `${spell.levelLabel} level\nCasting it uses up a spell slot of this level (or higher). Spell slots come back after a Long Rest (Warlocks get theirs back after a Short Rest too).`;

export const RITUAL_TIP = "Ritual\nIf you have the Ritual Casting trait for it, you can cast this without a spell slot by taking 10 extra minutes.";

export const STAT_TIPS = {
  castingTime: "Casting Time\nHow much of your turn the spell takes to cast.",
  range: "Range\nHow far away the target (or the spell's starting point) can be. One square on the map is 5 feet.",
  components: "Components\nWhat you need to cast it: V is speaking, S is gesturing with a free hand, M is a material item (or a spellcasting focus).",
  duration: "Duration\nHow long the effect lasts once cast.",
} as const;

export function castTimeTip(castingTime: string): string {
  const kind = actionCostFromCastingTime(castingTime);
  const detail = kind === "action" ? "Uses your Action for the turn. Most spells use this."
    : kind === "bonusAction" ? "Uses your Bonus Action, a quick extra you get once per turn. If you cast a spell with a Bonus Action, the only other spell you can cast that turn is a cantrip."
    : kind === "reaction" ? "Cast in response to a trigger, even on someone else's turn. Uses your Reaction (one per round)."
    : "Takes this long to cast, so it's for use outside a fight.";
  return `${STAT_TIPS.castingTime}\n\n${detail}`;
}

export function rangeTip(range: string): string {
  const r = range.trim().toLowerCase();
  const detail = r === "self" ? "Affects only you, or starts from you (a cone or burst that begins at your position)."
    : r === "touch" ? "You must be next to the target, within reach."
    : r === "sight" ? "Any target you can see."
    : r === "unlimited" ? "No limit on distance."
    : /(\d+)\s*(feet|ft)/.test(r) ? `The target must be within ${/(\d+)/.exec(r)![1]} feet of you (${Number(/(\d+)/.exec(r)![1]) / 5} map squares).`
    : "";
  return detail ? `${STAT_TIPS.range}\n\n${detail}` : STAT_TIPS.range;
}

export function componentsTip(components: string): string {
  const has = (c: string) => new RegExp(`(^|[^A-Za-z])${c}([^A-Za-z]|$)`).test(components.split("(")[0]!);
  const parts = [
    has("V") && "V (Verbal): you speak the incantation, so a silenced or gagged caster can't cast it.",
    has("S") && "S (Somatic): you gesture, which needs a free hand.",
    has("M") && "M (Material): you need the item named in brackets, or a spellcasting focus in its place. If it has a gold cost, you must have the real thing.",
  ].filter(Boolean);
  return parts.length ? `${STAT_TIPS.components}\n\n${parts.join("\n")}` : STAT_TIPS.components;
}

export function durationTip(duration: string): string {
  const d = duration.trim().toLowerCase();
  const detail = d.startsWith("concentration") ? "You must keep concentrating. Casting another Concentration spell, or taking damage and failing a Constitution save, ends it early."
    : d === "instantaneous" ? "It happens at once and is over. Nothing lingers to keep track of."
    : d.startsWith("until dispelled") ? "Lasts until something ends it, such as the Dispel Magic spell."
    : "Lasts for this long, then ends.";
  return `${STAT_TIPS.duration}\n\n${detail}`;
}

export const VALUE_TITLES = { damage: "Damage", heal: "Healing", tempHp: "Armor" } as const;

export const VALUE_TIPS = {
  damage: "Damage\nHit Points a target loses when the spell hits.",
  heal: "Healing\nHit Points a creature regains. It can't go above its maximum.",
  tempHp: "Armor (Temporary Hit Points)\nA buffer that soaks up damage before real Hit Points do. It doesn't stack with other Temp HP, and it fades after a Long Rest.",
} as const;

export const RANGE_PILL_TIP = "Lowest and highest total the dice can roll.";
export const AVG_TIP = "Average roll: the typical result over many casts.";
