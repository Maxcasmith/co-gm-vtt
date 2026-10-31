// ── Wand cores — homebrew: every Wand carries a monster-part core that favours one school of magic ──
// The core's school gets +1 to spell attack rolls and spell save DC; every other school gets -1. Only a wand held
// in a hand counts — a stowed one does nothing. Each wand also has a personality and a respect gauge (below): what its
// holder does moves it, and its tier shifts every number here, perks included.
// On top of that each core has a perk for its own school: the Dragon's +1 on every damage roll (each dart, each creature
// in the area), the Wraith's 1 HP back per enemy its necrotic damage hurts and 1 Temporary HP per necromancy cast, the
// Unicorn's +1 to the AC its abjurations grant (Mage Armor, Shield), the Sphinx's +1 initiative, the Mimic's damage-type
// shifting (bottom of this file). The Djinni has none on purpose (its +1 is meant to reach summons' attacks and DCs);
// ADD-IT-TO-THE-LATERBASE.md tracks the two still without one.
// Perks are small on purpose: they give a wizard a reason to pick a school, not a power spike.

import type { Character } from "./character.ts";
import type { RollModifier } from "./combat.ts";
import type { Item } from "./items.ts";
import { armsOnNextHit, damageTypeOptionsFor, type Spell } from "./spells.ts";

export const SPELL_SCHOOLS = ["Abjuration", "Conjuration", "Divination", "Enchantment", "Evocation", "Illusion", "Necromancy", "Transmutation"] as const;
export type SpellSchool = typeof SPELL_SCHOOLS[number];

export interface WandCore {
  name: string;
  school: SpellSchool;
  initiative?: number;
  /** Added to the AC a spell of its own school grants (Mage Armor's base, Shield's +5). */
  acBonus?: number;
  /** Added to every damage roll a spell of its own school makes, before resistance — per dart, per creature in an area. */
  damageBonus?: number;
  /** HP its holder regains per enemy they deal necrotic damage to — any source, not only its own school. */
  drain?: number;
  /** Temporary HP from casting a spell of its own school (set, not stacked), and extra on any Temporary HP that spell grants (False Life). */
  castTempHp?: number;
  /** Off the attack rolls and saves of each enemy targeted by a spell of its own school, failed save or not, until the caster's next turn starts. */
  targetPenalty?: number;
  /** +1 to checks with these skills while held, in a fight or out of one. */
  skills?: readonly string[];
  lore: string;
  /** What the wand's creature respects and rejects, as its holder reads it in the description — a vibe, not the rules. */
  likes: string;
  dislikes: string;
  /** The judge's yes/no questions about its holder's own action (wandJudge.ts): each true respect +1, each true reject -1. */
  respects: readonly [string, string, string, string, string];
  rejects: readonly [string, string, string, string, string];
  /** Damage types a spell cast through it can be turned into, by tier: [normal, +1, +2, +3] — each tier adds its row. */
  damageTypeTiers?: readonly (readonly string[])[];
}

