import type { EnemyRole, EnemyStatBlock, PartyMeasure } from "./combat.ts";
import type { EncounterGroup, EncounterTier, RosterVariant } from "./dungeon.ts";
import type { BossParty, BossPrice, GmBossDraft } from "./gmBoss.ts";

// A co-GM game's encounter designer (docs/CO-GM.md, Encounter Design): fights the GM builds and saves, each unit bought
// out of its own purse and the whole out of the fight's — the same purses and threat a full-AI room is bought with
// (api dungeon/encounterBudget.ts).

/** How hard a fight is: the engine's tiers, by the names the GM picks them by. */
export type GmDifficulty = Exclude<EncounterTier, "none">;
export const GM_DIFFICULTIES: GmDifficulty[] = ["low", "moderate", "high", "deadly"];
export const DIFFICULTY_LABELS: Record<GmDifficulty, string> = { low: "Easy", moderate: "Medium", high: "Hard", deadly: "Deadly" };

/** The kinds of fighter a unit can be — every role but Boss (a boss is a unit with `boss` set) and Civilian. */
export type GmUnitRole = Exclude<EnemyRole, "Boss" | "Civilian">;
export type GmUnitRank = RosterVariant["rank"];
/** What a unit's own purse buys: stat steps, and how many of its written actions it may use. */
export type GmUnitUpgrades = EncounterGroup["upgrades"];

/** One kind of creature in a fight, and how many of it. */
export interface GmUnit {
  id: string;
  count: number;
  /** "<type>/<size>/<slug>" of the pre-made monster it started from, if any. */
  template?: string;
  rank: GmUnitRank;
  role: GmUnitRole;
  /** Its stat block as written — name, look, portrait, ability scores, attacks, actions. Its HP, AC, to-hit and damage
   * are the engine's, from what it bought, priced for the party at fight time, unless `written`. */
  base: EnemyStatBlock;
  /** Its attacks and attacks a turn are the GM's, played and priced as they stand in `base` (a boss's too). Absent =
   * fitted: the engine sets them from what it bought, and they grow with the party. */
  written?: true;
  /** The to-hit and damage weights (rules/threat.ts weightsOf) it had when the GM first wrote its attacks: its budget
   * stays on these, so an attack written stronger never pays for itself. */
  attackWeights?: Pick<RosterVariant["weights"], "hit" | "dmg">;
  upgrades: GmUnitUpgrades;
  /** A boss: what it bought brick by brick from the boss pool, and its weakness (the boss builder's draft — its
   * block is `base`, its party the encounter's). Always one of it. */
  boss?: GmUnitBoss;
}

export type GmUnitBoss = Omit<GmBossDraft, "boss" | "party" | "written">;

export interface GmEncounter {
  id: string;
  name: string;
  difficulty: GmDifficulty;
  /** Who it's priced against. */
  party: BossParty;
  units: GmUnit[];
}

/** A saved encounter in the game's list. */
export interface GmEncounterEntry { id: string; name: string; difficulty: GmDifficulty; units: number }

/** The numbers a unit's purchase gives one body against the party. */
export interface GmUnitNumbers { hp: number; ac: number; hit: number; dc: number; attacks: number; round: number }

/** One unit's purse, priced: its budget and what one body of it spends, both in threat points; what its next step of
 * each costs; its numbers and CR. A boss's is its boss Price instead. */
export interface GmUnitPrice {
  budget: number;
  spent: number;
  next: Record<keyof GmUnitUpgrades, number>;
  numbers: GmUnitNumbers;
  cr: number;
  boss?: BossPrice;
}

/** Who an encounter is priced against, measured once (api GET gm/encounters/party): their numbers, their pool (poolFor
 * their levels), and the conditions they can lay — what a boss's condition weakness is worth. */
export interface GmPartyMeasure { measure: PartyMeasure; pool: number; inflicts: string[] }

/** A Price for the whole fight: its purse and what all of it together threatens (threat points — more bodies count
 * for more than their sum), the band that lands in, and each unit's own. Going over is shown, never stopped. */
export interface GmEncounterPrice {
  budget: number;
  spent: number;
  /** The difficulty its threat lands in, or "trivial" under Easy. */
  lands: GmDifficulty | "trivial";
  units: Record<string, GmUnitPrice>;
  partySize: number;
}
