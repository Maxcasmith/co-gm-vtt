import type { EnemyRole } from "./combat.ts";

// A co-GM game's fights, run by hand from the GM's seat (docs/CO-GM.md, chunk 2a).

/** One kind of creature the GM puts in a fight, and how many: a creature catalogue template (its key,
 * "<type>/<size>/<slug>") or one of the quick role baselines (api testBattle/enemies.ts). */
/** What a GM's fight is made of: catalogue creatures, quick roles, a library boss, or a saved encounter (Encounter Design:
 * every unit in it, fitted for the party as it stands — `count` 1). */
export type GmFightPick = { count: number } & ({ template: string } | { role: Exclude<EnemyRole, "Boss"> } | { bossId: string } | { encounterId: string });

/** How the GM ends a fight: won (XP for every enemy, as a full-AI victory), fled (no XP), or called off (no XP, no win). */
export type GmFightEnd = "won" | "fled" | "off";

/** The creature whose turn the GM is running: what it has left this turn. Sent to the GM's seat at the start of the
 * turn and after each thing it does; null once no creature's turn is waiting on the GM. */
export interface GmCreatureTurn {
  id: string;
  name: string;
  movementLeftFt: number;
  /** Its action is spent: an action, or the first swing of its Attack. */
  actionUsed: boolean;
  /** Swings of its Attack still to come this turn (multiattack); 0 until it attacks, or once it has used another action. */
  swingsLeft: number;
  /** Ids of its recharge actions that are spent until they roll back. */
  recharging: string[];
  /** A boss's set pieces (chunk 2c), and the one it has readied, if any. */
  setPieces?: { name: string; telegraph: string }[];
  readied?: string;
  /** Turns its set pieces still rest before another can be readied (0: ready now). */
  setPieceRest?: number;
}

/** A creature catalogue template the GM can put in a fight. */
export interface GmCreatureOption { key: string; name: string; cr: number; type: string; size: string }
