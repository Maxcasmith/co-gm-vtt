import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/** Where a held value lives: per game, per key. */
export const heldKey = (campaignId: string, key: string) => `gm-held:${campaignId}:${key}`;

function read<T>(storeKey: string): { v: T } | null {
  try {
    const raw = localStorage.getItem(storeKey);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    return parsed && typeof parsed === 'object' && 'v' in parsed ? parsed as { v: T } : null;
  } catch { return null; }
}

/**
 * useState that's held on this device until it goes back to `initial` (docs/CO-GM.md, Held state): the item a window had
 * open and the edits not saved yet survive a tab switch (a hidden window is unmounted), a reload and closing the app —
 * localStorage, the same in the web and Electron builds. Back at `initial` (saved, closed, discarded), it's dropped.
 * Storage blocked or full: plain state for this visit.
 */
export function useHeld<T>(campaignId: string, key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const storeKey = heldKey(campaignId, key);
  const readOr = (k: string) => { const held = read<T>(k); return held ? held.v : initial; };
  const [state, setState] = useState(() => ({ key: storeKey, v: readOr(storeKey) }));
  // A new key (the settlement whose notes these are): that key's value, read now.
  const current = state.key === storeKey ? state : { key: storeKey, v: readOr(storeKey) };
  if (current !== state) setState(current);
  const start = JSON.stringify(initial);
  useEffect(() => {
    try {
      // Wrapped, so a held null isn't read as nothing held.
      if (JSON.stringify(current.v) === start) localStorage.removeItem(current.key); else localStorage.setItem(current.key, JSON.stringify({ v: current.v }));
    } catch { /* storage blocked or full: held for this visit only */ }
  }, [current.key, current.v, start]);
  const set = useCallback<Dispatch<SetStateAction<T>>>(next => setState(s => ({ key: s.key, v: typeof next === 'function' ? (next as (v: T) => T)(s.v) : next })), []);
  return [current.v, set];
}
