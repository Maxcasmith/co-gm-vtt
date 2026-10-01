// What the stream tabs show, folded from the server's Planning events. Kept out of StreamTabs.tsx so
// it runs without a DOM (planningState.selfcheck.ts).
import type { PlanningEvent, PlanningStream, WorldBuildProgress } from 'shared';

const TAIL = 600;

export interface PlanningState {
  streams: PlanningStream[];
  world: WorldBuildProgress | null;
}

export const EMPTY_PLANNING: PlanningState = { streams: [], world: null };

/** Folds one server event into what the tabs show. */
export function applyPlanningEvent(state: PlanningState, evt: PlanningEvent): PlanningState {
  switch (evt.type) {
    case 'snapshot': return { streams: evt.streams, world: evt.world };
    case 'start': return { ...state, streams: [...state.streams, evt.stream] };
    case 'end': return { ...state, streams: state.streams.filter(s => s.id !== evt.id) };
    case 'world': return { ...state, world: evt.world };
    case 'token': return {
      ...state,
      streams: state.streams.map(s => s.id !== evt.id ? s : {
        ...s,
        chars: s.chars + evt.chars,
        ...(evt.text !== undefined ? { tail: ((s.tail ?? '') + evt.text).slice(-TAIL) } : {}),
      }),
    };
  }
}
