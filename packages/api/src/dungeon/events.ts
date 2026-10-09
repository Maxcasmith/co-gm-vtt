import { EventEmitter } from 'events';
import type { Dungeon, DungeonEntity, DungeonRoom } from 'shared';

// Dungeon-scoped event map. Add new event types here as dungeon features need them
// (e.g. enemy_discovered, trap_triggered) — each gets a payload shape and an emit call
// at its trigger site, same as room_entered below.
export interface DungeonEventMap {
  /** Someone walked into a room with untold details (or a first-time description) or someone in it, outside
   * a fight. `items` is what was pending — already emptied from room.pending by the time this fires;
   * `creatures` is "Name (stance)" for each creature seen standing there. */
  room_entered: { cid: string; room: DungeonRoom; characterName: string; items: string[]; firstEntry: boolean; creatures: string[] };
  /** A won fight is over and its aftermath told (combat/runtime/damage.ts) — room text held back during it can go out now. */
  fight_over: { cid: string; players: string[] };
  /** A dungeon crawl's final quest stage succeeded — the game is won (questChain.ts's completeChain). */
  game_complete: { cid: string; dungeon: Dungeon };
  /** Creatures held for a quest stage just arrived on the map (questChain.ts's onStageSuccess). */
  creatures_spawned: { cid: string; dungeon: Dungeon; spawned: DungeonEntity[] };
}

class DungeonEvents extends EventEmitter {
  override emit<K extends keyof DungeonEventMap>(event: K, payload: DungeonEventMap[K]): boolean {
    return super.emit(event, payload);
  }
  override on<K extends keyof DungeonEventMap>(event: K, listener: (payload: DungeonEventMap[K]) => void): this {
    return super.on(event, listener);
  }
}

export const dungeonEvents = new DungeonEvents();
