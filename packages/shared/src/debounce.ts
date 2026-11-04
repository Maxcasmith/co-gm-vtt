/**
 * Leading-edge debounce: the first call runs at once, and calls after it are dropped until `ms` passes with none —
 * for a button that mustn't fire twice from a double or impatient click (the shop's Haggle and Trade).
 */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let last = -Infinity;
  return (...args: A) => {
    const now = Date.now();
    const quiet = now - last >= ms;
    last = now;
    if (quiet) fn(...args);
  };
}
