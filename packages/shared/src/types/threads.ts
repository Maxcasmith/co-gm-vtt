// Adaptive dungeon threads (docs/DUNGEON-TOOLKIT.md). The Planning VDM writes a dungeon's threads — what is at
import type { Condition } from "./conditions.ts";
// stake, never an order to do things in. The engine records facts as play happens; a milestone or a beat (a
// quest-log entry) is met when a fact matching its condition exists, whenever that fact arrived. The Director (an
// isolated Playing-VDM pass) answers with DirectorCommands: how the dungeon reacts, the next beat, a thread's end.
import type { CreatureConcept, EnemyRole } from "./combat.ts";

export type CreatureStanceFact = "hostile" | "party" | "surrendered" | "fled";

/** Something that happened in a dungeon. Only ever appended (Dungeon.facts), so conditions are order-free. */
export type DungeonFact =
  | { kind: "room_entered"; roomId: string; by: string }
  /** Someone rolled Perception/Investigation standing in the room — what a room-borne lead waits on. */
  | { kind: "room_searched"; roomId: string; by: string }
  | { kind: "entity_discovered"; entityId: string }
  | { kind: "loot_taken"; lootId: string; by: string }
  /** A player now carries this item — whether two-pass took it or the DM tagged the pickup. */
  | { kind: "item_held"; item: string; by: string }
  /** An item left a player's hands: destroyed, drunk, given away. The Director reads the chat for which. */
  | { kind: "item_gone"; item: string; from: string }
  | { kind: "creature_dead"; entityId: string; boss?: true }
  | { kind: "creature_stance"; entityId: string; stance: CreatureStanceFact }
  /** Joined the party (recruit.ts joinParty): off the map, travelling with them as an ally. */
  | { kind: "npc_joined"; entityId: string; owner: string }
  /** Taken off the map: escorted out, run for the gate, fled the castle. */
  | { kind: "npc_left"; entityId: string }
  | { kind: "trap_sprung"; trapId: string; by: string; saved?: boolean }
  | { kind: "door_state"; doorId: string; state: string }
  /** A lasting change narrated into a room (ROOM_DETAIL): the smashed coffin, the burned roots. */
  | { kind: "room_changed"; roomId: string; detail: string }
  | { kind: "player_dead"; name: string }
  | { kind: "party_exit"; by: string }
  /** Someone who carries a lead (ThreadLead) told it to the party — the Director's LEAD, read off the chat. */
  | { kind: "lead_told"; leadId: string }
  /** A judged milestone the Director ticked (knowledge, intent) — the same fact an engine-met one leaves. */
  | { kind: "milestone"; threadId: string; milestoneId: string; evidence: string }
  /** Something the story should remember that no game event shows (the Director's RECORD): "Gunthor survived
   * drinking the dawn's silver". `involves` names story ids, entity ids or player names. */
  | { kind: "happened"; text: string; involves: string[] };

export type DungeonFactKind = DungeonFact["kind"];

/** A fact as stored: when it happened, in world time (manifest worldTimeSecs), and — when a turn caused it — its
 * account: the specifics of HOW, from that turn's line and narration ("Gunthor melted the mace in the kitchen hearth
 * and drank it"). The outcome is for the engine's conditions; the account is for the story (adaptation, epilogue). */
export type RecordedFact = DungeonFact & { at: number; account?: string };

/** One fact to look for: its kind, plus any of its fields to match (an `item` matches by name, loosely). */
export type FactPattern = {
  [K in DungeonFactKind]: { fact: K } & Partial<Omit<Extract<DungeonFact, { kind: K }>, "kind">>;
}[DungeonFactKind];

export type FactCondition = FactPattern | { all: FactCondition[] } | { any: FactCondition[] };

