export interface PendingBatch<T> {
  timer: ReturnType<typeof setTimeout>;
  firstAt: number;
  value: T;
}

/**
 * Collects calls for the same key into one: every call restarts a `windowMs` timer (sliding), but
 * the batch always fires within `capMs` of its first call (fixed) so a steady stream of calls
 * can't hold it back forever. `merge` folds each new value into the pending one; `fire` gets the
 * merged value once. `windowMs <= 0` fires immediately, unbatched.
 */
export function batchWindow<T>(
  pending: Map<string, PendingBatch<T>>,
  key: string,
  windowMs: number,
  capMs: number,
  value: T,
  merge: (prev: T, next: T) => T,
  fire: (value: T) => void,
): void {
  if (windowMs <= 0) { fire(value); return; }

  const now = Date.now();
  const prev = pending.get(key);
  if (prev) clearTimeout(prev.timer);
  const firstAt = prev?.firstAt ?? now;
  const merged = prev ? merge(prev.value, value) : value;
  const delay = Math.max(0, Math.min(windowMs, firstAt + capMs - now));

  const timer = setTimeout(() => {
    pending.delete(key);
    fire(merged);
  }, delay);
  pending.set(key, { timer, firstAt, value: merged });
}
