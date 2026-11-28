// Storyboard progress: clamped, persisted per character, emitted to the campaign room; a finished storyboard.json reads as 1.
import path from 'path';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const files = vi.hoisted(() => new Map<string, string>());
const { emit, to } = vi.hoisted(() => { const emit = vi.fn(); return { emit, to: vi.fn(() => ({ emit })) }; });

vi.mock('@/storage/index.ts', () => ({
  getTextStore: () => ({
    put: async (p: string, v: string) => { files.set(p, v); },
    get: async (p: string) => files.get(p) ?? null,
    exists: async (p: string) => files.has(p),
  }),
}));
vi.mock('@/storage.ts', () => ({
  partyDir: (slug: string, id: string) => path.join(slug, 'party', id),
  listCharacters: async () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
}));
vi.mock('@/state.ts', () => ({ io: { to }, campaignRoom: (id: string) => `campaign:${id}` }));

import { setStoryboardProgress, getStoryboardProgress } from '@/storyboard/progress.ts';

describe('storyboard progress', () => {
  beforeEach(() => { files.clear(); emit.mockClear(); to.mockClear(); });

  it('persists, clamps and emits to the campaign room', async () => {
    await setStoryboardProgress('camp', 'a', 0.4);
    await setStoryboardProgress('camp', 'b', 7);
    expect(to).toHaveBeenCalledWith('campaign:camp');
    expect(emit).toHaveBeenCalledWith('storyboard:progress', { characterId: 'a', fraction: 0.4 });
    expect(emit).toHaveBeenCalledWith('storyboard:progress', { characterId: 'b', fraction: 1 });
    expect(await getStoryboardProgress('camp')).toEqual({ a: 0.4, b: 1, c: 0 });
  });

  it('counts an existing storyboard.json as done', async () => {
    await setStoryboardProgress('camp', 'a', 0.2);
    files.set(path.join('camp', 'party', 'a', 'storyboard.json'), '{}');
    expect((await getStoryboardProgress('camp')).a).toBe(1);
  });
});