export interface ThreadMilestone {
  id: string;
  description: string;
  /** Met by the engine when a fact matches. Absent = a judged milestone, ticked by the Director's MILESTONE. */
  condition?: FactCondition;
  /** World time it was met. */
  hitAt?: number;
  /** Can no longer happen (she died; the thing it needs is gone) — by the engine when a fact proves it, or the
   * Director's MILESTONE_LOST. A thread with nothing left to reach gets settled. */
  lost?: { at: number; why: string };
  /** Added in play (the Director's MILESTONE_ADD): a new path for a question whose old one is gone. Judged. Dropped
   * when the campaign is saved as an adventure. */
  fromPlay?: boolean;
}

/** Something in the dungeon that tells of a strand before the party reaches it — a book in the library, a carving,
 * a prisoner's words. Found (its condition met), its note goes into the strand's quest-log entry; a hidden strand
 * surfaces with it. So the weapon is heard of before it is held, not discovered and settled in the same moment.
 * One a creature carries (its condition: that creature discovered) is found only once they tell it — a `lead_told`
 * fact, the Director's LEAD — never on sight (Max, 2026-10-31: the quest log knew what Nikka would say before she spoke). */
export interface ThreadLead { id: string; note: string; condition: FactCondition; hitAt?: number }

/**
 * One strand of a dungeon's story — "Rescue the miller's daughter", "The blood rite". Never shown to players
 * (the quest log shows its beats). The dungeon ends when every thread is resolved, and any reasonable outcome
 * resolves one: killed the Count, fled with him still feeding, struck a bargain.
 */
export interface DungeonThread {
  id: string;
  name: string;
  /** What this strand is about, for the Director. */
  premise: string;
  /** What is at risk, and what happens if it is left unresolved — the epilogue's material. */
  stakes: string;
  milestones: ThreadMilestone[];
  /** What can tell the party of this strand (ThreadLead) — the engine writes each into the quest log as it is found. */
  leads?: ThreadLead[];
  /** Surfaced to the party yet (its first beat written). A hidden thread can still have milestones met. */
  revealed: boolean;
  status: "open" | "resolved";
  /** How it ended, in a sentence — set with status 'resolved' ("Party abandoned mission" when they walk out). */
  outcome?: string;
  /** Campaign dungeons only: the campaign quest this thread reports its outcome to when the dungeon ends. */
  campaignQuestId?: string;
  /** A thread known from the start: its first quest-log beat. Kept here so a new game (or a saved adventure's
   * reset) can always post it fresh — beats written in play are the Director's. */
  opening?: { id: string; name: string; description: string; condition: FactCondition };
  /** The question this strand asks, as it now stands ("Can the Count be ended, now the dawn lives in Gunthor?") —
   * the adaptation pass reframes it when the world changes what it means. Absent = its name. */
  ask?: string;
  /** The story truths it rests on (DungeonStory) — how a change to the world reaches it. */
  truths?: string[];
}

/** The five-room-dungeon phases a dungeon is designed to and played through (api dungeon/manifestStages.ts PHASES,
 * dungeon/phase.ts): the way in past its guardian, the challenge, the setback, the climax, the reward and resolution. */
export const DUNGEON_PHASES = ["entrance", "challenge", "setback", "climax", "reward"] as const;
export type DungeonPhase = (typeof DUNGEON_PHASES)[number];

// ── The story beneath the threads (docs/ADAPTIVE-DUNGEON.md) ─────────────────────────────────────────────────────
// Written by the Planning VDM (story pass) with the dungeon; bent in play by the adaptation pass
// (session-processor/adaptation.ts). The core never changes; everything else may.

/** How this world works — "the dawn burns the Count's kind". Linked to the truths, forces and assets it touches. */
export interface StoryTruth { id: string; statement: string; links: string[]; known: boolean; fromPlay?: true }

/** Who wants what, and how they act on it. `intent` is what they are doing now, as the story has bent it. */
export interface StoryForce { id: string; name: string; wants: string; acts: string; where: string; truths: string[]; entityId?: string; intent?: string; /** Where it started — a saved adventure's reset puts it back. */ home?: string }