export const WAND_CORES = {
  dragon: {
    name: "Dragon Horn", school: "Evocation", damageBonus: 1, lore: "Raw power that drowns out every subtler art.",
    likes: "superiority, boldness, standing firm", dislikes: "weakness, begging, compromise",
    respects: ["openly claimed to be stronger or better than an opponent", "took on a stronger foe or a danger head-on", "demanded something instead of asking for it", "stood firm and refused to compromise or give ground", "claimed a prize, treasure or territory as theirs"],
    rejects: ["begged, pleaded or grovelled", "fled or hid from a fight they could have taken", "knelt, submitted or yielded to someone", "backed down from a challenge or an insult", "compromised, or met someone halfway"],
  },
  unicorn: {
    name: "Unicorn Hair", school: "Abjuration", acBonus: 1, lore: "A unicorn's ward, and little else.",
    likes: "protection, kindness, the little guy", dislikes: "harshness, bullying, murder",
    respects: ["put themselves between an innocent and harm", "healed, shielded or rescued someone at a cost to themselves", "stood up for someone weaker against someone stronger", "spared a defeated foe", "gave real help to someone in need, for nothing in return"],
    rejects: ["killed someone helpless, surrendering or harmless", "threatened or intimidated someone weaker than them", "hurt someone to make them talk", "harmed an innocent or a bystander", "mocked or humiliated someone"],
  },
  mimic: {
    name: "Mimic Pseudopod", school: "Transmutation", lore: "A mimic only knows how to become something else.",
    damageTypeTiers: [["Fire", "Cold", "Lightning"], ["Poison", "Acid"], ["Necrotic", "Radiant"], ["Thunder", "Psychic", "Force"]],
    likes: "disguise, adapting, finding another way", dislikes: "exposure, rigidity, haste",
    respects: ["disguised themselves or passed as someone else", "changed their plan to fit a new situation", "lay in wait or ambushed someone", "used an object for something it isn't meant for", "found a way around an obstacle instead of forcing through it"],
    rejects: ["gave away their position or announced themselves", "repeated an approach that had already failed", "forced their way through when a way around was open", "acted before the right moment", "dropped their own disguise or cover"],
  },
  djinni: {
    name: "Djinni Sand", school: "Conjuration", lore: "Left in drifts wherever a djinni is called across the planes.",
    likes: "pride, freedom, luxury, exact words", dislikes: "servility, binding, sloppy deals",
    respects: ["demanded the respect or title owed to them", "freed a captive or a bound creature", "refused an order, or broke free of someone's control", "spent lavishly or claimed something beautiful", "worded a deal or request precisely, closing its loopholes"],
    rejects: ["obeyed someone's command without question", "imprisoned, chained or bound someone", "agreed to a deal without settling its terms", "was rude to a host or a noble", "argued a price down over a few coins"],
  },
  sphinx: {
    name: "Sphinx Whisker", school: "Divination", initiative: 1, lore: "It sees what's coming, and little else.",
    likes: "wisdom, foresight, planning", dislikes: "brashness, naivety",
    respects: ["scouted, studied or questioned before acting", "prepared for a danger before it arrived", "solved a riddle or puzzle by reasoning", "spotted a trap or a deception and acted on it", "chose a careful plan over a rash one"],
    rejects: ["rushed into an unknown danger without looking first", "believed an obvious lie or trusted a stranger blindly", "touched, opened or drank something unknown without checking it", "made a big decision on impulse", "ignored a clear warning"],
  },
  harpy: {
    name: "Harpy Feather", school: "Enchantment", targetPenalty: 1, lore: "Its song draws prey in.",
    likes: "luring, control, song", dislikes: "brute force, being swayed, bluntness",
    respects: ["talked someone into acting against their own interest", "lured an enemy into a trap", "sang, performed or entertained", "got someone to do their bidding", "turned enemies against each other"],
    rejects: ["used force where talking could have worked", "got talked into something themselves", "insulted someone they needed", "told a hard truth that cost them an advantage", "gave up on persuading someone and walked away"],
  },
  pixie: {
    name: "Pixie Dust", school: "Illusion", skills: ["Stealth", "Sleight of Hand", "Deception", "Performance", "Intimidation"], lore: "Shed in flight, and never quite where it seems.",
    likes: "mischief, recklessness, bargains, revelry", dislikes: "broken promises, refusing games, bad manners, caution",
    respects: ["solved a problem in a way nobody would expect", "played a trick: a prank, a lie, a disguise or an illusion", "played a game, made a bet, or joined in revelry", "struck a bargain, or traded a favour or a secret", "did something reckless: rushed in without looking, drank or touched something unknown, or ignored a warning"],
    rejects: ["broke a promise or a bargain", "refused a game, bet, riddle or challenge", "was rude to a host or broke hospitality", "made a careful plan or scouted ahead before acting", "gave up on a problem instead of trying something odd"],
  },
  wraith: {
    name: "Wraith Ash", school: "Necromancy", drain: 1, castTempHp: 1, lore: "Everyone dies; enough of them stay angry.",
    likes: "vengeance, death", dislikes: "mercy, warmth, care for the living",
    respects: ["took revenge on someone who wronged them or an ally", "killed a creature", "finished off a downed or dying foe", "swore vengeance or vowed that someone would die", "made use of the dead: a corpse, a spirit or undead"],
    rejects: ["healed or stabilized anyone, allies included", "spared an enemy they could have killed, or accepted a surrender", "forgave someone or accepted an apology", "laid the dead to rest or destroyed undead", "took a risk or a hit to protect someone else"],
  },
} as const satisfies Record<string, WandCore>;
export type WandCoreKey = keyof typeof WAND_CORES;

