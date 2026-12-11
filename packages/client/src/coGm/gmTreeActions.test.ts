// The folder tree's make / rename / delete: each kind through the request its own editor uses.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createItem, deleteItem, renameItem } from './gmTreeActions.ts';

let calls: { path: string; method: string; body?: unknown }[] = [];
const stored: Record<string, unknown> = {
  'world/faction/ash-court': { kind: 'faction', slug: 'ash-court', form: { name: 'Ash Court', colour: '#aa3300', aims: 'Rule' }, notes: '' },
  'world/location/ferrytown': { kind: 'location', slug: 'ferrytown', form: { name: 'Ferrytown', people: [] }, notes: '' },
  'encounters/ambush': { id: 'ambush', name: 'Ambush', difficulty: 'high', party: { kind: 'all' }, units: [{ id: 'u' }] },
};
const send = vi.fn();
const env = { campaignId: 'vale', platform: 'web' as const, send };

beforeEach(() => {
  calls = []; send.mockClear();
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const path = url.split('/gm/')[1]!;
    const method = init?.method ?? 'GET';
    calls.push({ path, method, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const body = method === 'GET' ? stored[path] : path === 'encounters' ? { id: 'new-enc' } : { slug: 'new-slug', ok: true };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the folder tree actions', () => {
  it('make a blank one of each kind by name', async () => {
    expect(await createItem(env, 'npc', 'Hale')).toBe('new-slug');
    expect(await createItem(env, 'poi', 'Old Mill')).toBe('new-slug');
    expect(await createItem(env, 'settlement', 'Ferrytown')).toBe('new-slug');
    expect(await createItem(env, 'encounter', 'Ambush')).toBe('new-enc');
    expect(await createItem(env, 'scene', 'The Pit')).toBeNull();
    expect(calls.map(c => [c.method, c.path, (c.body as { form?: { name: string }; encounter?: { name: string } })?.form?.name ?? (c.body as { encounter?: { name: string } })?.encounter?.name])).toEqual([
      ['POST', 'world/npc', 'Hale'], ['POST', 'world/location', 'Old Mill'], ['POST', 'settlements', 'Ferrytown'], ['POST', 'encounters', 'Ambush'],
    ]);
    expect(send).toHaveBeenCalledWith('gm:arena:new', { name: 'The Pit' });
  });

  it('rename keeping everything else as stored', async () => {
    await renameItem(env, { key: 'faction/ash-court', kind: 'faction', id: 'ash-court', name: 'Ash Court' }, 'The Ash Court');
    await renameItem(env, { key: 'encounter/ambush', kind: 'encounter', id: 'ambush', name: 'Ambush' }, 'Dusk Ambush');
    await renameItem(env, { key: 'scene/pit', kind: 'scene', id: 'pit', name: 'Pit' }, 'The Pit');
    expect(calls.filter(c => c.method === 'POST').map(c => c.body)).toEqual([
      { slug: 'ash-court', form: { name: 'The Ash Court', colour: '#aa3300', aims: 'Rule' } },
      { encounter: { id: 'ambush', name: 'Dusk Ambush', difficulty: 'high', party: { kind: 'all' }, units: [{ id: 'u' }] } },
    ]);
    expect(send).toHaveBeenCalledWith('gm:arena:edit', { mapId: 'pit', ops: [{ op: 'rename', name: 'The Pit' }] });
  });

  it('delete through each kind’s own route; a settlement as its place', async () => {
    await deleteItem(env, { key: 'npc/hale', kind: 'npc', id: 'hale', name: 'Hale' });
    await deleteItem(env, { key: 'settlement/ferrytown', kind: 'settlement', id: 'ferrytown', name: 'Ferrytown' });
    await deleteItem(env, { key: 'encounter/ambush', kind: 'encounter', id: 'ambush', name: 'Ambush' });
    await deleteItem(env, { key: 'scene/pit', kind: 'scene', id: 'pit', name: 'Pit' });
    expect(calls.map(c => [c.method, c.path])).toEqual([['DELETE', 'world/npc/hale'], ['DELETE', 'world/location/ferrytown'], ['DELETE', 'encounters/ambush']]);
    expect(send).toHaveBeenCalledWith('gm:arena:delete', { arenaId: 'pit' });
  });
});
