// World events (api storyEvents/): something scheduled to happen in the world — a note that appears on a place at
// 1 AM, a quest that fails when a deadline passes, a villain's next move once the party reaches a level. Tied to the
// world, not to a quest (one may name the quest it belongs to). The Planning VDM writes them with a quest's plan and
// when a window passes; the Playing VDM adds them as play happens (EVENT_ADD). Pending ones live in events.json, fired
// or cancelled ones in events-archive.json. docs/GLOSSARY.md "World events".

/** An invisible cluster of hexes around a place: on its town's grid (the place's building and `radius` steps out from
 * its door; being inside the place counts) or on the world map (its hex and `radius` rings). */
export interface EventArea {
  map: "town" | "world";
  /** A location slug. */
  anchor: string;
  radius: number;
}

/** One way an event fires: every condition set here must hold at once (an event fires when ANY of its triggers does). */
export interface EventTrigger {
  /** World seconds (manifest worldTimeSecs) — the clock has reached it. */
  world_time_reached?: number;
  /** World seconds — the clock hasn't reached it yet (bounds a window with world_time_reached). */
  world_time_before?: number;
  /** A group stepped or marched into the area. */
  entered_area?: EventArea;
  /** A group is in the area as the clock moves. */
  in_area?: EventArea;
  /** Another event has just fired. */
  event_deployed?: string;
  /** A quest has been settled this way. */
  quest_status?: { quest: string; status: "resolved" | "failed" };
  /** The party's average level has reached this. */
  party_level_reached?: number;
}

export interface EntityRef {
  kind: "location" | "npc" | "faction";
  slug: string;
}

/** What a window that passed unopposed comes back as, when the quest goes on: the same pair of events the next day. */
export interface EventRepeat {
  entity: EntityRef;
  /** Seconds into the day; past midnight when `to` is earlier. */
  from: number;
  to: number;
  happens: string;
  missed: string;
  /** Who stands outside the place while it goes on (figures:add), NPC slugs — carried into each day's pair. */
  figures?: string[];
}

export type EventEffect =
  /** A line on the entity's notes, stamped with the world time and the event's id. */
  | { type: "notes:add"; entity: EntityRef; body: string }
  /** Strikes the line another event added — "it is here" stops reading as now once it has gone. */
  | { type: "notes:strike"; entity: EntityRef; event: string }
  /** NPCs (slugs) seen standing outside a town place while the scene goes on — their tokens on the town map
   * (WorldMapState.figures), with no marker: the party sees people, not an event. */
  | { type: "figures:add"; place: string; npcs: string[] }
  /** Takes away the figures another event added (the scene is over). */
  | { type: "figures:remove"; event: string }
  | { type: "quest:update"; quest: string; entry: string }
  | { type: "quest:fail"; quest: string; why: string }
  | { type: "events:cancel"; ids: string[] }
  | { type: "events:add"; event: NewWorldEvent }
  /** The Planning VDM's consequence call: the quest goes on (and `repeat` comes again tomorrow) or fails. */
  | { type: "consequence"; quest: string; missed: string; repeat?: EventRepeat };

export type WorldEventStatus = "PENDING" | "DEPLOYED" | "CANCELLED";

export interface WorldEvent {
  id: string;
  linkedQuest?: string;
  triggers: EventTrigger[];
  effects: EventEffect[];
  status: WorldEventStatus;
  /** Who wrote it: the quest's plan, a consequence call, the DM in play (EVENT_ADD), or the world. */
  source: "plan" | "consequence" | "dm" | "world";
  /** Real time it was written (ISO), and the world time then. */
  createdAt: string;
  createdWorld: number;
  /** World time it fired. */
  deployedAt?: number;
  /** The party has found out when and where (EVENT_LEARNED). */
  learned?: boolean;
}

/** An event as it's handed to addEvent: the store gives it its status and timestamps. */
export type NewWorldEvent = Omit<WorldEvent, "status" | "createdAt" | "createdWorld" | "deployedAt">;
