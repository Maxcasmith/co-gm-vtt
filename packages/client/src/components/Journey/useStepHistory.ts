import { useEffect, useRef } from 'react';

interface Entry<T> { doc: number; step: T; prev: T | null }

// Tags entries with this page load — history.state survives a refresh, but the in-memory journey
// state behind those old entries doesn't, so anything not from this load is treated as foreign.
const DOC = performance.timeOrigin;

// Mirrors a multi-step journey's current step into browser history so the native back/forward
// buttons walk the journey. Every entry keeps the same URL; the step lives in history.state.
// Stepping to the step directly behind us goes back through history instead of pushing, so the
// in-app Back button and the browser's share one stack. While `locked` (e.g. mid-generation),
// back/forward are undone and closing/refreshing the tab asks for confirmation.
export function useStepHistory<T extends string>(step: T, setStep: (step: T) => void, locked = false) {
  const current = useRef(step);
  current.current = step;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const setStepRef = useRef(setStep);
  setStepRef.current = setStep;

  useEffect(() => {
    const state = history.state as Entry<T> | null;
    const ours = state?.doc === DOC ? state : null;
    if (ours?.step === step) return;
    if (ours && ours.prev === step) { history.back(); return; }
    const entry: Entry<T> = { doc: DOC, step, prev: ours?.step ?? null };
    if (ours) history.pushState(entry, '');
    else history.replaceState(entry, '');
  }, [step]);

  useEffect(() => {
    function onPopState(e: PopStateEvent) {
      const entry = e.state as Entry<T> | null;
      // Leftover entry from before a refresh — skip past it toward whatever preceded the journey.
      if (entry?.doc !== DOC) { history.back(); return; }
      if (lockedRef.current && entry.step !== current.current) {
        // Moved forward if the new entry was pushed from where we are, otherwise backward — undo it.
        if (entry.prev === current.current) history.back(); else history.forward();
        return;
      }
      setStepRef.current(entry.step);
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!locked) return;
    function onBeforeUnload(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ''; }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [locked]);
}
