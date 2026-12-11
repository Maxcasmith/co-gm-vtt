import type { CreatureType } from "../types/combat.ts";
import type { Character } from "../types/character.ts";
import { characterClasses } from "../types/character.ts";

/** SRD 5.2.1 Standard Languages — a character knows Common plus two of these (2024 PHB, Choose Languages). */
export const STANDARD_LANGUAGES = ["Common", "Common Sign Language", "Draconic", "Dwarvish", "Elvish", "Giant", "Gnomish", "Goblin", "Halfling", "Orc"] as const;
/** SRD 5.2.1 Rare Languages — secret or from other planes; a feature grants them (Thieves' Cant, Druidic). Primordial covers Aquan, Auran, Ignan and Terran. */
export const RARE_LANGUAGES = ["Abyssal", "Celestial", "Deep Speech", "Druidic", "Infernal", "Primordial", "Sylvan", "Thieves' Cant", "Undercommon"] as const;
export const LANGUAGES: readonly string[] = [...STANDARD_LANGUAGES, ...RARE_LANGUAGES];

/** Languages a class grants outright (2024 PHB): Rogue 1 Thieves' Cant, Druid 1 Druidic. */
export const CLASS_LANGUAGES: Record<string, string[]> = { Rogue: ["Thieves' Cant"], Druid: ["Druidic"] };

/**
 * The tongue of a people, for NPCs and creatures (a player character picks theirs instead — the 2024 rules give a
 * species no fixed languages). Humans have none of their own: they speak Common.
 */
export const PEOPLE_LANGUAGES: Record<string, string[]> = {
  Aasimar: ["Celestial"], Dragonborn: ["Draconic"], Dwarf: ["Dwarvish"], Elf: ["Elvish"], Gnome: ["Gnomish"],
  Goliath: ["Giant"], Halfling: ["Halfling"], Human: [], Orc: ["Orc"], Tiefling: ["Infernal"],
  // 2024 MM goblinoids are Fey but speak Common and Goblin, not Sylvan.
  Goblin: ["Goblin"], Hobgoblin: ["Goblin"], Bugbear: ["Goblin"],
};

/** The tongue a creature of this type speaks when it speaks at all — a dragon Draconic, a fey Sylvan. */
export const CREATURE_TYPE_LANGUAGES: Partial<Record<CreatureType, string[]>> = {
  Aberration: ["Deep Speech"], Celestial: ["Celestial"], Dragon: ["Draconic"], Elemental: ["Primordial"],
  Fey: ["Sylvan"], Fiend: ["Infernal"], Giant: ["Giant"],
};

/** Creature types that never speak: no language, so nothing they "say" is words. */
export const SPEECHLESS_TYPES: readonly CreatureType[] = ["Beast", "Ooze", "Plant"];

/**
 * Whether a creature knows Common is answered once, when it is first written (the generation call answers these),
 * and stored — never asked again. Common is the trade tongue, not native everywhere.
 */
export const COMMON_CHECKLIST = [
  { id: "speaks", question: "Can it speak and understand a language at all?" },
  { id: "dealsWithOthers", question: "Does it live among, trade with, or regularly deal with people of other peoples — a town, a road, a port, a mixed band?" },
  { id: "raisedWithCommon", question: "Was it raised or schooled where Common is spoken?" },
  { id: "cutOff", question: "Has it lived cut off from other peoples — a hidden enclave, the deep wild, another plane?" },
] as const;
export type CommonChecklist = Partial<Record<(typeof COMMON_CHECKLIST)[number]["id"], boolean>>;

/** The checklist's verdict: it speaks, and either deals with other peoples or grew up with Common and hasn't been cut off since. */
export function knowsCommon(a: CommonChecklist): boolean {
  return !!a.speaks && (!!a.dealsWithOthers || (!!a.raisedWithCommon && !a.cutOff));
}

/**
 * A creature's languages when nothing was written for it: its people's or type's tongue, plus Common for a speaking
 * Humanoid; none for a beast, an ooze, a plant, or anything too dull to talk (Intelligence under 6).
 */