/** A thing or place that matters, by its NATURE — what it is, not what it unlocks. `holder` is where it (or its
 * nature) is now — a room, a character, "nowhere"; `form` what shape it is in ("molten, in Gunthor's veins"). */
export interface StoryAsset { id: string; name: string; nature: string; truths: string[]; entityId?: string; holder?: string; form?: string; /** Where it started — a saved adventure's reset puts it back. */ home?: string }

/** An authored "when this happens, that acts" — fired by the engine, never left to a model: the Count rises when his
 * anchor breaks. `then` runs through the Director's toolkit; a trigger fires once. */
/** `setback`: a reversal on a win (the exit sealed, hunters sent). Never pre-solved — the narrator and the Director let
 * players through by whatever fits the fiction ("yes, and" / "no, but"), so no setback is a dead end. */
export interface StoryTrigger { id: string; when: FactCondition; then: DirectorCommand[]; note: string; fired?: boolean; setback?: true }

/** The climax and resolution as the story stood at one moment (api dungeon/climax.ts) — rewritten as play goes on. */
export interface ClimaxDraft {
  at: number;
  phase: DungeonPhase;
  /** What the climax is, from everything the party has done so far. */
  concept: string;
  /** Told the moment it begins: the stall that builds to it while the climax is written to run. */
  leadUp: string;
  /** How the story is left after it — where it moves from and to. */
  resolution: string;
  /** The fact that means the story has reached its peak. Omitted: the Director's CLIMAX decides. */
  begins?: FactCondition;
}

/** The climax as the engine runs it, written from the last draft while its lead-up plays. */
export interface CompiledClimax {
  /** Run the moment it is ready. */
  opening: DirectorCommand[];
  /** The fact that ends it — the story moves on to its resolution. */
  ends?: FactCondition;
  /** The resolution the Director settles the threads by. */
  resolution: string;
}

export interface DungeonClimax {
  /** Newest last; only the last few are kept. */
  drafts: ClimaxDraft[];
  /** How many facts there were at the last draft — a burst of new ones writes the next. */
  draftedAtFact: number;
  compiled?: CompiledClimax;
  /** The compile failed: the climax plays from the last draft and the story as it was. */
  failed?: true;
}

/** One adaptation, as it happened — what caused it and how the dungeon now differs. The epilogue and the next pass read these. */
export interface StoryChange { at: number; cause: string; summary: string }

export interface DungeonStory {
  /** The central force and the situation it made. Never changes. */
  core: string;
  truths: StoryTruth[];
  forces: StoryForce[];
  assets: StoryAsset[];
  triggers: StoryTrigger[];
  changes: StoryChange[];
}

/** A lasting change on a character the story gave them (the Director's MARK): what it is and exactly what it does in play. */
export interface CharacterMark { name: string; effect: string; source: string }

/** A creature the Director commissions: always one of the combat roles; resolveCreatures reuses a catalogue
 * template or writes a new stat block. */
export type SpawnConcept = Omit<CreatureConcept, "id" | "isBoss" | "outmatched" | "role"> & { role: EnemyRole };

