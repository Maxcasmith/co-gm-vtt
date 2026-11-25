// Questlines (docs/QUESTLINES.md): one system for everything the party sets out to do. A questline is a purpose,
// measured by its goals; a quest is one task towards it, with smaller goals of its own. Every quest belongs to one.
// Goals are states of the world ("the vampire is destroyed"), set when the questline starts and never rewritten —
// quests come and go. Payment is never a goal: it is what the questline's resolver gives on the hand-in.
import type { FactCondition } from "./threads.ts";
import type { Quest } from "./world.ts";
import type { CurrencyDenomination } from "./character.ts";

export type QuestGoalStatus = "open" | "met" | "blocked";

/** Something that must be true. `open`: not yet, still could be. `met`: true now, however it came about.
 * `blocked`: can never be true now. */
export interface QuestGoal {
  id: string;
  /** A state of the world, never an action by the party — what the game measures. */
  text: string;
  /** The same goal as the party is shown it, as a task ("Hang the bell in the chapel tower"). Absent: `text`. */
  task?: string;
  status: QuestGoalStatus;
  /** In a dungeon: met by the engine when a matching fact exists. */
  condition?: FactCondition;
  /** Why it was marked met or blocked — quoted from play. */
  evidence?: string;
  /** World time it was marked. */
  at?: number;
}

/** `dormant`: nobody has taken any of its quests yet, so it has no goals. `active`: taken, goals written.
 * `complete`: every goal met, not handed in. `resolved`: handed in to its resolver, who paid. `lost`: a goal can
 * never be met now. A complete questline whose resolver is gone stays complete — nothing failed. */
export const QUESTLINE_STATUSES = ["dormant", "active", "complete", "resolved", "lost"] as const;
export type QuestlineStatus = (typeof QUESTLINE_STATUSES)[number];

/** Where it came from. */
export type QuestlineSource = "generated" | "plot-hook" | "loose-end" | "dungeon";

/** What the resolver pays on the hand-in — haggled with QUEST_REWARD. Only `coin` is paid automatically; anything else
 * is the DM's to hand over with item tags. */
/** `advanceCp`: coin the giver already handed over up front, in copper — the hand-in pays only the rest. */
export interface QuestReward { text: string; coin?: { denom: CurrencyDenomination; amount: number }; paid?: boolean; advanceCp?: number }

export interface Questline {
  id: string;
  name: string;
  status: QuestlineStatus;
  /** Empty while dormant. */
  goals: QuestGoal[];
  /** Its quests, in order. */
  questIds: string[];
  /** Who or what can finally close it — usually the giver. None: complete is resolved. */
  resolver?: { kind: "npc" | "place"; id: string };
  source: QuestlineSource;
  /** Paid on the hand-in. */
  reward?: QuestReward;
  /** The most the resolver could ever pay (its first quest's plan) — QUEST_REWARD never goes past it. */
  canPay?: { denom: CurrencyDenomination; amount: number };
  /** A plot hook's beats, rewritten for this campaign — the outline each next quest follows, bent by play. */
  hook?: { plotHookId: string; outline: string[] };
  /** How it ended, in a sentence. */
  outcome?: string;
  /** Lost: what the failure leaves behind, as the seed of a later questline. */
  fallout?: { name: string; description: string };
}

/** What players are sent of a questline — never its goals. `returnTo`: the resolver's name, while it is complete. */
/** `reward`: what the job pays, as agreed (its questline's reward text) — the log shows it, so a payout is never news. */
export type QuestlineSummary = Pick<Questline, "id" | "name" | "status"> & { returnTo?: string; reward?: string };

/** A questline that has had this many quests must be settled: complete or lost. */
export const MAX_QUESTS_PER_QUESTLINE = 6;

/** A dungeon strand's quest: its questline id is `<dungeonId>:<strand id>` (DungeonQuestline). */
export const isDungeonQuest = (q: Pick<Quest, "questlineId">) => q.questlineId.includes(":");

/** A quest as written by whatever creates it — the storage door (api upsertQuests) gives it its questline and goals. */
export type NewQuest = Omit<Quest, "questlineId" | "goals"> & Partial<Pick<Quest, "questlineId" | "goals">>;

/** The quest log as players are sent it (`quest:update`). */
export interface QuestLogUpdate { quests: Quest[]; questlines: QuestlineSummary[]; act: number; newQuests?: { id: string; name: string }[] }
