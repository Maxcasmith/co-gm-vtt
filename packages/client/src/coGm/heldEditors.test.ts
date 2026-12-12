// The editors' held state (useHeld): what's open comes back after a reload — edits as left, a clean saved one as stored now.
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorldEditor } from './useWorldEditor.ts';
import { useQuestEditor } from './useQuestEditor.ts';
import { useEncounterDesign } from './useEncounterDesign.ts';
import { heldKey } from './useHeld.ts';

const npc = (name: string) => ({ kind: 'npc', slug: 'odile', form: { name }, notes: '' });
const line = (name: string) => ({ line: { id: 'ql', name, status: 'dormant', source: 'gm', questIds: [], goals: [] }, quests: [] });
let calls: string[] = [];

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    calls.push(url);
    const body = url.endsWith('/gm/world/npc/odile') ? npc('Odile as stored')
      : url.endsWith('/gm/world/lore') ? { Overview: 'Stored', History: 'Old' }
      : url.endsWith('/gm/questlines') ? [line('As stored')]
      : url.endsWith('/gm/codex') ? {}
      : [];
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const hold = (key: string, v: unknown) => localStorage.setItem(heldKey('vale', key), JSON.stringify({ v }));
const reveal = () => {};

describe('held editors', () => {
  it('reads a saved, unedited entry again, and brings back one with edits as it was left', async () => {
    hold('npc:entry', npc('Odile as left'));
    const clean = renderHook(() => useWorldEditor('vale', 'desktop', reveal, 'npc'));
    await waitFor(() => expect(clean.result.current.entry?.form).toEqual({ name: 'Odile as stored' }));
    act(() => clean.result.current.edit({ name: 'Odile, edited' } as never));
    clean.unmount();
    calls = [];
    const edited = renderHook(() => useWorldEditor('vale', 'desktop', reveal, 'npc'));
    expect(edited.result.current.entry?.form).toEqual({ name: 'Odile, edited' });
    await waitFor(() => expect(calls.some(c => c.endsWith('/gm/codex'))).toBe(true));
    expect(calls.some(c => c.endsWith('/gm/world/npc/odile'))).toBe(false);
  });

  it('lays lore typed and not saved over the stored lore', async () => {
    hold('lore:lore', { History: 'Typed' });
    const { result } = renderHook(() => useWorldEditor('vale', 'desktop', reveal, 'lore'));
    await waitFor(() => expect(result.current.lore).toEqual({ Overview: 'Stored', History: 'Typed' }));
  });

  it('reads a saved, unedited questline again; an edited one stays as left', async () => {
    hold('quest:open', line('As left'));
    const clean = renderHook(() => useQuestEditor('vale', 'desktop'));
    await waitFor(() => expect(clean.result.current.open?.line.name).toBe('As stored'));
    clean.unmount();
    hold('quest:open', line('Edited'));
    hold('quest:dirty', true);
    const edited = renderHook(() => useQuestEditor('vale', 'desktop'));
    await waitFor(() => expect(calls.filter(c => c.endsWith('/gm/questlines')).length).toBeGreaterThan(1));
    expect(edited.result.current.open?.line.name).toBe('Edited');
  });

  it('keeps the encounter being designed', () => {
    const first = renderHook(() => useEncounterDesign('vale', 'desktop'));
    act(() => first.result.current.setName('Ambush'));
    first.unmount();
    expect(renderHook(() => useEncounterDesign('vale', 'desktop')).result.current.encounter.name).toBe('Ambush');
  });
});