// ── Respect: every cored wand's own gauge, on the item (so it travels with the wand), -50..250 from 50 ──
// 0 or below: dead, won't cast at all. 1-49: a -1 wand (0 on its school, -2 on the rest, no perk). 50-99: normal
// (+1 / -1, perk as listed). Every 50 above adds +1 to everything — own school, the rest, the perk — up to +3 at 200.
export const WAND_RESPECT = { min: -50, max: 250, start: 50 } as const;

type Holder = Pick<Character, "inventory" | "equipment">;
type CoredItem = Pick<Item, "id" | "wandCore" | "respect">;

export const clampRespect = (r: number): number => Math.max(WAND_RESPECT.min, Math.min(WAND_RESPECT.max, Math.round(r)));
export const wandRespect = (item: Pick<Item, "respect">): number => item.respect ?? WAND_RESPECT.start;

/** The tier's step: -1, 0 (normal) .. +3, or null for a dead wand. */
export function wandTierStep(respect: number): number | null {
  if (respect <= 0) return null;
  if (respect < 50) return -1;
  return Math.min(3, Math.floor(respect / 50) - 1);
}

/** What the wand is called at its respect: "Dragon Horn Wand", "+2 Dragon Horn Wand", "-1 ...", "Dead ...". */
export function wandName(key: WandCoreKey, respect: number): string {
  const step = wandTierStep(respect);
  const base = `${WAND_CORES[key].name} Wand`;
  return step === null ? `Dead ${base}` : step ? `${step > 0 ? "+" : ""}${step} ${base}` : base;
}

/** The cored wand held in either hand (main hand first), if any. */
export function heldWand(char: Holder): { item: CoredItem; key: WandCoreKey; core: WandCore; step: number | null } | undefined {
  for (const id of [char.equipment?.mainHand, char.equipment?.offHand]) {
    const item = id ? char.inventory?.find(i => i.id === id) : undefined;
    if (item?.wandCore) return { item, key: item.wandCore, core: WAND_CORES[item.wandCore], step: wandTierStep(wandRespect(item)) };
  }
}

export function heldWandCore(char: Holder): WandCore | undefined {
  return heldWand(char)?.core;
}

/** Why the held wand won't let its holder cast, or null — a dead wand refuses every spell, cantrips and reactions too. */
export function deadWandBlocker(char: Holder): string | null {
  const held = heldWand(char);
  return held && held.step === null ? `Your ${held.core.name} wand refuses you — win back its respect, or put it away` : null;
}

/** To spell attack rolls and save DC for a spell of `school`: own school 1 + step, every other -1 + step. */
export function wandCoreSpellBonus(char: Holder, school: string | undefined): number {
  const held = heldWand(char);
  if (!held || held.step === null || !school) return 0;
  return (school === held.core.school ? 1 : -1) + held.step;
}

/** The held wand core's line for a spell attack roll's breakdown — none when it's 0. */
export function wandCoreAttackLines(char: Holder, school: string | undefined): RollModifier[] {
  const value = wandCoreSpellBonus(char, school);
  return value ? [{ label: `${heldWandCore(char)!.name} wand`, value }] : [];
}

const scaled = (base: number | undefined, step: number | null): number => (base && step !== null ? Math.max(0, base + step) : 0);

/** The held wand core's perk for a spell of `school`, scaled by its tier — 0 unless the core has it and it's the core's own school. */
export function wandCorePerk(char: Holder, school: string | undefined, perk: "acBonus" | "damageBonus" | "castTempHp" | "targetPenalty"): number {
  const held = heldWand(char);
  return held && held.core.school === school ? scaled(held.core[perk], held.step) : 0;
}

/** HP the held wand core gives back for dealing `damageType` damage to an enemy — the Wraith's, on necrotic. */
export function wandCoreDrain(char: Holder, damageType: string | undefined): number {
  const held = heldWand(char);
  return held && damageType?.toLowerCase() === "necrotic" ? scaled(held.core.drain, held.step) : 0;
}

/** The held wand core's bonus to a `skill` check, as a roll line — the Pixie's tricks (Stealth, Deception…). */
export function wandCoreSkillLines(char: Holder, skill: string | undefined): RollModifier[] {
  const held = heldWand(char);
  const value = held && skill && held.core.skills?.includes(skill) ? scaled(1, held.step) : 0;
  return value ? [{ label: `${held!.core.name} wand`, value }] : [];
}