/** The Director's toolkit — dungeon, out of a fight (docs/DUNGEON-TOOLKIT.md Part 2). Ids only, from the scene. */
export type DirectorCommand =
  | { cmd: "DOOR"; doorId: string; state: "open" | "closed" | "locked" | "sealed" }
  | { cmd: "SPAWN"; roomId: string; near?: string; count?: number; stance?: CreatureStanceFact; held?: string; concept?: SpawnConcept }
  | { cmd: "MOVE"; entityId: string; roomId: string }
  | { cmd: "STANCE"; entityId: string; stance: CreatureStanceFact }
  | { cmd: "PARTY_LEAVE"; allyId: string }
  | { cmd: "LEAVE"; entityId: string }
  | { cmd: "REVEAL"; entityId: string }
  | { cmd: "LOOT"; lootId?: string; roomId?: string; name?: string; contents: string[] }
  | { cmd: "TRAP"; roomId: string; near?: string; name: string; kind: "damage" | "seal"; save?: { ability: string; dc: number }; effect: string }
  | { cmd: "DISARM"; trapId: string }
  | { cmd: "BLOCK"; roomId: string; near: string; what: string }
  | { cmd: "CLEAR"; entityId: string }
  | { cmd: "DETAIL"; roomId: string; text: string }
  | { cmd: "MILESTONE"; threadId: string; milestoneId: string; evidence: string }
  /** A lead someone carries has been told: the chat shows them saying it. */
  | { cmd: "LEAD"; leadId: string; evidence: string }
  | { cmd: "MILESTONE_LOST"; threadId: string; milestoneId: string; why: string }
  | { cmd: "MILESTONE_ADD"; threadId: string; description: string }
  | { cmd: "BEAT"; threadId: string; name: string; description: string; condition: FactCondition; replaces?: string }
  | { cmd: "THREAD_RESOLVE"; threadId: string; outcome: string; evidence: string }
  | { cmd: "RECORD"; text: string; involves: string[] }
  | { cmd: "MARK"; who: string; name: string; effect: string }
  | { cmd: "DAMAGE"; who: string; amount: number; type: string; lethal?: boolean }
  | { cmd: "CONDITION"; who: string; condition: Condition; remove?: boolean }
  | { cmd: "PUZZLE_BYPASS"; layerId: string; how: string; by: string; skipped?: boolean; pieces?: boolean; effort?: boolean; wonOver?: boolean }
  // Phase toolkits (api session-processor/director.ts PHASE_TOOLS) — each offered only in its phase of the story.
  /** Entrance: whoever guards the way in lets the party by — they stop barring it. */
  | { cmd: "PASSAGE"; entityId: string; why: string }
  /** Entrance and challenge: the puzzle's next hint reaches a player — someone who knows, something noticed. */
  | { cmd: "HINT"; who: string; how: string }
  /** Setback: a room's light, tint or air changes. */
  | { cmd: "ROOM"; roomId: string; light?: "dark" | "dim" | "bright"; tint?: string; air?: "fog" | "embers" | "motes" | "clear" }
  /** Setback: a new way out of the dungeon opens from this room. */
  | { cmd: "EXIT"; roomId: string; how: string }
  /** Challenge and setback: the story has built to its peak — the climax begins. */
  | { cmd: "CLIMAX"; why: string }
  /** Reward: a thread is answered, and its answer opens a new question that carries on past the dungeon. */
  | { cmd: "THREAD_CHANGE"; threadId: string; outcome: string; evidence: string; next: { name: string; description: string } };

/** The epilogue (session.ts, the Congrats screen) comes back in marked sections: the ending first, then one per
 * thread by name. Anything before the first marker — a model thinking aloud — is never shown. */
export const EPILOGUE_ENDING = "THE ENDING";
export const epilogueMarker = (title: string) => `=== ${title} ===`;

/** A finished dungeon crawl, kept (ending.json) for the Hall of Fame: each strand's outcome and the whole epilogue. */
export interface StoryEnding {
  dungeonName: string;
  theme?: string;
  threads: { name: string; outcome: string }[];
  /** The epilogue as written, in its marked sections (parseEpilogue). Empty if it failed. */
  epilogue: string;
  endedAt: string;
  /** The whole party fell before the story was done: no epilogue, and the Hall of Fame lists no one (the Memorial has them). */
  failed?: true;
}

/** The streamed epilogue so far, split into its sections by title (EPILOGUE_ENDING, or a thread's name). */
export function parseEpilogue(text: string): Map<string, string> {
  const sections = new Map<string, string>();
  const parts = text.split(/^=== (.+?) ===[ \t]*$/m);
  for (let i = 1; i < parts.length; i += 2) sections.set(parts[i]!.trim(), (parts[i + 1] ?? "").trim());
  return sections;
}
