import { useEffect, useRef } from 'react';

const DOUBLE_TAP_MS = 350;

interface Shortcuts {
  /** Nothing fires while true — a cutscene or loading screen holds the screen. */
  blocked: boolean;
  /** Space twice. */
  onDoubleSpace: () => void;
  /** Space then this key (e.key), within the double-tap window. */
  chords: Record<string, () => void>;
  /** A key on its own (e.key — "D" means Shift+D). */
  plain?: Record<string, (() => void) | undefined>;
}

// The game's keyboard shortcuts (listed in ShortcutsOverlay). Read through a ref, so the handlers always see this
// render's state without re-binding the listener on every change.
export function useGameShortcuts(shortcuts: Shortcuts) {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  const lastSpace = useRef(0);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.repeat) return;
      if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) return;
      const { blocked, onDoubleSpace, chords, plain } = latest.current;
      if (blocked) return;
      const now = Date.now();
      const chorded = now - lastSpace.current < DOUBLE_TAP_MS;
      if (e.code === 'Space') {
        if (chorded) { onDoubleSpace(); lastSpace.current = 0; } else lastSpace.current = now;
      } else if (chorded && chords[e.key]) {
        lastSpace.current = 0;
        chords[e.key]!();
      } else {
        plain?.[e.key]?.();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
