// A party poll (api/src/polls.ts): the game asks, online party members answer. Opened only by the server — the DM's
// call, or a system that needs the party's say (the rest vote).
import type { ShopPick } from "./shop.ts";

export type PollRule =
  /** Decided once one option holds more than half the online party. A tie decides nothing. */
  | "majority"
  /** Decided once every online party member has answered; each answer may carry its own form (a rest's choices). */
  | "all";

export interface Poll {
  id: string;
  /** Who asked, and what reads the outcome — a client may draw its own form for a kind (the rest vote does). */
  kind: string;
  question: string;
  options: string[];
  rule: PollRule;
  /** Epoch ms it cancels at; null never times out. */
  expiresAt: number | null;
  /** Character ids online now — who counts. */
  eligible: string[];
  /** Character ids that have answered. */
  voters: string[];
  /** Answers per option. */
  tally: Record<string, number>;
}

export interface PollClosed {
  id: string;
  kind: string;
  /** decided: an option won (majority) or everyone answered (all). cancelled: timed out, or nobody left to answer. */
  outcome: "decided" | "cancelled";
  winner?: string;
}

/** A rest vote's answer — each player's own form (the rest poll, api/src/socketHandlers/rest.ts). */
export interface RestChoice {
  resting: boolean;
  /** "day": downtime until 22:00, in a town, only when every answer picks it (api downtime.ts). */
  restType: "short" | "long" | "day";
  hitDiceSpent: number;
  hitDiceSpentBySize?: Record<string, number>;
  /** Origin feat Crafter — one FAST_CRAFTING_TABLE name, only honored on a Long Rest. */
  craftedItem?: string;
  /** Origin feat Musician — play an instrument to grant Heroic Inspiration. */
  grantInspiration?: boolean;
  /** Hours of this rest put into one of the character's projects (rules/spellScrolls.ts study, capped by STUDY_HOURS). */
  study?: { projectId: string; hours: number };
}

/** A Long Rest's shared food pot as everyone sees it while the rest poll is open (rules/food.ts). */
export interface RestFoodPot {
  byCharacter: Array<{ characterId: string; name: string; points: number; picks: ShopPick[] }>;
  total: number;
  target: number;
}
