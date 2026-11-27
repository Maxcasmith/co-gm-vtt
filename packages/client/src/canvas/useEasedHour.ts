import { useEffect, useRef, useState } from 'react';

/** Shortest jumps still glide this long; a march's glide lasts as long as its walk is drawn. */
const MIN_MS = 1200;
const MAX_MS = 15000;

/**
 * The in-world hour as drawn: when the clock jumps (a march, a rest) the map's day/night tint glides from the old
 * hour to the new one instead of snapping. `until` (epoch ms) stretches the glide to end with something on screen —
 * the march replay — so dusk falls while the party walks. Wraps through midnight the short way round.
 */
export function useEasedHour(hour: number | undefined, until = 0): number | undefined {
  const [shown, setShown] = useState(hour);
  const shownRef = useRef(hour);
  useEffect(() => {
    const from = shownRef.current;
    if (hour === undefined || from === undefined) { shownRef.current = hour; setShown(hour); return; }
    const delta = ((hour - from) % 24 + 36) % 24 - 12; // (-12, 12]
    if (Math.abs(delta) < 1 / 60) { shownRef.current = hour; setShown(hour); return; }
    const start = performance.now();
    const ms = Math.min(MAX_MS, Math.max(MIN_MS, until - Date.now()));
    let raf = requestAnimationFrame(function tick(now) {
      const k = Math.min(1, (now - start) / ms);
      const eased = k * k * (3 - 2 * k); // smoothstep
      const h = (((from + delta * eased) % 24) + 24) % 24;
      shownRef.current = h;
      setShown(h);
      if (k < 1) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [hour, until]);
  return shown;
}
