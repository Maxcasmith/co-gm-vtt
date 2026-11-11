import { EventEmitter } from 'events';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Dungeon, DungeonEntity, DungeonPhase, DungeonQuestline, DungeonRoom, Quest, RecordedFact, StoryTrigger } from 'shared';

/** A strand's goal, by ids. */
export interface GoalRef { questlineId: string; goalId: string }

// Dungeon-scoped event map. Add new event types here as dungeon features need them
// (e.g. enemy_discovered, trap_triggered) — each gets a payload shape and an emit call
// at its trigger site, same as room_entered below.
export interface DungeonEventMap {
  /** Someone walked into a room with untold details (or a first-time description) or someone in it, outside
   * a fight. `items` is what was pending — already emptied from room.pending by the time this fires;
   * `creatures` is "Name (stance)" for each creature seen standing there; `things`, on a first entry, what's in it to
   * search or use. */
  room_entered: { cid: string; room: DungeonRoom; characterName: string; items: string[]; firstEntry: boolean; creatures: string[]; things: string[]; layout?: string };
  /** A won fight is over and its aftermath told (combat/runtime/damage.ts) — room text held back during it can go out now. */
  fight_over: { cid: string; players: string[] };
  /** Held creatures just arrived on the map (facts.ts, a milestone met; the Director's SPAWN). */
  creatures_spawned: { cid: string; dungeon: Dungeon; spawned: DungeonEntity[] };
  /** One that talks first saw a PC come into its room: it speaks (session.ts opens the conversation). */
  talker_hails: { cid: string; dungeon: Dungeon; entity: DungeonEntity; by: string };
  /** A PC walked out of a talk with one who can turn — `fought` when the meter was too high and the fight started. */
  talk_left: { cid: string; by: string; npc: string; fought: boolean };
  /** Authored story triggers whose condition a new fact met (facts.ts) — session.ts runs their commands. */
  story_triggers: { cid: string; dungeon: Dungeon; triggers: StoryTrigger[] };
  /** A strand closed — every goal met, or one blocked (facts.ts settleLines) — the story moved; the adaptation pass
   * bends the rest to it. */
  questline_closed: { cid: string; dungeon: Dungeon; questline: DungeonQuestline };
  /** The last open strand closed — the dungeon's story is over. */
  questlines_closed: { cid: string; dungeon: Dungeon };
  /** A fact was recorded against a dungeon with strands, with what it met (facts.ts recordFact) — wakes the Director. */
  story_fact: { cid: string; dungeon: Dungeon; fact: RecordedFact; goals: GoalRef[]; beats: Quest[]; blocked: GoalRef[] };
  /** The dungeon moved on to the next phase of its story (phase.ts). */
  phase_changed: { cid: string; dungeon: Dungeon; from: DungeonPhase; to: DungeonPhase };
  /** The climax is written and its opening commands ran (climax.ts) — `lines` tell what they changed. */
  climax_ready: { cid: string; dungeon: Dungeon; lines: string[] };
}

/** Who is moving the dungeon right now, carried through the async calls: 'world' — the dungeon on its own (session.ts
 * wakeDirector, a world turn's tags); 'turn' — a player's turn (its Director run, its narration's tags) or an authored
 * story trigger. Read by session.ts (what wakes the Director again) and toolkit.ts DETAIL (what's told). A fight never
 * carries it (runtime.ts startDungeonCombat): its facts are its own. */
export const reacting = new AsyncLocalStorage<'turn' | 'world'>();

class DungeonEvents extends EventEmitter {
  override emit<K extends keyof DungeonEventMap>(event: K, payload: DungeonEventMap[K]): boolean {
    return super.emit(event, payload);
  }
  override on<K extends keyof DungeonEventMap>(event: K, listener: (payload: DungeonEventMap[K]) => void): this {
    return super.on(event, listener);
  }
}

export const dungeonEvents = new DungeonEvents();
