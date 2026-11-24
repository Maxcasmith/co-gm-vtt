// A quest's plan (Max, 2026-11-06): a five-room dungeon played across the world — hook, investigation, setback,
// climax, resolution — written by the Planning VDM the moment the party takes the quest (quests/plan.ts), from the
// truth outward: what really happened first, then what it left behind for the party to find. DM eyes only: it lives
// in quest-plans/<id>.json, never in the quest file the client is sent, and the narrator only ever sees the stage
// the quest is in (quests/progress.ts planBlock).
import type { CurrencyDenomination, Quest } from 'shared';
import { COIN_VALUE_CP, seededRandom, type WorldMapState, hexDistance } from 'shared';

export type QuestSize = 'small' | 'medium' | 'large';
/** Where the party is in it. Small quests start at `resolution` — the task is in front of them; medium ones stay in
 * investigation until done; large ones climb investigation → climax (the site is known). When its goals are met the
 * quest resolves, and its questline's checker decides what comes next (quests/checker.ts). */
export type QuestStage = 'investigation' | 'climax' | 'resolution';
export const LEAD_KINDS = ['trace', 'witness', 'informant'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];
/** What kind of quest it is — the rough shape every later pass stays inside (Max, 2026-11-09). Independent of size. */
export const QUEST_SHAPES = ['hunt', 'rescue', 'recover', 'escort', 'mystery', 'defend', 'settle'] as const;
export type QuestShape = (typeof QUEST_SHAPES)[number];
export type Coin = { denom: CurrencyDenomination; amount: number };

/** One way to the answer: something left behind (trace), someone who saw (witness), someone who knows (informant). */
export interface QuestLead {
  kind: LeadKind;
  /** The person or thing that holds it, plainly ("the ferryman's daughter", "the burnt cart"). */
  who: string;
  /** Where it is, as a place name. */
  where: string;
  /** The place's slug once placed (quests/plan.ts placeLeads). */
  place?: string;
  /** The NPC's slug, for a witness or informant. */
  npc?: string;
  /** What the party learns from it, in plain words. */
  tells: string;
}

export interface QuestPlan {
  questId: string;
  size: QuestSize;
  /** Absent on plans written before shapes. */
  shape?: QuestShape;
  twist: boolean;
  /** Party level when it was taken: XP is paid against it (quests/progress.ts questXp). */
  level: number;
  /** The settlement it was taken in, and the giver's NPC slug. */
  town?: string;
  giver?: string;
  /** What really happened, and the answer the party has to find. Never told outright. */
  truth: string;
  /** What the giver thinks happened — never the answer. */
  giverBelieves?: string;
  /** What the party can see or hear for themselves that shows something is wrong. */
  hook: string;
  stakes: string;
  /** What the giver wants, in their words' sense. */
  wants: string;
  offer: Coin;
  /** The most the giver could ever pay — QUEST_REWARD never goes past it. */
  canPay: Coin;
  /** Large quests: where it comes to a head — a dungeon. */
  site?: { slug: string; name: string; brief: string };
  /** Whoever is behind it, when someone is. */
  villain?: { name: string; what: string; canFight: boolean };
  leads: QuestLead[];
  setback?: {
    /** Who the twist is about: the giver, or one of the leads — someone the party trusts or relies on. */
    twistWho?: string;
    twist?: string;
    /** Something the party can find before the twist that makes it fair. */
    clue?: string;
    choice: { question: string; options: Array<{ choice: string; cost: string }> };
  };
  resolution: {
    remembered: string;
    looseEnd: { name: string; description: string; needsVillainFree: boolean };
  };
  stage: QuestStage;
  /** Which way the hard choice went, once it's known (the checker). */
  choice?: string;
  villainEscaped?: boolean;
  /** Its XP has been paid — never twice. */
  settled?: boolean;
  /** Its world events have been written (storyEvents/write.ts) — none at all counts. */
  eventsWritten?: boolean;
}

/** Share of the XP between the quest's level and the next that each hero earns (Max, 2026-11-06). */
export const XP_SHARE: Record<QuestSize, number> = { small: 1 / 8, medium: 1 / 4, large: 1 / 2 };
/** The most a giver can pay, per party level, by size — a plan asking more is sent back (quests/plan.ts). */
export const PAY_CAP_GP_PER_LEVEL: Record<QuestSize, number> = { small: 25, medium: 75, large: 200 };

export const coinCp = (c: Coin) => c.amount * COIN_VALUE_CP[c.denom];

/** A place inside a settlement — a wilderness site's parent is its region (world generation), not a town. */
const inTown = (map: WorldMapState, l: { parent?: string }) => !!l.parent && map.locations[l.parent]?.kind === 'settlement';

/** What reaching a quest's goals takes (the goals pass, quests/plan.ts) — which is its size. */
export const QUEST_NEEDS = ['a scene', 'a trail', 'a dangerous place'] as const;
export type QuestNeeds = (typeof QUEST_NEEDS)[number];
const SIZE_OF: Record<QuestNeeds, QuestSize> = { 'a scene': 'small', 'a trail': 'medium', 'a dangerous place': 'large' };

/** How big a quest is: what its goals need (Max, 2026-11-09 — size comes from the goals, never a dice roll). A quest
 * tied to a wilderness site is always large: it's a dungeon waiting. */
export function sizeFor(quest: Quest, map: WorldMapState | null, needs: QuestNeeds): QuestSize {
  return ownSiteOf(quest, map) ? 'large' : SIZE_OF[needs];
}

/** The wilderness site a quest is tied to — where it comes to a head (its dungeon), when it has one. */
export function ownSiteOf(quest: Quest, map: WorldMapState | null): string | undefined {
  const at = quest.relatedLocation ? map?.locations[quest.relatedLocation] : undefined;
  return at?.kind === 'site' && !inTown(map!, at) && !at.concealed ? quest.relatedLocation : undefined;
}

/** Half of medium and large quests turn on a twist — rolled, so players can't learn to expect one. */
export const twistFor = (size: QuestSize, seed: string) => size !== 'small' && seededRandom(`${seed}:twist`)() < 0.5;

/** Wilderness sites near the giver's town a large quest could come to a head at: unvisited, not inside a town,
 * nearest first. The quest's own site leads when it has one. */
export function candidateSites(map: WorldMapState, townSlug: string | undefined, own: string | undefined, max = 6): string[] {
  const from = (townSlug && map.locations[townSlug]?.hex) || (own && map.locations[own]?.hex);
  if (!from) return own && map.locations[own] ? [own] : [];
  const near = Object.entries(map.locations)
    .filter(([slug, l]) => l.kind === 'site' && !inTown(map, l) && l.visitedAt === undefined && slug !== own && hexDistance(from, l.hex) <= 10)
    .sort(([, a], [, b]) => hexDistance(from, a.hex) - hexDistance(from, b.hex))
    .map(([slug]) => slug);
  return [...(own && map.locations[own]?.kind === 'site' ? [own] : []), ...near].slice(0, max);
}