export function wandCoreInitiativeLines(char: Holder): RollModifier[] {
  const held = heldWand(char);
  const value = held ? scaled(held.core.initiative, held.step) : 0;
  return value ? [{ label: `${held!.core.name} wand`, value }] : [];
}

// ── Damage-type shifting (the Mimic): pick a new damage type for a spell before casting it ──

/** Every type the held wand could ever offer, in tier order — what the picker's grid shows (locked ones greyed). */
export function wandDamageTypePool(char: Holder): string[] {
  return [...(heldWand(char)?.core.damageTypeTiers ?? []).flat()];
}

/** The types the held wand offers at its tier right now — none on a -1 or dead wand. */
export function wandDamageTypes(char: Holder): string[] {
  const held = heldWand(char);
  const tiers = held?.core.damageTypeTiers;
  return tiers && held.step !== null && held.step >= 0 ? tiers.slice(0, held.step + 1).flat() : [];
}

/** Whether the spell deals damage of its own — not through a weapon (smites, Booming Blade, True Strike, Hunter's Mark). */
function shiftableDamage(spell: Pick<Spell, "range" | "combat">): boolean {
  const c = spell.combat;
  if (!c || armsOnNextHit(spell) || c.weaponDamageTypeOptions?.length) return false;
  return [...(c.onHit ?? []), ...(c.onSave ?? [])].some(e => e.type === "damage") || !!c.sustainedBeam || !!c.hooks?.some(h => h.type === "recurringDamage" && h.damageType);
}

export interface DamageTypeChoice {
  /** The spell's own type — the preselected tile, always pickable. */
  defaultType: string;
  /** Every type the grid shows, in order. */
  grid: string[];
  /** The ones that can be picked now: the spell's own options and the wand's unlocked types. */
  unlocked: string[];
}

/** The damage-type pick a cast offers, or undefined when it offers none: the spell's own options (Chromatic Orb) and the held wand's types. */
export function damageTypeChoice(char: Holder, spell: Pick<Spell, "range" | "combat">): DamageTypeChoice | undefined {
  const native = damageTypeOptionsFor(spell);
  const shifting = shiftableDamage(spell);
  const pool = shifting ? wandDamageTypePool(char) : [];
  if (!native && !pool.length) return undefined;
  const own = native ? (native.includes("Thunder") ? "Thunder" : native[0]!) : firstDamageType(spell) ?? "Force";
  const grid = [...new Set([...(native ?? []), ...pool])].filter(t => t !== own);
  return { defaultType: own, grid, unlocked: [...new Set([own, ...(native ?? []), ...(shifting ? wandDamageTypes(char) : [])])] };
}

function firstDamageType(spell: Pick<Spell, "combat">): string | undefined {
  const c = spell.combat;
  return [...(c?.onHit ?? []), ...(c?.onSave ?? [])].find(e => e.type === "damage" && e.damageType)?.damageType
    ?? c?.sustainedBeam?.damageType ?? c?.hooks?.find(h => h.type === "recurringDamage" && h.damageType)?.damageType;
}

/**
 * The spell as it will really be cast: when `chosen` is a type the held wand unlocked (not one of the spell's own options),
 * every bit of damage it deals — each hit, the save's damage, a lingering burn, a beam — becomes that type. Everything else
 * reads the copy, so no damage path needs to know about wands.
 */
export function withWandDamageType<S extends Pick<Spell, "range" | "combat">>(char: Holder, spell: S, chosen: string | undefined): S {
  const c = spell.combat;
  if (!c || !chosen || damageTypeOptionsFor(spell)?.includes(chosen) || !shiftableDamage(spell) || !wandDamageTypes(char).includes(chosen)) return spell;
  const retype = <E extends { type: string; damageType?: string | undefined }>(e: E): E => (e.type === "damage" ? { ...e, damageType: chosen } : e);
  return {
    ...spell,
    combat: {
      ...c,
      ...(c.onHit ? { onHit: c.onHit.map(retype) } : {}),
      ...(c.onSave ? { onSave: c.onSave.map(retype) } : {}),
      ...(c.sustainedBeam ? { sustainedBeam: { ...c.sustainedBeam, damageType: chosen } } : {}),
      ...(c.hooks ? { hooks: c.hooks.map(h => (h.type === "recurringDamage" && h.damageType ? { ...h, damageType: chosen } : h)) } : {}),
    },
  };
}
