// The plot hook pool's normalizer, shared by Admin → Plot Hooks and the co-GM catalog (docs/CO-GM.md, chunk 5a): the
// GM's prose goes through the same model call into the same skeleton the VDM later reads.
import { describe, expect, it, vi } from 'vitest';

const complete = vi.fn();
vi.mock('@/providers/index.ts', async importOriginal => ({
  ...(await importOriginal<typeof import('@/providers/index.ts')>()),
  getFeatureProvider: () => ({ complete }),
}));

const { normalizePlotHook } = await import('@/plotHookPool.ts');

describe('normalizing a plot hook', () => {
  it('reads the skeleton from the reply, fenced or not', async () => {
    complete.mockResolvedValueOnce('```json\n{"title":"The Drowned Bell","tags":["mystery"],"structuralRequirements":["a settlement"],"beats":[]}\n```');
    expect(await normalizePlotHook('A bell rings under the lake.')).toEqual({ title: 'The Drowned Bell', tags: ['mystery'], structuralRequirements: ['a settlement'], beats: [] });
    expect(complete.mock.calls[0]![0]).toContain('A bell rings under the lake.');
  });
});
