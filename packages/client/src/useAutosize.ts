import { useEffect, type RefObject } from 'react';

/** Grows a textarea with what's typed in it (capped by its CSS max-height). */
export function useAutosize(ref: RefObject<HTMLTextAreaElement | null>, value: string): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [ref, value]);
}
