// Held state (useHeld.ts): kept on this device per game and key, dropped once back at its start value.
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { heldKey, useHeld } from './useHeld.ts';

afterEach(() => localStorage.clear());

describe('held state', () => {
  it('keeps a value through unmounting, per game, and drops it once back at the start', () => {
    const first = renderHook(() => useHeld<{ name: string } | null>('vale', 'draft', null));
    act(() => first.result.current[1]({ name: 'Odile' }));
    first.unmount();
    const again = renderHook(() => useHeld<{ name: string } | null>('vale', 'draft', null));
    expect(again.result.current[0]).toEqual({ name: 'Odile' });
    expect(renderHook(() => useHeld<{ name: string } | null>('other', 'draft', null)).result.current[0]).toBeNull();
    act(() => again.result.current[1](null));
    expect(localStorage.getItem(heldKey('vale', 'draft'))).toBeNull();
  });

  it('holds a null against a non-null start, and ignores what it cannot read', () => {
    const { result, unmount } = renderHook(() => useHeld<string | null>('vale', 'who', 'game'));
    act(() => result.current[1](null));
    unmount();
    expect(renderHook(() => useHeld<string | null>('vale', 'who', 'game')).result.current[0]).toBeNull();
    localStorage.setItem(heldKey('vale', 'bad'), '{not json');
    expect(renderHook(() => useHeld('vale', 'bad', 3)).result.current[0]).toBe(3);
  });

  it('reads the new key when it changes', () => {
    localStorage.setItem(heldKey('vale', 'notes:b'), JSON.stringify({ v: 'B typed' }));
    const { result, rerender } = renderHook(({ k }) => useHeld<string | null>('vale', k, null), { initialProps: { k: 'notes:a' } });
    act(() => result.current[1]('A typed'));
    rerender({ k: 'notes:b' });
    expect(result.current[0]).toBe('B typed');
    rerender({ k: 'notes:a' });
    expect(result.current[0]).toBe('A typed');
  });
});