export function defaultLanguages(c: { species?: string | undefined; creatureType?: CreatureType | undefined; int?: number | undefined; templateKey?: string | undefined }): string[] {
  if ((c.creatureType && SPEECHLESS_TYPES.includes(c.creatureType)) || (c.int !== undefined && c.int < 6)) return [];
  const people = c.species ?? peopleOfTemplate(c.templateKey);
  const peopleTongue = people ? PEOPLE_LANGUAGES[people] : undefined;
  const own = peopleTongue ?? (c.creatureType ? CREATURE_TYPE_LANGUAGES[c.creatureType] : undefined) ?? [];
  // A people (any type — a Fey goblin too) trades in Common, as a Humanoid does.
  const common = !c.creatureType || c.creatureType === "Humanoid" || peopleTongue ? ["Common"] : [];
  return [...new Set([...common, ...own])];
}

/** The people a catalogue template names by its slug's first word ("Fey/Small/goblin-archer" → Goblin), if it's one of PEOPLE_LANGUAGES. */
function peopleOfTemplate(templateKey: string | undefined): string | undefined {
  const word = templateKey?.split("/").pop()?.split("-")[0]?.toLowerCase();
  return word ? Object.keys(PEOPLE_LANGUAGES).find(p => p.toLowerCase() === word) : undefined;
}

/** The language a speaker uses with a listener: Common if both know it, else the first they share — undefined if none. */
export function sharedLanguage(speaker: readonly string[], listener: readonly string[]): string | undefined {
  if (speaker.includes("Common") && listener.includes("Common")) return "Common";
  return speaker.find(l => listener.includes(l));
}

// Each language's look on the page when it isn't understood: a letter cipher, one key per language — vowels swap for
// vowels and consonants for consonants, so it reads as words in plain letters any font can show (the old glyph
// alphabets came out as boxes without the right font — Max, 2026-11-06). The same word always comes out the same.
const VOWELS = "aeiou", CONSONANTS = "bcdfghjklmnpqrstvwxyz", DIGITS = "0123456789";

function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  return h >>> 0;
}

/** `set` shuffled by `seed` (Fisher–Yates on a hash stream), never leaving a letter in its own place. */
function shuffled(set: string, seed: string): string {
  const out = [...set];
  let h = hash(seed);
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 13), 2246822507) >>> 0;
    const j = h % i; // j < i: a derangement (Sattolo), so no letter maps to itself
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out.join("");
}

const keys = new Map<string, Map<string, string>>();
function cipherKey(language: string): Map<string, string> {
  let key = keys.get(language);
  if (!key) {
    key = new Map();
    for (const set of [VOWELS, CONSONANTS, DIGITS]) {
      const to = shuffled(set, `${language}:${set}`);
      [...set].forEach((c, i) => key!.set(c, to[i]!));
    }
    keys.set(language, key);
  }
  return key;
}

/** `text` as someone who doesn't know `language` sees it: every letter and digit put through that language's cipher,
 * case, length, spacing and punctuation kept. */
export function scramble(text: string, language: string): string {
  const key = cipherKey(language);
  return [...text].map(ch => {
    const to = key.get(ch.toLowerCase());
    if (!to) return ch;
    return ch === ch.toLowerCase() ? to : to.toUpperCase();
  }).join("");
}

/** Every language a character knows: Common, what they picked, and what their classes grant. */
export function characterLanguages(character: Pick<Character, "class" | "level" | "classes" | "languages"> & Partial<Pick<Character, "activePotions">>): string[] {
  if (character.activePotions?.some(p => p.design.parts.some(part => part.kind === "tongues"))) return [...LANGUAGES]; // Tongues
  const granted = characterClasses(character).flatMap(c => CLASS_LANGUAGES[c.class] ?? []);
  return [...new Set(["Common", ...(character.languages ?? []), ...granted])];
}

/** A creation pick made safe: Common plus at most two distinct Standard languages. */
export function creationLanguages(picks: unknown): string[] {
  const standard = (Array.isArray(picks) ? picks : []).filter((l): l is string => typeof l === "string" && l !== "Common" && (STANDARD_LANGUAGES as readonly string[]).includes(l));
  return ["Common", ...[...new Set(standard)].slice(0, 2)];
}
