import type { BossWeakness, EnemyStatBlock } from "./combat.ts";

// A co-GM game's boss builder (docs/CO-GM.md, chunk 2c): the GM spends the party's boss point pool by hand.

/** What a boss's points buy (api dungeon/bossBudget.ts BRICKS prices each). */
export const BOSS_BRICKS = ["hp", "ac", "hit", "dmg", "resist", "action", "setpiece", "setback", "legendary", "lres", "lair"] as const;
export type BossBrick = (typeof BOSS_BRICKS)[number];

/** Whose pool a boss is priced against: the whole party, or one of its current groups (by its track colour). */
export type BossParty = { kind: "all" } | { kind: "group"; track: string };

/** The numbers what was bought gives against the priced party (api bossBudget.ts toNumbers). */
export interface GmBossNumbers {
  hp: number;
  ac: number;
  hit: number;
  dc: number;
  attacks: number;
  /** Its whole round of damage, and what one action, set piece or lair action deals. */
  round: number;
  actionDamage: number;
  setPieceDamage: number;
  lairDamage: number;
}

/** A Price: the party's pool against what's bought. `left` goes below zero when the GM spends past the pool — a score,
 * never a limit (Max, 2026-12-03). */
export interface BossPrice {
  pool: number;
  /** Points its weakness gave back, in `pool`. */
  refund: number;
  spent: number;
  left: number;
  /** Points each brick took, and what its next unit costs. */
  spentOn: Record<BossBrick, number>;
  next: Record<BossBrick, number>;
  numbers: GmBossNumbers;
  cr: number;
  partySize: number;
}

/** A boss in the game's library. */
export interface GmBossEntry { id: string; name: string; cr: number }

/** The boss being built: its stat block, what the GM has bought, and the party it was last priced for. */
export interface GmBossDraft {
  boss: EnemyStatBlock;
  bought: Record<BossBrick, number>;
  party: BossParty;
  weakness?: BossWeakness;
  /** Its attacks and attacks a turn are the GM's: played and priced as they stand. Absent = fitted to what it bought. */
  written?: true;
}

/** The parts the AI helper can write, one at a time (api coGm/bossAi.ts). */
export const BOSS_AI_PARTS = ["concept", "stats", "actions", "setpieces", "setbacks", "lair", "loot", "parts"] as const;
export type BossAiPart = (typeof BOSS_AI_PARTS)[number];

/** A legendary action the GM queues for after the current turn (api combat/legendary.ts). */
export const LEGENDARY_OPTIONS = ["strike", "cast", "move"] as const;
export type LegendaryOption = (typeof LEGENDARY_OPTIONS)[number];
