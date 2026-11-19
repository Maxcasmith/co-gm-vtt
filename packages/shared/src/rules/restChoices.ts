// "Change it when you finish a rest" features (2024 PHB). restChoiceFeatures lists what a character may change after
// a rest of a type; the after-rest overlay shows one section per feature, and applyRestChoices — run by the server on
// the overlay's answer — checks every pick against the same list. An empty answer (Cancel) keeps everything.
import type { Character } from "../types/character.ts";
import { ENERGY_RESISTANCE, ENERGY_RESISTANCE_TYPES } from "./feats.ts";
import { classLevel, hasClassLevel } from "../types/character.ts";
import { resourceCurrent, trySpendResource } from "../types/characterResources.ts";
import type { Spell } from "../types/spells.ts";
import { WILD_SHAPE_KEY, learnableWildShapeForms } from "../types/wildShape.ts";
import { levelGains } from "./classProgression.ts";
import { circleOfTheLand, landCircleSpells } from "./classes/druid.ts";
import { gridSwaps, preparePool, preparedGrid, preparingClasses, setPrepared } from "./preparation.ts";
import { PACT_OF_THE_TOME } from "./srd.ts";
import { WEAPON_MASTERY_CLASSES, WEAPON_MASTERY_KEY, weaponMasteryOptions } from "./weaponMastery.ts";

export type RestType = "short" | "long";
type RestSpell = Pick<Spell, "name" | "level" | "classes" | "isRitual" | "castingTime">;

/** Where a feature's picks live: a class's prepared grid, a set of castable spells, a featureChoices key, or slots. */
export type RestChoiceTarget =
  | { type: "grid"; cls: string }
  | { type: "spellSet"; source: string; level: number }
  | { type: "featureChoice"; key: string }
  /** Slots back up to `budget` levels, none above 5th, paying one use of `resource` (Arcane Recovery, Natural Recovery). */
  | { type: "arcaneRecovery"; budget: number; resource: string };

export interface RestChoiceFeature {
  key: string;
  label: string;
  description: string;
  target: RestChoiceTarget;
  /** What's picked now. A grid pads with `null` for empty slots; Arcane Recovery has none. */
  current: (string | null)[];
  /** What can be swapped in (beyond `current`). */
  options: string[];
  /** Most new picks allowed this rest — `null` is any number. Shared across features with the same swapGroup. */
  maxSwaps: number | null;
  swapGroup?: string;
  /** What each non-spell option does (Hunter's Prey, a weapon's Mastery, a Beast form) — the picker's detail panel. */
  describe?: Record<string, string>;
}

/** Answer per feature key: the grid's/set's names, or Arcane Recovery's slots recovered per level (index 0 = 1st). */
export type RestChoiceAnswer = Record<string, (string | null)[] | number[]>;

/** Classes that may change every prepared spell on a Long Rest; Paladin and Ranger replace one. */
const FULL_REPREPARE = ["Artificer", "Cleric", "Druid", "Wizard"];
/** Weapon Mastery: these classes change all their kinds on a Long Rest; Barbarian and Fighter change one. */
const ALL_MASTERY_SWAP = ["Paladin", "Ranger", "Rogue"];
const SPELL_MASTERY_KEYS = [["Spell Mastery (1st)", 1], ["Spell Mastery (2nd)", 2]] as const;

/** A level-up `option` choice the character's classes offer under `key` (Hunter's Prey's two options), name → description. */
function optionChoices(char: Character, key: string): Record<string, string> {
  for (const c of char.classes ?? [{ class: char.class, level: char.level ?? 1 }]) {
    for (let lvl = 1; lvl <= c.level; lvl++) {
      const choice = levelGains(c.class, lvl, c.subclass).choices.find(ch => ch.kind === "option" && ch.key === key);
      if (choice?.kind === "option") return Object.fromEntries(choice.options.map(o => [o.name, o.description]));
    }
  }
  return {};
}

