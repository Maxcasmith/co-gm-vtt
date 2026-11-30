import { SRD_SPELLS } from "./srdSpells.ts";

/**
 * Where a piece of rules content comes from — a book, the SRD, or our own Homebrew. An admin enables sources globally
 * (Admin → Content Sources, AppConfig.enabledSources); the SRD is always on. Pickers (creation, level-up, the spell
 * list) offer only enabled sources; what a character already has keeps working when its source is switched off.
 */
export const CONTENT_SOURCES = [
  { id: "srd", label: "SRD 5.2.1", alwaysOn: true },
  { id: "phb24", label: "Player's Handbook (2024), beyond the SRD" },
  { id: "homebrew", label: "Homebrew (our own material)" },
  { id: "xge", label: "Xanathar's Guide to Everything" },
  { id: "tce", label: "Tasha's Cauldron of Everything" },
  { id: "frhof", label: "Forgotten Realms: Heroes of Faerûn" },
  { id: "egw", label: "Explorer's Guide to Wildemount" },
  { id: "ftd", label: "Fizban's Treasury of Dragons" },
  { id: "scc", label: "Strixhaven: A Curriculum of Chaos" },
  { id: "bmt", label: "The Book of Many Things" },
  { id: "aag", label: "Astral Adventurer's Guide" },
  { id: "idrotf", label: "Icewind Dale: Rime of the Frostmaiden" },
  { id: "sato", label: "Sigil and the Outlands" },
  { id: "ggr", label: "Guildmasters' Guide to Ravnica" },
  { id: "efa", label: "Eberron: Forge of the Artificer" },
  { id: "ai", label: "Acquisitions Incorporated" },
] as const satisfies readonly { id: string; label: string; alwaysOn?: true }[];

export type SourceId = (typeof CONTENT_SOURCES)[number]["id"];

/** The spell catalogue's Source column (Spells.csv) → our source id. */
export const SPELL_CSV_SOURCES: Record<string, SourceId> = {
  "PHB'24": "phb24", XGE: "xge", TCE: "tce", FRHoF: "frhof", EGW: "egw", FTD: "ftd", SCC: "scc", BMT: "bmt",
  AAG: "aag", IDRotF: "idrotf", SatO: "sato", GGR: "ggr", EFA: "efa", AI: "ai",
};

/** A spell's source: the SRD's 339 first (they're in the PHB too), then the catalogue's book. Unknown books are ours. */
export function spellSourceId(spell: { name: string; source: string }): SourceId {
  return SRD_SPELLS.has(spell.name) ? "srd" : SPELL_CSV_SOURCES[spell.source] ?? "homebrew";
}
export const spellEnabled = (spell: { name: string; source: string }, enabled: ReadonlySet<SourceId>) => enabled.has(spellSourceId(spell));

/** Every source — for tools and tests that see all content. */
export const ALL_SOURCES: ReadonlySet<SourceId> = new Set(CONTENT_SOURCES.map(s => s.id));

/** What's on: the admin's picks, always with the SRD. Unset config means the SRD alone. */
export function enabledSourceSet(enabled: readonly string[] | undefined): Set<SourceId> {
  const known = new Set<string>(CONTENT_SOURCES.map(s => s.id));
  return new Set<SourceId>(["srd", ...(enabled ?? []).filter((id): id is SourceId => known.has(id))]);
}
