// Live progress of the Planning VDM's model calls (world generation, post-session hydration) —
// streamed to the create screen and the lobby's Progress tab. Visual only; nothing here steers a call.

/** One Planning call in flight. */
export interface PlanningStream {
  id: number;
  label: string;
  /** Characters received so far — thinking and answer both count. */
  chars: number;
  /** What a call of this kind usually runs to, learned from past calls. */
  expectedChars: number;
  expectedSecs: number;
  startedAt: number;
  /** The latest output. Withheld from the lobby outside development — it holds DM secrets. */
  tail?: string;
}

/** The world build as a whole: model calls left and a rough time to finish. */
export interface WorldBuildProgress {
  done: number;
  total: number;
  etaSecs: number;
}

export type PlanningEvent =
  | { type: 'snapshot'; streams: PlanningStream[]; world: WorldBuildProgress | null }
  | { type: 'start'; stream: PlanningStream }
  | { type: 'token'; id: number; chars: number; text?: string }
  | { type: 'end'; id: number }
  /** null once the world is finished. */
  | { type: 'world'; world: WorldBuildProgress | null };

export const WORLD_GEN_STEPS = ['regionsFrame', 'regionSettlements', 'map', 'regionLore', 'settlementLore', 'worldLore', 'worldState', 'seedSettlement', 'sites', 'pois'] as const;

/** A world-generation step that failed and stays undone until it's retried. */
export interface WorldGenFailure {
  step: typeof WORLD_GEN_STEPS[number];
  /** The region or settlement slug, for per-place steps. */
  target?: string;
  label: string;
  error: string;
  at: string;
}