function pick(key: string, label: string, description: string, current: string[], all: string[] | Record<string, string>, maxSwaps: number | null, swapGroup?: string): RestChoiceFeature {
  const names = Array.isArray(all) ? all : Object.keys(all);
  return {
    key, label, description, target: { type: "featureChoice", key }, current, options: names.filter(n => !current.includes(n)), maxSwaps,
    ...(swapGroup ? { swapGroup } : {}), ...(Array.isArray(all) ? {} : { describe: all }),
  };
}

function spellSet(char: Character, key: string, label: string, description: string, source: string, level: number, options: string[], maxSwaps: number | null, byName: Map<string, RestSpell>): RestChoiceFeature {
  const current = (char.spells ?? []).filter(n => (char.spellSources?.[n] ?? char.class) === source && byName.get(n)?.level === level);
  const known = new Set(char.spells ?? []);
  return { key, label, description, target: { type: "spellSet", source, level }, current, options: options.filter(n => !known.has(n)), maxSwaps };
}

/** Every feature the character may change after finishing a rest of `restType`. */
export function restChoiceFeatures(char: Character, restType: RestType, allSpells: RestSpell[]): RestChoiceFeature[] {
  const byName = new Map(allSpells.map(s => [s.name, s]));
  const lookup = (n: string) => byName.get(n);
  const out: RestChoiceFeature[] = [];
  const wizard = classLevel(char, "Wizard");

  if (restType === "long") {
    for (const cls of preparingClasses(char)) {
      const full = FULL_REPREPARE.includes(cls);
      if (!full && cls !== "Paladin" && cls !== "Ranger") continue; // Bard, Sorcerer, Warlock change spells on level-up only
      out.push({
        key: `prepare:${cls}`, label: `${cls} Prepared Spells`,
        description: full ? "Change any of your prepared spells." : "Replace one prepared spell with another.",
        target: { type: "grid", cls }, current: preparedGrid(char, cls, lookup), options: preparePool(char, cls, allSpells), maxSwaps: full ? null : 1,
      });
    }
    if (wizard > 0) {
      const wizCantrips = allSpells.filter(s => s.level === 0 && s.classes.includes("Wizard")).map(s => s.name);
      out.push(spellSet(char, "cantrip:Wizard", "Wizard Cantrip", "Replace one of your Wizard cantrips with another.", "Wizard", 0, wizCantrips, 1, byName));
    }
    for (const [key, level] of wizard >= 18 ? SPELL_MASTERY_KEYS : []) {
      const current = char.featureChoices?.[key] ?? [];
      if (!current.length) continue;
      const book = (char.spellbook ?? []).filter(n => byName.get(n)?.level === level && /^action$/i.test(byName.get(n)?.castingTime ?? ""));
      out.push(pick(key, `Spell Mastery — level ${level}`, "Replace one of your Spell Mastery spells with another of the same level.", current, book, 1, "Spell Mastery"));
    }
    const masteryClasses = Object.keys(WEAPON_MASTERY_CLASSES).filter(c => hasClassLevel(char, c));
    const mastered = char.featureChoices?.[WEAPON_MASTERY_KEY] ?? [];
    if (masteryClasses.length && mastered.length) {
      const all = Object.fromEntries(masteryClasses.flatMap(c => weaponMasteryOptions(c).map(o => [o.name, o.description])));
      const anyAll = masteryClasses.some(c => ALL_MASTERY_SWAP.includes(c));
      out.push(pick(WEAPON_MASTERY_KEY, "Weapon Mastery", anyAll ? "Change the kinds of weapons you've mastered." : "Change one of the kinds of weapons you've mastered.", mastered, all, anyAll ? null : 1));
    }
    const land = char.featureChoices?.["Land"];
    if (land?.length) out.push(pick("Land", "Circle Land", "Choose the land whose circle spells you have prepared.", land, optionChoices(char, "Land"), null));
    const forms = char.featureChoices?.[WILD_SHAPE_KEY];
    if (forms?.length) out.push(pick(WILD_SHAPE_KEY, "Wild Shape Forms", "Replace one of your known forms with another eligible one.", forms,
      Object.fromEntries(learnableWildShapeForms(char).map(f => [f.name, `CR ${f.cr} ${f.size} Beast · AC ${f.ac} · Speed ${f.speedFt} ft${f.fly ? ", flies" : ""} · ${f.attack.name} +${f.attack.bonus} (${f.attack.dice} ${f.attack.damageType})`])), 1));
  }

  if (restType === "short" && wizard >= 5) {
    out.push({
      key: "memorize", label: "Memorize Spell", description: "Swap one prepared Wizard spell for another level 1+ spell in your spellbook.",
      target: { type: "grid", cls: "Wizard" }, current: preparedGrid(char, "Wizard", lookup), options: preparePool(char, "Wizard", allSpells), maxSwaps: 1,
    });
  }
  if (restType === "short" && wizard > 0 && resourceCurrent(char, "arcaneRecovery") > 0 && (char.spellSlotsUsed ?? []).slice(0, 5).some(n => n > 0)) {
    out.push({
      key: "arcaneRecovery", label: "Arcane Recovery", description: `Recover expended spell slots totalling up to ${Math.ceil(wizard / 2)} levels, none above 5th. Once per Long Rest.`,
      target: { type: "arcaneRecovery", budget: Math.ceil(wizard / 2), resource: "arcaneRecovery" }, current: [], options: [], maxSwaps: null,
    });
  }
  // Circle of the Land 6 Natural Recovery: the same slot recovery, half the Druid level (round up), once per Long Rest.
  const druid = classLevel(char, "Druid");
  if (restType === "short" && resourceCurrent(char, "naturalRecoverySlots") > 0 && (char.spellSlotsUsed ?? []).slice(0, 5).some(n => n > 0)) {
    out.push({
      key: "naturalRecoverySlots", label: "Natural Recovery", description: `Recover expended spell slots totalling up to ${Math.ceil(druid / 2)} levels, none above 5th. Once per Long Rest.`,
      target: { type: "arcaneRecovery", budget: Math.ceil(druid / 2), resource: "naturalRecoverySlots" }, current: [], options: [], maxSwaps: null,
    });
  }

  for (const key of ["Hunter's Prey", "Defensive Tactics", "Fiendish Resilience"]) {
    const current = char.featureChoices?.[key];
    if (current?.length) out.push(pick(key, key, "Swap to the other option.", current, optionChoices(char, key), null));
  }
  // Epic Boon of Energy Resistance: the two types can change on a Long Rest.
  const energy = char.featureChoices?.[ENERGY_RESISTANCE];
  if (restType === "long" && char.feats?.includes(ENERGY_RESISTANCE) && energy?.length) {
    out.push(pick(ENERGY_RESISTANCE, ENERGY_RESISTANCE, "Change the damage types you resist.", energy, ENERGY_RESISTANCE_TYPES, null));
  }
  if (char.invocations?.includes(PACT_OF_THE_TOME.label)) {
    const label = PACT_OF_THE_TOME.label;
    out.push(spellSet(char, "tome:cantrips", "Book of Shadows — Cantrips", `Choose ${PACT_OF_THE_TOME.cantrips} cantrips from any class.`, label, 0, allSpells.filter(s => s.level === 0).map(s => s.name), null, byName));
    out.push(spellSet(char, "tome:rituals", "Book of Shadows — Rituals", `Choose ${PACT_OF_THE_TOME.spells} level 1 Ritual spells from any class.`, label, 1, allSpells.filter(s => s.level === 1 && s.isRitual).map(s => s.name), null, byName));
  }
  return out;
}

/** Why an answer is refused, or null if every pick is allowed. */
export function restChoicesError(features: RestChoiceFeature[], answer: RestChoiceAnswer): string | null {
  const swapsByGroup = new Map<string, number>();
  for (const [key, value] of Object.entries(answer)) {
    const f = features.find(x => x.key === key);
    if (!f) return `${key} can't be changed after this rest`;
    if (f.target.type === "arcaneRecovery") {
      const slots = value as number[];
      if (!slots.every(n => Number.isInteger(n) && n >= 0) || slots.slice(5).some(n => n > 0)) return `${f.label} recovers 1st–5th level slots only`;
      if (slots.reduce((sum, n, i) => sum + n * (i + 1), 0) > f.target.budget) return `${f.label} is over its level budget`;
      continue;
    }
    const names = value as (string | null)[];
    const filled = names.filter((n): n is string => n !== null);
    if (new Set(filled).size !== filled.length) return `${f.label}: a spell or option is listed twice`;
    if (filled.some(n => !f.current.includes(n) && !f.options.includes(n))) return `${f.label}: that pick isn't allowed`;
    const size = f.target.type === "grid" ? f.current.length : f.current.filter(n => n !== null).length;
    if (f.target.type === "grid" ? filled.length > size : filled.length !== size) return `${f.label}: wrong number of picks`;
    const group = f.swapGroup ?? f.key;
    const swaps = (swapsByGroup.get(group) ?? 0) + gridSwaps(f.current, names);
    swapsByGroup.set(group, swaps);
    if (f.maxSwaps !== null && swaps > f.maxSwaps) return `${f.label}: only ${f.maxSwaps} change${f.maxSwaps === 1 ? "" : "s"} allowed`;
  }
  return null;
}

/** The character patch an allowed answer makes. Check restChoicesError first. */
export function applyRestChoices(char: Character, features: RestChoiceFeature[], answer: RestChoiceAnswer, allSpells: RestSpell[]): Partial<Character> {
  const byName = new Map(allSpells.map(s => [s.name, s]));
  const lookup = (n: string) => byName.get(n);
  let next: Character = { ...char };
  for (const [key, value] of Object.entries(answer)) {
    const f = features.find(x => x.key === key)!;
    const t = f.target;
    if (t.type === "arcaneRecovery") {
      const slots = value as number[];
      if (!slots.some(n => n > 0)) continue;
      const resourceUses = trySpendResource(next, t.resource);
      if (!resourceUses) continue;
      const used = [...(next.spellSlotsUsed ?? [])];
      slots.forEach((n, i) => { used[i] = Math.max(0, (used[i] ?? 0) - n); });
      next = { ...next, spellSlotsUsed: used, resourceUses };
      continue;
    }
    const names = (value as (string | null)[]).filter((n): n is string => n !== null);
    if (t.type === "grid") next = { ...next, ...setPrepared(next, t.cls, names, lookup) };
    else if (t.type === "spellSet") next = { ...next, ...replaceSpells(next, f.current.filter((n): n is string => n !== null), names, t.source) };
    else {
      if (t.key === "Land") next = { ...next, ...swapLand(next, f.current[0] ?? undefined, names[0]) };
      next = { ...next, featureChoices: { ...next.featureChoices, [t.key]: names } };
    }
  }
  return { spells: next.spells ?? [], spellSources: next.spellSources ?? {}, featureChoices: next.featureChoices ?? {}, spellSlotsUsed: next.spellSlotsUsed ?? [], resourceUses: next.resourceUses ?? {} };
}

/** `old` swapped for `names` in `spells`, each new one taking a dropped one's place, recorded under `source`. */
function replaceSpells(char: Character, old: string[], names: string[], source: string): Pick<Character, "spells" | "spellSources"> {
  const spellSources = { ...char.spellSources };
  for (const n of old) if (!names.includes(n)) delete spellSources[n];
  for (const n of names) spellSources[n] = source;
  const queue = names.filter(n => !old.includes(n));
  const spells = (char.spells ?? []).flatMap(n => (old.includes(n) && !names.includes(n) ? (queue.length ? [queue.shift()!] : []) : [n]));
  return { spells: [...spells, ...queue], spellSources };
}

/** Circle of the Land: the old land's always-prepared spells go, the new land's come in. */
function swapLand(char: Character, from: string | undefined, to: string | undefined): Pick<Character, "spells" | "spellSources"> {
  const lvl = classLevel(char, "Druid");
  const oldSpells = landCircleSpells(from, lvl).filter(n => char.spellSources?.[n] === circleOfTheLand.name);
  const newSpells = landCircleSpells(to, lvl).filter(n => !char.spells?.includes(n) || oldSpells.includes(n));
  return replaceSpells(char, oldSpells, newSpells, circleOfTheLand.name);
}
